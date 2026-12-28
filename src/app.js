/* Paper Annotation SHO — app.js
 * Zotero integration. Loaded after core.js into the bootstrap scope.
 */
/* global Zotero, Services, IOUtils, PathUtils, Components, ShoaCore, setTimeout, clearTimeout, setInterval, clearInterval */
/* exported ShoaApp */
var ShoaApp = (function () {
  'use strict';
  const C = ShoaCore;
  const HTML_NS = 'http://www.w3.org/1999/xhtml';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SEP = '\u001f';
  const MAX_NODES = 150;
  const DWELL_MS = 4000;

  const DEFAULTS = {
    'ai.provider': 'anthropic',
    'ai.model': '',
    'ai.baseURL': '',
    'ai.auto': true,
    'gs.auto': true,
    'gs.delay': 8,
    'oa.auto': true,
    'oa.mailto': '',
    'focus': 'Time-resolved ARPES and ultrafast probes (MeV-UED, Raman, STM) of quantum materials such as cuprates and kagome metals; MBE growth; cavity quantum materials.',
    'vocab.techniques': 'Tr-ARPES, ARPES, Raman, STM, STS, MeV-UED, UED, XPS, XPP, EDX, RIXS, Tr-XRD, Optical pump-probe, THz, SHG, DFT, MBE',
    'vocab.materials': 'Bi2212-OP94, Bi2212-UD80, Y-Bi2212-UD80, Bi2201, YBCO, LSCO, CsV3Sb5, KV3Sb5, RbV3Sb5, LuNb6Sn6, ScV6Sn6, 1T-TaS2, TiSe2',
    'panel.open': true,
    'panel.height': 300,
    'map.layout': 'network',
    'map.size': 'cites',
    'map.color': 'score',
    'map.shared': false,
  };
  const DEFAULT_MODEL = { anthropic: 'claude-sonnet-5-6', openai: 'gpt-5-mini', gemini: 'gemini-2.5-flash', custom: 'llama3.1' };
  const PROVIDERS = [['anthropic', 'Anthropic Claude'], ['openai', 'OpenAI'], ['gemini', 'Google Gemini'], ['custom', 'OpenAI-compatible (local or other)']];

  let pluginID = '';
  let alive = false;
  let ticker = null;
  let observerID = null;
  const columnKeys = [];
  const windows = new Map();

  const log = msg => { try { Zotero.debug('[SHO annotation] ' + msg); } catch (e) { /* ignore */ } };
  const report = e => { try { Zotero.logError(e); } catch (x) { /* ignore */ } log(String(e && e.stack || e)); };
  const delay = ms => new Promise(r => setTimeout(r, ms));

  // ------------------------------------------------------------------ prefs
  function pref(k) {
    let v;
    try { v = Zotero.Prefs.get('shoa.' + k); } catch (e) { v = undefined; }
    return v === undefined || v === null ? DEFAULTS[k] : v;
  }
  function setPref(k, v) { try { Zotero.Prefs.set('shoa.' + k, v); } catch (e) { report(e); } }
  const vocab = kind => C.parseList(pref('vocab.' + kind));
  function learnVocab(kind, values) {
    const cur = vocab(kind);
    const lower = new Set(cur.map(v => v.toLowerCase()));
    const add = values.filter(v => v && !lower.has(v.toLowerCase()));
    if (add.length) setPref('vocab.' + kind, cur.concat(add).join(', '));
  }

  // ------------------------------------------------------------------ store
  const Store = {
    path: '',
    data: { version: 1, items: {}, sources: {} },
    rev: 0,
    timer: null,
    writing: Promise.resolve(),
    async load() {
      this.path = PathUtils.join(Zotero.DataDirectory.dir, 'sho-annotation.json');
      try {
        if (await IOUtils.exists(this.path)) this.data = await IOUtils.readJSON(this.path);
      } catch (e) {
        report(e);
        try { await IOUtils.copy(this.path, this.path + '.unreadable-' + Date.now()); } catch (x) { /* ignore */ }
      }
      if (!this.data || typeof this.data !== 'object') this.data = {};
      this.data.version = 1;
      this.data.items = this.data.items || {};
      this.data.sources = this.data.sources || {};
    },
    key: item => item.libraryID + '/' + item.key,
    peek(item) { return this.data.items[this.key(item)] || null; },
    get(item) {
      const k = this.key(item);
      return this.data.items[k] || (this.data.items[k] = {});
    },
    /** kind: 'data' changes what the map shows; 'reading' only changes progress. */
    changed(kind) {
      if (kind !== 'reading') this.rev++;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), 900);
      Tree.repaintSoon();
      if (kind !== 'reading') UI.dataChanged();
    },
    flush() {
      clearTimeout(this.timer);
      if (!this.path) return this.writing;
      const text = JSON.stringify(this.data);
      this.writing = this.writing.then(() => IOUtils.writeUTF8(this.path, text, { tmpPath: this.path + '.tmp' })).catch(report);
      return this.writing;
    },
  };

  // ---------------------------------------------------------- item helpers
  function regularOf(item) {
    if (!item) return null;
    try {
      if (item.isRegularItem()) return item;
      if (item.parentItem && item.parentItem.isRegularItem()) return item.parentItem;
    } catch (e) { /* ignore */ }
    return null;
  }
  function field(item, f) {
    try { return item.getField(f) || ''; } catch (e) { return ''; }
  }
  function doiOf(item) {
    return C.cleanDOI(field(item, 'DOI')) || C.cleanDOI(field(item, 'extra')) || C.cleanDOI(field(item, 'url'));
  }
  function dateOf(item) {
    let s = '';
    try { s = item.getField('date', true, true) || ''; } catch (e) { s = field(item, 'date'); }
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + (m[2] !== '00' ? '-' + m[2] + (m[3] !== '00' ? '-' + m[3] : '') : '');
    const y = field(item, 'date').match(/\b(1[89]\d\d|20\d\d)\b/);
    return y ? y[1] : '';
  }
  function yearOf(item) { const d = dateOf(item); return d ? +d.slice(0, 4) : null; }
  function creators(item) {
    try {
      return item.getCreators().map(c => ({
        last: c.lastName || c.name || '',
        first: c.firstName || '',
        type: (() => { try { return Zotero.CreatorTypes.getName(c.creatorTypeID); } catch (e) { return 'author'; } })(),
      }));
    } catch (e) { return []; }
  }
  function authors(item) {
    const all = creators(item);
    const a = all.filter(c => c.type === 'author');
    return a.length ? a : all;
  }
  function firstAuthorLast(item) {
    const a = authors(item)[0];
    return a ? a.last : (field(item, 'firstCreator') || '?');
  }
  function venueName(item) {
    const v = field(item, 'publicationTitle') || field(item, 'repository') || field(item, 'proceedingsTitle') ||
      field(item, 'bookTitle') || field(item, 'websiteTitle');
    if (v) return v;
    return /arxiv/i.test(field(item, 'url') + field(item, 'extra')) ? 'arXiv' : '';
  }
  function sourceOf(rec) {
    return rec && rec.oa && rec.oa.source ? Store.data.sources[rec.oa.source] || null : null;
  }
  function journalAbbr(item, rec) {
    const src = sourceOf(rec);
    return C.abbrJournal(venueName(item), field(item, 'journalAbbreviation'), src && src.abbr);
  }
  function shortLabel(item, rec) {
    const j = journalAbbr(item, rec);
    const y = yearOf(item);
    return firstAuthorLast(item) + (j ? ', ' + j : '') + (y ? ' ' + y : '');
  }
  function valueOf(rec, f) {
    if (!rec) return f === 'pi' ? '' : [];
    if (rec.user && rec.user[f] !== undefined) return rec.user[f];
    const auto = rec.auto && rec.auto[f];
    return auto !== undefined ? auto : (f === 'pi' ? '' : []);
  }
  // Folders (collections) an item is filed in, and free detection of techniques/materials.
  function collectionsOf(item) {
    try { return (item.getCollections() || []).map(id => Zotero.Collections.get(id)).filter(Boolean); } catch (e) { return []; }
  }
  function parentOf(c) {
    try { return c && c.parentID ? Zotero.Collections.get(c.parentID) || null : null; } catch (e) { return null; }
  }
  function folderPaths(item) {
    return collectionsOf(item).map(c => {
      const path = [];
      for (let x = c, guard = 0; x && guard < 30; x = parentOf(x), guard++) path.unshift(x.name);
      return path;
    });
  }
  const detectCache = new Map();
  function detected(item) {
    let cols = '';
    try { cols = (item.getCollections() || []).join(','); } catch (e) { /* ignore */ }
    const k = (item.dateModified || '') + '|' + cols + '|' + C.hashStr(String(pref('vocab.techniques')) + '|' + String(pref('vocab.materials')));
    const hit = detectCache.get(item.id);
    if (hit && hit.k === k) return hit.v;
    const v = C.detectTerms({
      title: C.plainTitle(field(item, 'title')),
      abstract: field(item, 'abstractNote').slice(0, 3000),
      folders: C.uniq([].concat.apply([], folderPaths(item))),
    }, { techniques: vocab('techniques'), materials: vocab('materials') });
    detectCache.set(item.id, { k, v });
    return v;
  }
  /** Materials or techniques to show: yours, then the AI's, then ones detected for free. */
  function terms(item, rec, f) {
    const v = valueOf(rec, f);
    if (v.length || (rec && rec.user && rec.user[f] !== undefined)) return { list: v, detected: false };
    const d = (item && detected(item)[f]) || [];
    return { list: d, detected: d.length > 0 };
  }
  const DETECTED_NOTE = 'Found in the title, abstract and folder names. Run the AI or edit to confirm.';
  /** For coloring by folder: the subfolder of the current folder that a paper sits in. */
  function folderLabel(item, cur) {
    const cols = collectionsOf(item);
    if (!cols.length) return 'Unfiled';
    let direct = false;
    for (const c0 of cols) {
      let c = c0;
      let child = null;
      for (let guard = 0; c && guard < 30; guard++) {
        if (cur && c.id === cur.id) break;
        child = c;
        c = parentOf(c);
      }
      if (cur && c && c.id === cur.id) { if (child) return child.name; direct = true; }
      if (!cur && child) return child.name;
    }
    return direct ? cur.name : cols[0].name;
  }
  function sourceLabel(rec, f) {
    if (rec && rec.user && rec.user[f] !== undefined) return 'Edited by you';
    if (f === 'pi' && rec && rec.auto && rec.auto.piSrc === 'heuristic') return 'Guess from author order (OpenAlex/Zotero)';
    if (rec && rec.ai) return 'From AI (' + (rec.ai.model || 'model') + ')';
    return '';
  }
  function metrics(item) {
    const rec = Store.peek(item) || {};
    const gs = rec.gs && !rec.gs.miss && rec.gs.cites != null ? rec.gs.cites : null;
    const oa = rec.oa && !rec.oa.miss && rec.oa.cites != null ? rec.oa.cites : null;
    const cites = gs != null ? gs : oa;
    const cpy = C.citesPerYear(cites, dateOf(item));
    const src = sourceOf(rec);
    const ifAuto = src && src.if2y != null ? src.if2y : null;
    const ifUser = rec.user && rec.user.if != null ? rec.user.if : null;
    const venueIF = ifUser != null ? ifUser : ifAuto;
    const aiUser = rec.user && rec.user.ai != null ? rec.user.ai : null;
    const ai = aiUser != null ? aiUser : (rec.ai && rec.ai.importance != null ? rec.ai.importance : null);
    const comp = C.composite({ cpy, cites, venueIF, ai });
    return { rec, gs, oa, cites, citesSrc: gs != null ? 'Google Scholar' : (oa != null ? 'OpenAlex' : ''), cpy, src, ifAuto, ifUser, venueIF, ai, aiUser, score: comp.score, parts: comp.parts };
  }
  function scoreTooltip(m) {
    const p = m.parts;
    const pct = v => (v == null ? 'n/a' : Math.round(v * 100) + '%');
    return 'Score ' + (m.score == null ? 'n/a' : m.score) + ' of 100\n' +
      'Citation velocity ' + pct(p.velocity) + ' (weight 30)\n' +
      'Total citations ' + pct(p.total) + ' (weight 20)\n' +
      'Journal IF* ' + pct(p.venue) + ' (weight 20)\n' +
      'AI rating ' + pct(p.ai) + ' (weight 30)\n' +
      'Missing parts are left out and the rest re-weighted.';
  }

  // ------------------------------------------------------------- DOM helper
  function h(doc, tag, attrs) {
    const a = attrs || {};
    const e = doc.createElementNS(a.svg ? SVG_NS : HTML_NS, tag);
    for (const k of Object.keys(a)) {
      const v = a[k];
      if (k === 'svg' || v == null || v === false) continue;
      if (k === 'text') e.textContent = v;
      else if (k === 'class') e.setAttribute('class', v);
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (let i = 3; i < arguments.length; i++) {
      const kids = [].concat(arguments[i]);
      for (const kid of kids) {
        if (kid == null || kid === false) continue;
        e.append(kid.nodeType ? kid : doc.createTextNode(String(kid)));
      }
    }
    return e;
  }
  function stopKeys(host) {
    for (const t of ['keydown', 'keyup', 'keypress']) host.addEventListener(t, e => e.stopPropagation());
  }

  // ------------------------------------------------------------ item tree
  const Tree = {
    t: null,
    repaintSoon() {
      if (this.t) return;
      this.t = setTimeout(() => { this.t = null; this.repaint(); }, 250);
    },
    repaint() {
      let done = false;
      for (const win of mainWindows()) {
        try {
          const tree = win.ZoteroPane && win.ZoteroPane.itemsView && win.ZoteroPane.itemsView.tree;
          if (tree && tree.invalidate) { tree.invalidate(); done = true; }
        } catch (e) { /* fall through */ }
      }
      if (!done) { try { Zotero.ItemTreeManager.refreshColumns(); } catch (e) { /* ignore */ } }
    },
  };

  function inner(doc, cell, style) {
    const s = h(doc, 'span', { style: 'display:flex;align-items:center;gap:4px;min-width:0;width:100%;overflow:hidden;white-space:nowrap;' + (style || '') });
    cell.append(s);
    return s;
  }
  const MUTED = 'opacity:.55;';
  function chip(doc, text, color) {
    return h(doc, 'span', {
      text,
      style: 'flex:none;padding:0 5px;border-radius:3px;line-height:16px;font-size:.92em;' +
        'background:color-mix(in srgb, currentColor 14%, transparent);' +
        (color ? 'box-shadow:inset 2px 0 0 ' + color + ';padding-left:6px;' : ''),
    });
  }
  function techOrder() {
    const order = new Map();
    vocab('techniques').forEach((t, i) => order.set(t, i));
    return order;
  }
  function bookmarkIcon(doc, size, filled) {
    const s = h(doc, 'svg', { svg: true, width: size, height: size * 1.25, viewBox: '0 0 8 10', style: 'flex:none' });
    s.append(h(doc, 'path', {
      svg: true, d: 'M1 .7h6v8.6L4 7.2 1 9.3z',
      fill: filled ? '#e8912d' : 'none', stroke: '#e8912d', 'stroke-width': '1.2', 'stroke-linejoin': 'round',
    }));
    return s;
  }
  function readingScale(doc, r, width, height, maxBins, accent) {
    const total = r.total;
    const bins = Math.max(1, Math.min(total, maxBins));
    const wrap = h(doc, 'span', { style: 'display:inline-flex;align-items:flex-end;gap:1px;flex:none;width:' + width + 'px;height:' + height + 'px' });
    const vis = r.visited || '';
    for (let b = 0; b < bins; b++) {
      const p0 = Math.floor((b * total) / bins);
      const p1 = Math.max(p0 + 1, Math.floor(((b + 1) * total) / bins));
      let seen = 0;
      for (let p = p0; p < p1; p++) if (vis[p] === '1') seen++;
      const frac = seen / (p1 - p0);
      const bm = r.bookmark && r.bookmark - 1 >= p0 && r.bookmark - 1 < p1;
      const last = r.page && r.page - 1 >= p0 && r.page - 1 < p1;
      const ink = accent || 'currentColor';
      const bg = bm ? '#e8912d' : frac > 0
        ? 'color-mix(in srgb, ' + ink + ' ' + Math.round(45 + 50 * frac) + '%, transparent)'
        : 'color-mix(in srgb, currentColor 20%, transparent)';
      wrap.append(h(doc, 'span', {
        style: 'flex:1 1 0;border-radius:1px;background:' + (last && !bm ? 'color-mix(in srgb, ' + ink + ' 95%, transparent)' : bg) +
          ';height:' + (bm || last ? 100 : 55) + '%;',
      }));
    }
    return wrap;
  }
  function readingText(r) {
    const read = (r.visited || '').split('').filter(c => c === '1').length;
    const when = r.at ? new Date(r.at).toLocaleString() : '';
    return (r.bookmark ? 'Bookmark: page ' + r.bookmark + ' of ' + r.total + '\n' : '') +
      'Last viewed: page ' + (r.page || '?') + ' of ' + r.total + '\n' +
      'Pages read: ' + read + ' of ' + r.total + ' (' + Math.round((100 * read) / r.total) + '%)' +
      (when ? '\nUpdated ' + when : '');
  }

  const COLUMNS = [
    {
      key: 'shoaReading', label: 'Reading',
      sort: (m) => {
        const r = m.rec.reading;
        if (!r || !r.total) return '';
        const read = (r.visited || '').split('').filter(c => c === '1').length;
        return C.pad6((1000 * read) / r.total);
      },
      paint(cell, item, m, doc) {
        const r = m.rec.reading;
        if (!r || !r.total) return;
        const s = inner(doc, cell);
        s.append(readingScale(doc, r, 46, 10, 16));
        if (r.bookmark) s.append(bookmarkIcon(doc, 8, true), h(doc, 'span', { text: r.bookmark + '/' + r.total }));
        else s.append(h(doc, 'span', { text: 'Last ' + (r.page || 1) + '/' + r.total, style: MUTED }));
        cell.title = readingText(r) + '\nDouble-click to open at the bookmark.';
      },
      dbl: item => openAtBookmark(item).catch(report),
    },
    {
      key: 'shoaScholar', label: 'GS cites',
      sort: m => (m.cites == null ? '' : C.pad6(m.cites)),
      paint(cell, item, m, doc) {
        const s = inner(doc, cell, 'justify-content:flex-end;font-variant-numeric:tabular-nums;');
        const rec = m.rec;
        if (Jobs.gs.has(item.id)) { s.append(h(doc, 'span', { text: '…', style: MUTED })); cell.title = 'Waiting for Google Scholar'; return; }
        if (m.gs != null) {
          s.append(h(doc, 'span', { text: String(m.gs) }));
          cell.title = 'Google Scholar: ' + m.gs + ' citations' + (rec.gs.at ? '\nChecked ' + new Date(rec.gs.at).toLocaleDateString() : '') + '\nDouble-click to open the "Cited by" list.';
        } else if (m.oa != null) {
          s.append(h(doc, 'span', { text: String(m.oa), style: MUTED + 'font-style:italic' }));
          cell.title = 'OpenAlex: ' + m.oa + ' citations. Google Scholar ' + (rec.gs && rec.gs.miss ? 'did not find this paper.' : 'not checked yet.');
        }
      },
      dbl: item => {
        const rec = Store.peek(item);
        const url = rec && rec.gs && rec.gs.cluster
          ? 'https://scholar.google.com/scholar?hl=en&cites=' + rec.gs.cluster
          : C.scholarURL(field(item, 'title'), firstAuthorLast(item));
        Zotero.launchURL(url);
      },
    },
    {
      key: 'shoaRate', label: 'Cites/yr',
      sort: m => (m.cpy == null ? '' : C.pad6(m.cpy * 100)),
      paint(cell, item, m, doc) {
        if (m.cpy == null) return;
        const s = inner(doc, cell, 'justify-content:flex-end;font-variant-numeric:tabular-nums;');
        s.textContent = m.cpy >= 10 ? Math.round(m.cpy) : m.cpy.toFixed(1);
        cell.title = m.cites + ' citations (' + m.citesSrc + ') per year since publication';
      },
    },
    {
      key: 'shoaPI', label: 'PI', edit: 'pi',
      sort: m => String(valueOf(m.rec, 'pi')).toLowerCase(),
      paint(cell, item, m, doc) {
        const v = valueOf(m.rec, 'pi');
        const s = inner(doc, cell);
        if (!v) { s.append(h(doc, 'span', { text: '+ PI', style: MUTED })); cell.title = 'Click a selected row to add the PI.'; return; }
        const guess = !(m.rec.user && m.rec.user.pi !== undefined) && m.rec.auto && m.rec.auto.piSrc === 'heuristic';
        s.append(h(doc, 'span', { text: v, style: 'overflow:hidden;text-overflow:ellipsis;' + (guess ? MUTED + 'font-style:italic' : '') }));
        cell.title = v + '\n' + sourceLabel(m.rec, 'pi') + (m.rec.auto && m.rec.auto.piEvidence && !(m.rec.user && m.rec.user.pi !== undefined) ? ': ' + m.rec.auto.piEvidence : '') + '\nClick a selected row to edit.';
      },
    },
    {
      key: 'shoaMaterials', label: 'Materials', edit: 'materials',
      sort: (m, item) => terms(item, m.rec, 'materials').list.join(', ').toLowerCase(),
      paint(cell, item, m, doc) {
        const t = terms(item, m.rec, 'materials');
        const s = inner(doc, cell, t.detected ? 'font-style:italic;' : '');
        if (!t.list.length) { s.append(h(doc, 'span', { text: '+ Material', style: MUTED })); return; }
        for (const x of t.list) { const c = chip(doc, x); if (t.detected) c.style.opacity = '.7'; s.append(c); }
        cell.title = t.list.join(', ') + '\n' + (t.detected ? DETECTED_NOTE : sourceLabel(m.rec, 'materials')) + '\nClick a selected row to edit.';
      },
    },
    {
      key: 'shoaTechniques', label: 'Techniques', edit: 'techniques',
      sort: (m, item) => terms(item, m.rec, 'techniques').list.join(', ').toLowerCase(),
      paint(cell, item, m, doc) {
        const t = terms(item, m.rec, 'techniques');
        const s = inner(doc, cell, t.detected ? 'font-style:italic;' : '');
        if (!t.list.length) { s.append(h(doc, 'span', { text: '+ Technique', style: MUTED })); return; }
        const order = techOrder();
        for (const x of t.list) { const c = chip(doc, x, C.categoryColor(x, order)); if (t.detected) c.style.opacity = '.7'; s.append(c); }
        cell.title = t.list.join(', ') + '\n' + (t.detected ? DETECTED_NOTE : sourceLabel(m.rec, 'techniques')) + '\nClick a selected row to edit.';
      },
    },
    {
      key: 'shoaIF', label: 'IF*', edit: 'if',
      sort: m => (m.venueIF == null ? '' : C.pad6(m.venueIF * 100)),
      paint(cell, item, m, doc) {
        if (m.venueIF == null) return;
        const s = inner(doc, cell, 'justify-content:flex-end;font-variant-numeric:tabular-nums;');
        s.append(h(doc, 'span', { text: m.venueIF.toFixed(1), style: m.ifUser != null ? 'font-weight:600' : '' }));
        cell.title = m.ifUser != null
          ? 'Impact factor you entered: ' + m.ifUser
          : 'OpenAlex 2-year mean citedness of ' + ((m.src && m.src.name) || 'this journal') + ' (an open stand-in for the impact factor)' +
            (m.src && m.src.h ? '\nJournal h-index ' + m.src.h : '') + '\nClick a selected row to enter the official value.';
      },
    },
    {
      key: 'shoaAI', label: 'AI rating', edit: 'ai',
      sort: m => (m.ai == null ? '' : C.pad6(m.ai * 10)),
      paint(cell, item, m, doc) {
        const s = inner(doc, cell, 'font-variant-numeric:tabular-nums;');
        if (Jobs.ai.has(item.id)) { s.append(h(doc, 'span', { text: 'Analyzing…', style: MUTED })); return; }
        if (m.ai == null) {
          if (m.rec.aiError) { s.append(h(doc, 'span', { text: 'Error', style: MUTED })); cell.title = m.rec.aiError; }
          return;
        }
        s.append(h(doc, 'span', { style: 'flex:none;width:8px;height:8px;border-radius:50%;background:' + C.rampColor((m.ai - 1) / 9) }));
        s.append(h(doc, 'span', { text: m.ai + '/10', style: m.aiUser != null ? 'font-weight:600' : '' }));
        const a = m.rec.ai || {};
        cell.title = (m.aiUser != null ? 'Your rating: ' + m.aiUser + (a.importance ? ' (AI said ' + a.importance + ')' : '') : 'AI importance ' + m.ai + '/10') +
          (a.novelty ? '\nNovelty ' + a.novelty + ', rigor ' + (a.rigor || '?') : '') +
          (a.reason ? '\n' + a.reason : '') + (a.oneLine ? '\nFinding: ' + a.oneLine : '');
      },
    },
    {
      key: 'shoaScore', label: 'Score',
      sort: m => (m.score == null ? '' : C.pad6(m.score)),
      paint(cell, item, m, doc) {
        if (m.score == null) return;
        const s = inner(doc, cell, 'font-variant-numeric:tabular-nums;');
        const bar = h(doc, 'span', { style: 'flex:none;width:34px;height:5px;border-radius:3px;background:color-mix(in srgb, currentColor 18%, transparent);overflow:hidden' });
        bar.append(h(doc, 'span', { style: 'display:block;height:100%;width:' + m.score + '%;background:' + C.rampColor(m.score / 100) }));
        s.append(bar, h(doc, 'span', { text: String(m.score) }));
        cell.title = scoreTooltip(m);
      },
    },
  ];

  function cellData(col, item) {
    try {
      if (!item || !item.isRegularItem()) return '';
      return col.sort(metrics(item), item) + SEP + item.libraryID + '/' + item.key;
    } catch (e) { report(e); return ''; }
  }
  function renderCell(col, args) {
    const doc = args.find(a => a && a.nodeType === 9) || Zotero.getMainWindow().document;
    const column = args.find(a => a && typeof a === 'object' && a.nodeType !== 9 && 'dataKey' in a) || {};
    const data = typeof args[1] === 'string' ? args[1] : String(args.find(a => typeof a === 'string') || '');
    const cell = doc.createElementNS(HTML_NS, 'span');
    cell.className = 'cell ' + (column.className || '');
    const ref = data.split(SEP)[1];
    if (!ref) return cell;
    const slash = ref.indexOf('/');
    const item = Zotero.Items.getByLibraryAndKey(+ref.slice(0, slash), ref.slice(slash + 1));
    if (!item) return cell;
    try { col.paint(cell, item, metrics(item), doc); } catch (e) { report(e); }
    if (col.edit) {
      let wasSelected = false;
      cell.addEventListener('mousedown', () => {
        const row = cell.closest('.row');
        wasSelected = !!row && (row.classList.contains('selected') || row.getAttribute('aria-selected') === 'true');
      });
      cell.addEventListener('click', e => {
        if (!wasSelected || e.button || e.shiftKey || e.ctrlKey || e.metaKey) return;
        e.stopPropagation();
        Editor.open(item, col.edit, cell);
      });
      cell.addEventListener('dblclick', e => { e.stopPropagation(); e.preventDefault(); Editor.open(item, col.edit, cell); });
    } else if (col.dbl) {
      cell.addEventListener('dblclick', e => { e.stopPropagation(); e.preventDefault(); col.dbl(item, cell); });
    }
    return cell;
  }
  async function registerColumns() {
    const M = Zotero.ItemTreeManager;
    if (!M) return;
    const reg = typeof M.registerColumn === 'function' ? o => M.registerColumn(o) : o => M.registerColumns(o);
    for (const col of COLUMNS) {
      const opts = {
        dataKey: col.key,
        label: col.label,
        pluginID,
        dataProvider: item => cellData(col, item),
        renderCell: function () { return renderCell(col, Array.from(arguments)); },
      };
      try {
        const k = await reg(opts);
        columnKeys.push(Array.isArray(k) ? k[0] : (typeof k === 'string' ? k : col.key));
      } catch (e) { report(e); }
    }
  }
  async function unregisterColumns() {
    const M = Zotero.ItemTreeManager;
    if (!M) return;
    const un = typeof M.unregisterColumn === 'function' ? k => M.unregisterColumn(k) : k => M.unregisterColumns(k);
    for (const k of columnKeys.splice(0)) { try { await un(k); } catch (e) { /* ignore */ } }
  }

  // ---------------------------------------------------------------- queues
  class Queue {
    constructor(name, gap) { this.name = name; this.gap = gap; this.items = []; this.keys = new Set(); this.running = false; this.errors = 0; }
    has(k) { return this.keys.has(k); }
    get size() { return this.keys.size; }
    push(key, fn) {
      if (this.keys.has(key)) return;
      this.keys.add(key);
      this.items.push({ key, fn });
      UI.status();
      Tree.repaintSoon();
      this.run();
    }
    drain() { const out = this.items.splice(0); for (const j of out) this.keys.delete(j.key); UI.status(); return out; }
    async run() {
      if (this.running) return;
      this.running = true;
      while (this.items.length && alive) {
        const job = this.items.shift();
        try { await job.fn(); } catch (e) { this.errors++; report(e); }
        this.keys.delete(job.key);
        UI.status();
        Tree.repaintSoon();
        if (this.items.length) await delay(this.gap());
      }
      this.running = false;
      UI.status();
    }
  }
  const Jobs = {
    oa: new Queue('OpenAlex', () => 150),
    gs: new Queue('Google Scholar', () => Math.max(3, Number(pref('gs.delay')) || 8) * 1000 * (0.75 + Math.random() * 0.6)),
    ai: new Queue('AI', () => 400),
    citations(items, opts) {
      const gs = !opts || opts.gs !== false;
      for (const it of items) {
        this.oa.push(it.id, () => fetchOpenAlex(it));
        if (gs) this.gs.push(it.id, () => fetchScholar(it));
      }
    },
    analyze(items, opts) {
      for (const it of items) this.ai.push(it.id, () => analyzeAI(it, opts));
    },
  };

  // ------------------------------------------------------------- HTTP/APIs
  async function request(method, url, opts) {
    const o = Object.assign({ successCodes: false, timeout: 45000 }, opts || {});
    return Zotero.HTTP.request(method, url, o);
  }
  async function getJSON(url, tries) {
    const xhr = await request('GET', url, { responseType: 'json', headers: { Accept: 'application/json' } });
    if (xhr.status === 404) return null;
    if (xhr.status === 429 && (tries || 0) < 2) { await delay(3000 * ((tries || 0) + 1)); return getJSON(url, (tries || 0) + 1); }
    if (xhr.status !== 200) throw new Error('HTTP ' + xhr.status + ' for ' + url);
    return typeof xhr.response === 'string' ? JSON.parse(xhr.response) : xhr.response;
  }
  const shortOA = id => String(id || '').replace(/^https?:\/\/openalex\.org\//, '');
  function shortInst(name) {
    let s = String(name || '').trim();
    let m;
    if ((m = s.match(/University of California,?\s+(.+)/i))) return 'UC ' + m[1];
    if (/^[A-Z]{2,}\b/.test(s)) return s.split(/\s+/)[0];
    if (/Institute of Technology$/i.test(s)) return s.split(/\s+/).filter(w => /^[A-Z]/.test(w)).map(w => w[0]).join('');
    if ((m = s.match(/^University of (.+)$/i))) return m[1];
    if ((m = s.match(/^(.+?) University$/i))) return m[1];
    return s.length > 26 ? s.slice(0, 25) + '…' : s;
  }
  async function fetchOpenAlex(item) {
    const rec = Store.get(item);
    const mail = pref('oa.mailto') ? '&mailto=' + encodeURIComponent(pref('oa.mailto')) : '';
    const sel = 'select=id,doi,display_name,publication_year,cited_by_count,referenced_works,primary_location,authorships';
    const doi = doiOf(item);
    let work = null;
    if (doi) work = await getJSON('https://api.openalex.org/works/doi:' + encodeURI(doi).replace(/[?#&]/g, encodeURIComponent) + '?' + sel + mail);
    if (!work) {
      const title = C.plainTitle(field(item, 'title'));
      if (title) {
        const res = await getJSON('https://api.openalex.org/works?search=' + encodeURIComponent(title) + '&per-page=5&' + sel + mail);
        const y = yearOf(item);
        work = ((res && res.results) || []).find(w => C.titleSim(w.display_name, title) >= 0.85 && (!y || !w.publication_year || Math.abs(w.publication_year - y) <= 1)) || null;
      }
    }
    if (!work) { rec.oa = { miss: true, at: Date.now() }; Store.changed('data'); return; }
    const auths = work.authorships || [];
    const corr = auths.filter(a => a.is_corresponding);
    const src = work.primary_location && work.primary_location.source;
    rec.oa = {
      id: shortOA(work.id),
      cites: work.cited_by_count,
      refs: (work.referenced_works || []).map(shortOA),
      year: work.publication_year,
      source: src ? shortOA(src.id) : null,
      corresponding: corr.map(a => a.author && a.author.display_name).filter(Boolean),
      institutions: C.uniq([].concat.apply([], auths.map(a => (a.institutions || []).map(i => i.display_name)))).slice(0, 8),
      at: Date.now(),
    };
    // A first guess at the PI until the AI (or you) fills it in.
    const auto = rec.auto || (rec.auto = {});
    if (!auto.pi || auto.piSrc === 'heuristic') {
      const pick = corr.length ? corr[corr.length - 1] : auths[auths.length - 1];
      if (pick && pick.author) {
        const last = String(pick.author.display_name || '').split(/\s+/).pop();
        const inst = pick.institutions && pick.institutions[0] ? shortInst(pick.institutions[0].display_name) : '';
        auto.pi = last + (inst ? ' (' + inst + ')' : '');
        auto.piSrc = 'heuristic';
        auto.piEvidence = corr.length ? 'corresponding author in OpenAlex' : 'last author';
      }
    }
    if (src && src.id) await fetchSource(shortOA(src.id), mail);
    Store.changed('data');
  }
  async function fetchSource(id, mail) {
    const old = Store.data.sources[id];
    if (old && Date.now() - old.at < 90 * 864e5) return;
    const s = await getJSON('https://api.openalex.org/sources/' + id + '?select=id,display_name,abbreviated_title,summary_stats' + (mail || ''));
    if (!s) return;
    const st = s.summary_stats || {};
    Store.data.sources[id] = {
      name: s.display_name, abbr: s.abbreviated_title || '',
      if2y: st['2yr_mean_citedness'] != null ? Math.round(st['2yr_mean_citedness'] * 10) / 10 : null,
      h: st.h_index || null, at: Date.now(),
    };
  }

  const Scholar = {
    blockedURL: null,
    deferred: new Set(),
    block(url, item) {
      this.blockedURL = url;
      this.deferred.add(item.id);
      for (const j of Jobs.gs.drain()) this.deferred.add(j.key);
      UI.status();
    },
    resume() {
      const ids = Array.from(this.deferred);
      this.deferred.clear();
      this.blockedURL = null;
      for (const id of ids) { const it = Zotero.Items.get(id); if (it) Jobs.gs.push(id, () => fetchScholar(it)); }
      UI.status();
    },
    solve() {
      const url = this.blockedURL || 'https://scholar.google.com/';
      try {
        if (typeof Zotero.openInViewer === 'function') Zotero.openInViewer(url);
        else Zotero.launchURL(url);
      } catch (e) { Zotero.launchURL(url); }
    },
  };
  async function fetchScholar(item) {
    if (Scholar.blockedURL) { Scholar.deferred.add(item.id); return; }
    const title = field(item, 'title');
    if (!title) return;
    const rec = Store.get(item);
    const urls = [C.scholarURL(title, firstAuthorLast(item)), C.scholarURL(title)];
    for (let i = 0; i < urls.length; i++) {
      const xhr = await request('GET', urls[i], { responseType: 'text', headers: { Accept: 'text/html' } });
      const html = xhr.responseText || '';
      if (xhr.status === 429 || xhr.status === 403 || /\/sorry\//.test(xhr.responseURL || '') || C.isScholarCaptcha(html)) {
        Scholar.block(urls[i], item);
        return;
      }
      if (xhr.status !== 200) throw new Error('Google Scholar returned HTTP ' + xhr.status);
      const best = C.pickScholar(C.parseScholar(html).results, title);
      if (best) {
        rec.gs = { cites: best.cites, cluster: best.cluster, at: Date.now() };
        Store.changed('data');
        return;
      }
      if (i < urls.length - 1) await delay(2500 + Math.random() * 2000);
    }
    rec.gs = { miss: true, at: Date.now() };
    Store.changed('data');
  }

  // -------------------------------------------------------------- secrets
  const Secrets = {
    origin: 'chrome://paper-annotation-sho',
    realm: p => 'shoa-' + p,
    find(p) {
      try { return Services.logins.findLogins(this.origin, null, this.realm(p)) || []; } catch (e) { return null; }
    },
    get(p) {
      p = p || pref('ai.provider');
      const ls = this.find(p);
      if (ls && ls.length) return ls[0].password;
      return pref('ai.key.' + p) || '';
    },
    has(p) { return !!this.get(p); },
    async set(p, value) {
      const ls = this.find(p);
      if (ls !== null) {
        try {
          for (const l of ls) Services.logins.removeLogin(l);
          if (value) {
            const info = Components.classes['@mozilla.org/login-manager/loginInfo;1'].createInstance(Components.interfaces.nsILoginInfo);
            info.init(this.origin, null, this.realm(p), 'api-key', value, '', '');
            if (Services.logins.addLoginAsync) await Services.logins.addLoginAsync(info);
            else Services.logins.addLogin(info);
          }
          try { Zotero.Prefs.clear('shoa.ai.key.' + p); } catch (e) { /* ignore */ }
          return 'login manager';
        } catch (e) { report(e); }
      }
      setPref('ai.key.' + p, value || '');
      return 'preferences';
    },
  };

  // -------------------------------------------------------------------- AI
  const LLM = {
    model() { const p = pref('ai.provider'); return String(pref('ai.model') || DEFAULT_MODEL[p] || '').trim(); },
    async complete(system, user, maxTokens) {
      const p = pref('ai.provider');
      const key = Secrets.get(p);
      const model = this.model();
      if (!key && p !== 'custom') throw new Error('Add an API key in Settings to use AI analysis.');
      let url;
      const headers = { 'Content-Type': 'application/json' };
      let body;
      if (p === 'anthropic') {
        url = 'https://api.anthropic.com/v1/messages';
        Object.assign(headers, { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' });
        // Current Claude models think adaptively: they reject sampling parameters such as temperature,
        // and thinking counts toward max_tokens, so leave room for it. Low effort keeps the cost down.
        body = { model, max_tokens: Math.max(maxTokens || 0, 8000), system, messages: [{ role: 'user', content: user }], output_config: { effort: 'low' } };
      } else if (p === 'gemini') {
        url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
        headers['x-goog-api-key'] = key;
        body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { temperature: 0.2, responseMimeType: 'application/json' } };
      } else {
        const base = (p === 'custom' ? pref('ai.baseURL') || 'http://localhost:11434/v1' : 'https://api.openai.com/v1').replace(/\/+$/, '');
        url = base + '/chat/completions';
        if (key) headers.Authorization = 'Bearer ' + key;
        body = { model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
        if (p === 'openai') body.response_format = { type: 'json_object' };
      }
      const send = () => request('POST', url, { headers, body: JSON.stringify(body), responseType: 'json', timeout: 180000 });
      const parse = x => { let d = x.response; if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { /* keep */ } } return d; };
      let xhr = await send();
      let data = parse(xhr);
      // Older models that don't take an effort setting: retry once without it.
      if (p === 'anthropic' && xhr.status === 400 && body.output_config && /output_config|effort/i.test(JSON.stringify(data || ''))) {
        delete body.output_config;
        xhr = await send();
        data = parse(xhr);
      }
      if (xhr.status !== 200) {
        const msg = (data && data.error && (data.error.message || data.error.type)) || ('HTTP ' + xhr.status);
        throw new Error('AI request failed: ' + msg);
      }
      if (p === 'anthropic') return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
      if (p === 'gemini') {
        const c = data.candidates && data.candidates[0];
        return c && c.content && c.content.parts ? c.content.parts.map(x => x.text || '').join('') : '';
      }
      return data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content || '' : '';
    },
  };
  async function fullTextOf(item) {
    let att = null;
    try { att = await item.getBestAttachment(); } catch (e) { /* ignore */ }
    if (!att) return '';
    try {
      const t = await att.attachmentText;
      if (t && t.trim().length > 50) return t;
    } catch (e) { /* ignore */ }
    try {
      const f = Zotero.FullText.getItemCacheFile(att);
      const p = f && (f.path || f);
      if (p && await IOUtils.exists(p)) return await IOUtils.readUTF8(p);
    } catch (e) { /* ignore */ }
    return '';
  }
  async function analyzeAI(item, opts) {
    const rec = Store.get(item);
    delete rec.aiError;
    try {
      let text = await fullTextOf(item);
      if (opts && opts.waitForText) {
        for (let i = 0; i < 8 && !text && alive; i++) { await delay(20000); text = await fullTextOf(item); }
      }
      const auths = authors(item);
      const ctx = {
        title: C.plainTitle(field(item, 'title')),
        journal: venueName(item),
        year: yearOf(item),
        doi: doiOf(item),
        authors: auths.slice(0, 40).map(a => (a.first ? a.first + ' ' : '') + a.last).join(', ') + (auths.length > 40 ? ', …, ' + auths[auths.length - 1].last : ''),
        corresponding: rec.oa && rec.oa.corresponding ? rec.oa.corresponding.join(', ') : '',
        institutions: rec.oa && rec.oa.institutions ? rec.oa.institutions.join('; ') : '',
        folders: folderPaths(item).map(p => p.join(' > ')).join('; '),
        abstract: field(item, 'abstractNote').slice(0, 4000),
        fulltext: text ? C.excerpt(text, 14000) : '',
      };
      const prompt = C.buildPrompt(ctx, { focus: pref('focus'), vocabMaterials: vocab('materials'), vocabTechniques: vocab('techniques') });
      const out = C.parseAIJSON(await LLM.complete(prompt.system, prompt.user));
      const auto = rec.auto || (rec.auto = {});
      if (out.pi) { auto.pi = out.pi; auto.piSrc = 'ai'; auto.piEvidence = out.piEvidence; }
      if (out.materials.length) auto.materials = C.canonicalMaterials(out.materials, vocab('materials'));
      if (out.techniques.length) auto.techniques = C.canonicalTechniques(out.techniques, vocab('techniques'));
      rec.ai = {
        importance: out.importance, novelty: out.novelty, rigor: out.rigor,
        reason: out.reason, oneLine: out.oneLine, model: LLM.model(), at: Date.now(),
        basis: ctx.fulltext ? 'full text' : 'abstract',
      };
    } catch (e) {
      rec.aiError = String(e.message || e);
      throw e;
    } finally {
      Store.changed('data');
    }
  }

  // --------------------------------------------------------------- reading
  function pdfApp(reader) {
    try {
      const v = reader._internalReader && reader._internalReader._primaryView;
      return v && v._iframeWindow && v._iframeWindow.PDFViewerApplication;
    } catch (e) { return null; }
  }
  function pageInfo(reader) {
    const app = pdfApp(reader);
    let page = app && app.page;
    let total = app && app.pdfDocument && app.pdfDocument.numPages;
    if (!page || !total) {
      try {
        const st = reader._internalReader._state.primaryViewStats;
        if (st && st.pagesCount) { page = (st.pageIndex || 0) + 1; total = st.pagesCount; }
      } catch (e) { /* ignore */ }
    }
    return page && total ? { page, total, app } : null;
  }
  function readerItem(reader) {
    const att = Zotero.Items.get(reader.itemID);
    return att ? { att, item: regularOf(att) || att } : null;
  }
  function readingRec(item, total) {
    const rec = Store.get(item);
    const r = rec.reading || (rec.reading = {});
    if (r.total !== total) {
      const old = r.visited || '';
      r.visited = (old + '0'.repeat(total)).slice(0, total);
      r.total = total;
      if (r.bookmark > total) r.bookmark = null;
    }
    return r;
  }
  const Reading = {
    pending: null,
    isActive(reader) {
      try {
        if (reader.tabID) {
          const tabs = Zotero.getMainWindow().Zotero_Tabs;
          return tabs && tabs.selectedID === reader.tabID;
        }
        const d = reader._window && reader._window.document;
        return !!(d && d.hasFocus && d.hasFocus());
      } catch (e) { return false; }
    },
    tick() {
      for (const reader of Zotero.Reader._readers || []) {
        if (reader._type && reader._type !== 'pdf') continue;
        this.toolbar(reader);
        if (!this.isActive(reader)) continue;
        const info = pageInfo(reader);
        const ri = readerItem(reader);
        if (!info || !ri) continue;
        const r = readingRec(ri.item, info.total);
        let changed = false;
        if (r.page !== info.page) { r.page = info.page; changed = true; }
        if (r.attID !== ri.att.id) { r.attID = ri.att.id; changed = true; }
        const now = Date.now();
        const k = ri.item.id + ':' + info.page;
        if (!this.pending || this.pending.k !== k) this.pending = { k, since: now };
        else if (now - this.pending.since >= DWELL_MS && r.visited[info.page - 1] !== '1') {
          r.visited = r.visited.slice(0, info.page - 1) + '1' + r.visited.slice(info.page);
          changed = true;
        }
        if (changed) { r.at = now; Store.changed('reading'); }
        this.paintButtons(reader, r, info.page);
      }
    },
    toolbar(reader) {
      let doc;
      try { doc = reader._iframeWindow && reader._iframeWindow.document; } catch (e) { return; }
      if (!doc || doc.getElementById('shoa-bookmark')) return;
      const end = doc.querySelector('.toolbar .end');
      const start = doc.querySelector('.toolbar .start');
      const bar = end || start;
      if (!bar) return;
      const btnStyle = 'display:inline-flex;align-items:center;gap:4px;width:auto;min-width:28px;padding:0 6px;font:inherit;font-size:12px;cursor:pointer';
      const wrap = h(doc, 'span', { id: 'shoa-bookmark', style: 'display:inline-flex;align-items:center;gap:2px;margin:0 4px' });
      const set = h(doc, 'button', { class: 'toolbar-button', title: 'Bookmark this page', style: btnStyle, 'aria-label': 'Bookmark this page' });
      const go = h(doc, 'button', { class: 'toolbar-button', title: 'Go to bookmark', style: btnStyle + ';display:none' });
      set.addEventListener('click', () => {
        const info = pageInfo(reader);
        const ri = readerItem(reader);
        if (!info || !ri) return;
        const r = readingRec(ri.item, info.total);
        r.bookmark = r.bookmark === info.page ? null : info.page;
        r.bmAt = Date.now();
        r.at = Date.now();
        Store.changed('reading');
        this.paintButtons(reader, r, info.page);
      });
      go.addEventListener('click', () => {
        const ri = readerItem(reader);
        const rec = ri && Store.peek(ri.item);
        const info = pageInfo(reader);
        if (rec && rec.reading && rec.reading.bookmark && info && info.app) info.app.page = rec.reading.bookmark;
      });
      wrap.append(set, go);
      if (end) end.prepend(wrap); else bar.append(wrap);
      const ri = readerItem(reader);
      const info = pageInfo(reader);
      const rec = ri && Store.peek(ri.item);
      if (info && rec && rec.reading) this.paintButtons(reader, rec.reading, info.page);
      else this.paintButtons(reader, {}, 0);
    },
    paintButtons(reader, r, page) {
      let doc;
      try { doc = reader._iframeWindow.document; } catch (e) { return; }
      const wrap = doc && doc.getElementById('shoa-bookmark');
      if (!wrap) return;
      const [set, go] = wrap.children;
      const on = !!r.bookmark && r.bookmark === page;
      const sig = (r.bookmark || 0) + ':' + page;
      if (wrap.dataset.sig === sig) return;
      wrap.dataset.sig = sig;
      set.replaceChildren(bookmarkIcon(doc, 11, on));
      set.title = on ? 'Remove the bookmark from this page' : 'Bookmark this page';
      set.setAttribute('aria-pressed', on ? 'true' : 'false');
      go.style.display = r.bookmark && !on ? 'inline-flex' : 'none';
      go.textContent = r.bookmark ? 'p. ' + r.bookmark : '';
      go.title = r.bookmark ? 'Go to bookmark, page ' + r.bookmark + ' of ' + (r.total || '?') : '';
    },
    cleanup() {
      for (const reader of Zotero.Reader._readers || []) {
        try { const e = reader._iframeWindow.document.getElementById('shoa-bookmark'); if (e) e.remove(); } catch (e) { /* ignore */ }
      }
    },
  };
  async function openAtBookmark(item) {
    const rec = Store.peek(item);
    const r = rec && rec.reading;
    let att = r && r.attID ? Zotero.Items.get(r.attID) : null;
    if (!att || att.deleted) { try { att = await item.getBestAttachment(); } catch (e) { att = null; } }
    if (!att) return;
    const page = r ? r.bookmark || r.page : null;
    await Zotero.Reader.open(att.id, page ? { pageIndex: page - 1 } : undefined);
  }

  // ---------------------------------------------------------------- editor
  const POP_CSS = `
:host{all:initial;position:fixed;z-index:2147483000;display:block;
  --bg:var(--material-background,#fff);--fg:var(--fill-primary,#1d1f23);--muted:var(--fill-secondary,#5d636b);
  --line:var(--fill-quinary,rgba(0,0,0,.1));--accent:var(--accent-blue,#2f6fde);
  font:12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg)}
@media (prefers-color-scheme:dark){:host{--bg:var(--material-background,#232327);--fg:var(--fill-primary,#ececef);
  --muted:var(--fill-secondary,#a8a8b3);--line:var(--fill-quinary,rgba(255,255,255,.12))}}
.pop{width:330px;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px 12px 12px;
  box-shadow:0 10px 28px rgba(0,0,0,.28)}
.head{display:flex;align-items:baseline;gap:8px;margin-bottom:8px}
.head b{font-size:13px}.head span{color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.box{display:flex;flex-wrap:wrap;gap:4px;align-items:center;border:1px solid var(--line);border-radius:5px;padding:4px;min-height:28px;
  background:color-mix(in srgb,var(--fg) 3%,transparent)}
.box:focus-within,input.text:focus{outline:2px solid color-mix(in srgb,var(--accent) 60%,transparent);outline-offset:0}
.chip{display:inline-flex;align-items:center;gap:3px;padding:1px 3px 1px 6px;border-radius:3px;background:color-mix(in srgb,var(--fg) 12%,transparent)}
.chip button{all:unset;cursor:pointer;width:14px;text-align:center;border-radius:2px;color:var(--muted)}
.chip button:hover{background:color-mix(in srgb,var(--fg) 15%,transparent);color:var(--fg)}
input{font:inherit;color:inherit;background:transparent;border:0;outline:0;min-width:80px;flex:1;padding:3px 2px}
input.text{width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:5px;padding:5px 7px;
  background:color-mix(in srgb,var(--fg) 3%,transparent)}
.label{color:var(--muted);margin:9px 0 4px}
.sugg{display:flex;flex-wrap:wrap;gap:4px}
.sugg button{all:unset;cursor:pointer;padding:1px 6px;border-radius:3px;border:1px dashed var(--line);color:var(--muted)}
.sugg button:hover,.sugg button:focus-visible{border-style:solid;color:var(--fg)}
.note{color:var(--muted);margin-top:8px;white-space:pre-wrap}
.row{display:flex;gap:6px;justify-content:flex-end;margin-top:12px;flex-wrap:wrap}
.row button{font:inherit;color:var(--fg);background:transparent;border:1px solid var(--line);border-radius:5px;padding:4px 10px;cursor:pointer}
.row button:hover{background:color-mix(in srgb,var(--fg) 8%,transparent)}
.row button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
.row .left{margin-right:auto}
button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}`;

  const FIELD_NAMES = { pi: 'PI', materials: 'Materials', techniques: 'Techniques', if: 'Impact factor', ai: 'AI rating' };
  const Editor = {
    host: null, off: null, key: '',
    close() {
      if (this.off) this.off();
      this.off = null;
      if (this.host) this.host.remove();
      this.host = null;
      this.key = '';
    },
    open(item, f, anchor) {
      const k = item.id + ':' + f;
      if (this.host && this.key === k) return;
      this.close();
      const doc = anchor.ownerDocument;
      const win = doc.defaultView;
      const rec = Store.get(item);
      const host = h(doc, 'div', { id: 'shoa-editor' });
      const root = host.attachShadow({ mode: 'open' });
      root.append(h(doc, 'style', { text: POP_CSS }));
      const pop = h(doc, 'div', { class: 'pop', role: 'dialog', 'aria-label': 'Edit ' + FIELD_NAMES[f] });
      root.append(pop);
      pop.append(h(doc, 'div', { class: 'head' }, h(doc, 'b', { text: FIELD_NAMES[f] }), h(doc, 'span', { text: shortLabel(item, rec) })));
      const row = h(doc, 'div', { class: 'row' });
      let collect;
      let first;
      const isList = f === 'materials' || f === 'techniques';
      if (isList) {
        let list = terms(item, rec, f).list.slice();
        const box = h(doc, 'div', { class: 'box' });
        const input = h(doc, 'input', { type: 'text', placeholder: f === 'materials' ? 'e.g. Bi2212-OP94' : 'e.g. Tr-ARPES', 'aria-label': 'Add ' + f });
        const sugg = h(doc, 'div', { class: 'sugg' });
        const paint = () => {
          box.replaceChildren();
          list.forEach((v, i) => {
            const x = h(doc, 'button', { text: '×', title: 'Remove ' + v, 'aria-label': 'Remove ' + v });
            x.addEventListener('click', () => { list.splice(i, 1); paint(); input.focus(); });
            box.append(h(doc, 'span', { class: 'chip' }, v, x));
          });
          box.append(input);
          const q = input.value.trim().toLowerCase();
          const have = new Set(list.map(v => v.toLowerCase()));
          const ai = (rec.auto && rec.auto[f]) || [];
          const pool = C.uniq(ai.concat(detected(item)[f] || [], vocab(f)));
          sugg.replaceChildren();
          pool.filter(v => !have.has(v.toLowerCase()) && (!q || v.toLowerCase().includes(q))).slice(0, 14).forEach(v => {
            const b = h(doc, 'button', { text: v, title: ai.includes(v) ? 'Suggested by AI' : 'From your list' });
            b.addEventListener('click', () => { list.push(v); input.value = ''; paint(); input.focus(); });
            sugg.append(b);
          });
        };
        const add = () => {
          for (const v of C.parseList(input.value)) if (!list.some(x => x.toLowerCase() === v.toLowerCase())) list.push(v);
          input.value = '';
          paint();
        };
        input.addEventListener('input', () => { if (/[,;]/.test(input.value)) add(); else paint(); });
        input.addEventListener('keydown', e => {
          if (e.key === 'Enter') { e.preventDefault(); if (input.value.trim()) add(); else save(); }
          if (e.key === 'Backspace' && !input.value && list.length) { list.pop(); paint(); }
        });
        box.addEventListener('click', e => { if (e.target === box) input.focus(); });
        pop.append(box, h(doc, 'div', { class: 'label', text: 'Suggestions' }), sugg);
        paint();
        first = input;
        collect = () => { add(); return list.slice(); };
      } else {
        const m = metrics(item);
        let cur = '';
        if (f === 'pi') cur = valueOf(rec, 'pi');
        if (f === 'if') cur = m.ifUser != null ? String(m.ifUser) : '';
        if (f === 'ai') cur = m.aiUser != null ? String(m.aiUser) : '';
        const input = h(doc, 'input', {
          class: 'text', type: f === 'pi' ? 'text' : 'number', value: cur,
          placeholder: f === 'pi' ? 'Lastname (Institution)' : f === 'if' ? (m.ifAuto != null ? String(m.ifAuto) : 'e.g. 3.7') : (m.ai != null ? String(m.ai) : '1 to 10'),
          'aria-label': FIELD_NAMES[f],
        });
        if (f === 'if') { input.step = '0.1'; input.min = '0'; }
        if (f === 'ai') { input.step = '1'; input.min = '1'; input.max = '10'; }
        input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
        pop.append(input);
        if (f === 'pi') {
          const sugg = h(doc, 'div', { class: 'sugg' });
          const a = authors(item);
          const opts = C.uniq([rec.auto && rec.auto.pi].concat((rec.oa && rec.oa.corresponding) || [], a.length ? [a[a.length - 1].last] : []).filter(Boolean));
          for (const v of opts) {
            const b = h(doc, 'button', { text: v });
            b.addEventListener('click', () => { input.value = v; input.focus(); });
            sugg.append(b);
          }
          if (opts.length) pop.append(h(doc, 'div', { class: 'label', text: 'Suggestions' }), sugg);
          if (rec.auto && rec.auto.piEvidence) pop.append(h(doc, 'div', { class: 'note', text: 'Automatic value: ' + rec.auto.piEvidence }));
        }
        if (f === 'if') {
          pop.append(h(doc, 'div', {
            class: 'note',
            text: m.ifAuto != null
              ? 'Automatic: ' + m.ifAuto + ', the OpenAlex 2-year mean citedness of ' + ((m.src && m.src.name) || 'this journal') + '. Enter the official impact factor to use it instead.'
              : 'No journal data yet. Enter the impact factor, or wait for OpenAlex.',
          }));
        }
        if (f === 'ai') {
          const a = rec.ai;
          pop.append(h(doc, 'div', {
            class: 'note',
            text: a ? 'AI said ' + (a.importance || '?') + '/10' + (a.reason ? ': ' + a.reason : '') + (a.oneLine ? '\nFinding: ' + a.oneLine : '') : 'Not analyzed yet. Enter your own rating, or run the AI.',
          }));
          const rerun = h(doc, 'button', { text: a ? 'Analyze again' : 'Analyze with AI', class: 'left' });
          rerun.addEventListener('click', () => { Jobs.analyze([item]); this.close(); });
          row.append(rerun);
        }
        first = input;
        collect = () => {
          const v = input.value.trim();
          if (f === 'pi') return v;
          if (v === '') return undefined;
          const n = Number(v);
          if (!isFinite(n) || n < 0 || (f === 'ai' && (n < 1 || n > 10))) throw new Error(f === 'ai' ? 'Enter a rating from 1 to 10.' : 'Enter a positive number.');
          return f === 'ai' ? Math.round(n) : n;
        };
      }
      const err = h(doc, 'div', { class: 'note', role: 'status' });
      const save = () => {
        let v;
        try { v = collect(); } catch (e) { err.textContent = e.message; return; }
        rec.user = rec.user || {};
        if (v === undefined) delete rec.user[f];
        else rec.user[f] = v;
        if (isList) learnVocab(f, v);
        Store.changed('data');
        this.close();
      };
      const hasUser = rec.user && rec.user[f] !== undefined;
      if (hasUser) {
        const reset = h(doc, 'button', { text: 'Use automatic value', class: row.children.length ? '' : 'left' });
        reset.addEventListener('click', () => { delete rec.user[f]; Store.changed('data'); this.close(); });
        row.append(reset);
      }
      const cancel = h(doc, 'button', { text: 'Cancel' });
      cancel.addEventListener('click', () => this.close());
      const ok = h(doc, 'button', { text: 'Save', class: 'primary' });
      ok.addEventListener('click', save);
      row.append(cancel, ok);
      pop.append(err, row);
      pop.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); this.close(); } });
      stopKeys(host);
      (doc.documentElement || doc.body).append(host);
      // Position under the anchor, kept inside the window.
      const r = anchor.getBoundingClientRect();
      const W = win.innerWidth || 1200;
      const H = win.innerHeight || 800;
      const left = Math.max(8, Math.min(r.left, W - 346));
      const below = r.bottom + 4;
      host.style.left = left + 'px';
      host.style.top = (below + 260 > H ? Math.max(8, r.top - 268) : below) + 'px';
      const outside = e => { if (!e.composedPath().includes(host)) this.close(); };
      doc.addEventListener('mousedown', outside, true);
      this.off = () => doc.removeEventListener('mousedown', outside, true);
      this.host = host;
      this.key = k;
      setTimeout(() => { try { first.focus(); } catch (e) { /* ignore */ } }, 0);
    },
  };

  // ------------------------------------------------------------ map panel
  const PANEL_CSS = `
:host{all:initial;display:block;height:100%;
  --bg:var(--material-background,#fff);--side:var(--material-sidepane,#f5f5f6);--fg:var(--fill-primary,#1d1f23);
  --muted:var(--fill-secondary,#5d636b);--faint:var(--fill-tertiary,#8b9097);--line:var(--fill-quinary,rgba(0,0,0,.09));
  --accent:var(--accent-blue,#2f6fde);--edge:rgba(84,96,118,.42);--halo:rgba(255,255,255,.9);
  font:12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg)}
@media (prefers-color-scheme:dark){:host{--bg:var(--material-background,#1e1e21);--side:var(--material-sidepane,#252529);
  --fg:var(--fill-primary,#ececef);--muted:var(--fill-secondary,#a8a8b3);--faint:var(--fill-tertiary,#7d7d88);
  --line:var(--fill-quinary,rgba(255,255,255,.09));--edge:rgba(176,186,206,.36);--halo:rgba(20,20,24,.92)}}
*{box-sizing:border-box}
.wrap{display:flex;flex-direction:column;height:100%;background:var(--bg);border-top:1px solid var(--line);position:relative}
.grip{position:absolute;top:-4px;left:0;right:0;height:8px;cursor:ns-resize;z-index:3}
.bar{display:flex;align-items:center;gap:8px;padding:5px 10px;border-bottom:1px solid var(--line);flex-wrap:wrap;min-height:34px}
.title{display:flex;align-items:baseline;gap:8px;margin-right:4px}
.title b{font-size:13px;font-weight:600}
.stats{color:var(--muted);font-variant-numeric:tabular-nums}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:5px;overflow:hidden}
.seg span{padding:2px 7px;color:var(--muted);border-right:1px solid var(--line);align-self:center}
.seg button{all:unset;cursor:pointer;padding:2px 8px;color:var(--muted)}
.seg button+button{border-left:1px solid var(--line)}
.seg button[aria-pressed=true]{color:var(--fg);background:color-mix(in srgb,var(--accent) 18%,transparent)}
.seg button:hover{color:var(--fg)}
label.check{display:inline-flex;align-items:center;gap:5px;color:var(--muted);cursor:pointer}
.status{color:var(--muted);flex:1;min-width:40px;display:flex;gap:6px;align-items:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.status.warn{color:#d9822b}
.btn{font:inherit;color:var(--fg);background:transparent;border:1px solid var(--line);border-radius:5px;padding:3px 9px;cursor:pointer;white-space:nowrap}
.btn:hover{background:color-mix(in srgb,var(--fg) 8%,transparent)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
.btn:disabled{opacity:.45;cursor:default}
button:focus-visible,.seg button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.body{flex:1;display:flex;min-height:0;position:relative}
.stage{flex:1;position:relative;min-width:0;overflow:hidden}
svg.map{display:block;width:100%;height:100%;user-select:none;cursor:grab}
svg.map.panning{cursor:grabbing}
.edge{stroke:var(--edge);stroke-width:1.1;fill:none}
.arrow{fill:var(--edge)}
.shared{stroke:var(--edge);stroke-dasharray:3 4;stroke-width:1;opacity:.6}
.node{cursor:pointer}
.node .lbl{font-size:10px;fill:var(--muted);paint-order:stroke;stroke:var(--halo);stroke-width:3px;stroke-linejoin:round}
.node.sel .core{stroke:var(--fg);stroke-width:2}
.node.sel .lbl{fill:var(--fg);font-weight:600}
svg.focus .node:not(.hl),svg.focus .edge:not(.hl),svg.focus .arrow:not(.hl),svg.focus .shared:not(.hl){opacity:.12}
svg.focus .edge.hl{stroke:var(--accent);stroke-width:1.8}
svg.focus .arrow.hl{fill:var(--accent)}
svg.focus .node.hl .lbl{fill:var(--fg)}
.axis line,.divider{stroke:var(--line)}
.axis-note{font-size:10px;fill:var(--faint)}
.axis text{font-size:10px;fill:var(--faint);font-variant-numeric:tabular-nums}
.tip{position:absolute;pointer-events:none;max-width:340px;background:var(--bg);border:1px solid var(--line);border-radius:6px;
  padding:8px 10px;box-shadow:0 8px 22px rgba(0,0,0,.25);display:none;z-index:4}
.tip .t{font-weight:600;margin-bottom:2px}
.tip .s{color:var(--muted);margin-bottom:6px}
.grid{display:grid;grid-template-columns:auto 1fr;gap:1px 10px;font-variant-numeric:tabular-nums}
.grid dt{color:var(--muted)}.grid dd{margin:0}
.legend{position:absolute;left:10px;bottom:8px;display:flex;gap:14px;align-items:center;color:var(--muted);font-size:11px;
  background:color-mix(in srgb,var(--bg) 85%,transparent);padding:3px 6px;border-radius:4px;flex-wrap:wrap;max-width:calc(100% - 20px)}
.legend .ramp{display:inline-block;width:70px;height:7px;border-radius:4px;vertical-align:middle;margin:0 4px}
.legend .dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:3px;vertical-align:-1px}
.empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--muted);text-align:center;padding:20px;pointer-events:none}
.detail{width:300px;flex:none;border-left:1px solid var(--line);background:var(--side);overflow:auto;padding:10px 12px}
.detail h3{font-size:13px;margin:0 0 2px;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.detail .sub{color:var(--muted);margin-bottom:10px}
.detail .sec{margin-top:10px}
.detail .k{color:var(--muted);margin-bottom:3px;display:flex;justify-content:space-between;align-items:center}
.detail .k button{all:unset;cursor:pointer;color:var(--accent)}
.detail .k button:hover{text-decoration:underline}
.chips{display:flex;flex-wrap:wrap;gap:4px}
.chips span{padding:1px 6px;border-radius:3px;background:color-mix(in srgb,var(--fg) 11%,transparent)}
.chips .empty-v{background:none;color:var(--faint);padding:1px 0}
.chips.auto span{font-style:italic;opacity:.75}
.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 6px;margin-top:4px}
.metrics div b{display:block;font-size:15px;font-weight:600;font-variant-numeric:tabular-nums}
.metrics div span{color:var(--muted);font-size:11px}
.note{color:var(--muted);white-space:pre-wrap}
.err{color:#d9534f;white-space:pre-wrap}
.actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px}
.list button{all:unset;cursor:pointer;display:block;padding:3px 0;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.list button:hover{color:var(--accent)}
.list b{font-variant-numeric:tabular-nums;color:var(--muted);font-weight:400;margin-right:6px}
.sheet{position:absolute;inset:0;background:var(--bg);overflow:auto;padding:14px 18px;z-index:5;display:none}
.sheet.open{display:block}
.form{display:grid;grid-template-columns:minmax(150px,220px) minmax(220px,560px);gap:10px 16px;align-items:start}
.form label{color:var(--muted);padding-top:4px}
.form input[type=text],.form input[type=password],.form input[type=number],.form select,.form textarea{font:inherit;color:var(--fg);
  background:color-mix(in srgb,var(--fg) 4%,transparent);border:1px solid var(--line);border-radius:5px;padding:5px 7px;width:100%}
.form textarea{min-height:52px;resize:vertical}
.form .hint{grid-column:2;color:var(--faint);margin-top:-6px;font-size:11px}
.form .checks{display:flex;flex-direction:column;gap:5px}
.form .checks label{color:var(--fg);padding:0;display:flex;gap:6px;align-items:center}
.sheet h2{font-size:14px;margin:0 0 12px;font-weight:600}
.sheet .actions{margin-top:16px}`;

  class Panel {
    constructor(win) {
      this.win = win;
      this.doc = win.document;
      this.pos = new Map();
      this.pinned = new Set();
      this.view = { x: 0, y: 0, k: 1 };
      this.sig = '';
      this.selSig = '';
      this.nodes = [];
      this.edges = [];
      this.shared = [];
      this.fitted = false;
      this.build();
    }
    build() {
      const doc = this.doc;
      const host = h(doc, 'div', { id: 'shoa-panel' });
      host.style.cssText = 'flex:0 0 auto;min-height:0;position:relative;display:block;height:' + Math.max(140, +pref('panel.height') || 300) + 'px';
      const pane = doc.getElementById('zotero-items-pane');
      if (pane) pane.append(host);
      else {
        const tree = doc.getElementById('zotero-items-tree');
        if (!tree || !tree.parentNode) throw new Error('Items pane not found');
        tree.parentNode.insertBefore(host, tree.nextSibling);
      }
      this.host = host;
      const root = host.attachShadow({ mode: 'open' });
      this.root = root;
      root.append(h(doc, 'style', { text: PANEL_CSS }));
      const wrap = h(doc, 'div', { class: 'wrap' });
      root.append(wrap);
      const grip = h(doc, 'div', { class: 'grip', title: 'Drag to resize', role: 'separator', 'aria-orientation': 'horizontal' });
      this.bindGrip(grip);
      // Header
      const bar = h(doc, 'div', { class: 'bar' });
      this.stats = h(doc, 'span', { class: 'stats' });
      bar.append(h(doc, 'div', { class: 'title' }, h(doc, 'b', { text: 'Paper map' }), this.stats));
      bar.append(this.seg('Layout', 'map.layout', [['network', 'Network'], ['timeline', 'Timeline']]));
      bar.append(this.seg('Size', 'map.size', [['cites', 'Citations'], ['score', 'Score']]));
      bar.append(this.seg('Color', 'map.color', [['score', 'Score'], ['ai', 'AI'], ['technique', 'Technique'], ['folder', 'Folder'], ['year', 'Year']]));
      const shared = h(doc, 'input', { type: 'checkbox' });
      shared.checked = !!pref('map.shared');
      shared.addEventListener('change', () => { setPref('map.shared', shared.checked); this.refresh(true); });
      bar.append(h(doc, 'label', { class: 'check', title: 'Dashed lines join papers that study the same compound' }, shared, 'Shared materials'));
      this.statusEl = h(doc, 'div', { class: 'status', role: 'status' });
      bar.append(this.statusEl);
      bar.append(
        h(doc, 'button', { class: 'btn', text: 'Update citations', title: 'Look up Google Scholar and OpenAlex for the selected papers (or the whole view if none are selected)', onclick: () => this.runCitations() }),
        h(doc, 'button', { class: 'btn', text: 'Analyze with AI', title: 'Fill PI, materials, techniques and an importance rating for the selected papers', onclick: () => this.runAI() }),
        h(doc, 'button', { class: 'btn', text: 'Settings', onclick: () => this.openSettings() }),
        h(doc, 'button', { class: 'btn', text: 'Hide', title: 'Hide the paper map (Tools menu or the Map button brings it back)', onclick: () => UI.toggle(this.win, false) })
      );
      // Body
      const body = h(doc, 'div', { class: 'body' });
      const stage = h(doc, 'div', { class: 'stage' });
      this.svg = h(doc, 'svg', { svg: true, class: 'map', role: 'img', 'aria-label': 'Citation map of papers in this view' });
      this.tip = h(doc, 'div', { class: 'tip' });
      this.legend = h(doc, 'div', { class: 'legend' });
      this.empty = h(doc, 'div', { class: 'empty' });
      stage.append(this.svg, this.tip, this.legend, this.empty);
      this.stage = stage;
      this.detail = h(doc, 'aside', { class: 'detail', 'aria-label': 'Selected paper' });
      body.append(stage, this.detail);
      this.sheet = h(doc, 'div', { class: 'sheet' });
      wrap.append(grip, bar, body, this.sheet);
      stopKeys(host);
      this.bindStage();
      try {
        this.ro = new this.win.ResizeObserver(() => { if (this.fitted) this.fit(); });
        this.ro.observe(stage);
      } catch (e) { /* ignore */ }
      this.status();
      this.refresh(true);
      this.nudgeTree();
    }
    destroy() {
      try { if (this.ro) this.ro.disconnect(); } catch (e) { /* ignore */ }
      this.host.remove();
      this.nudgeTree();
    }
    nudgeTree() { try { this.win.dispatchEvent(new this.win.Event('resize')); } catch (e) { /* ignore */ } }
    seg(name, key, options) {
      const doc = this.doc;
      const s = h(doc, 'div', { class: 'seg', role: 'group', 'aria-label': name }, h(doc, 'span', { text: name }));
      for (const [v, label] of options) {
        const b = h(doc, 'button', { text: label, 'aria-pressed': String(pref(key) === v) });
        b.addEventListener('click', () => {
          setPref(key, v);
          for (const x of s.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
          if (key === 'map.layout') { this.pos.clear(); this.pinned.clear(); this.fitted = false; }
          this.refresh(true);
        });
        s.append(b);
      }
      return s;
    }
    bindGrip(grip) {
      grip.addEventListener('pointerdown', e => {
        e.preventDefault();
        const y0 = e.clientY;
        const h0 = this.host.getBoundingClientRect().height;
        grip.setPointerCapture(e.pointerId);
        const move = ev => {
          const max = Math.max(200, this.win.innerHeight * 0.75);
          this.host.style.height = Math.round(Math.max(140, Math.min(max, h0 - (ev.clientY - y0)))) + 'px';
        };
        const up = () => {
          grip.removeEventListener('pointermove', move);
          grip.removeEventListener('pointerup', up);
          setPref('panel.height', Math.round(this.host.getBoundingClientRect().height));
          this.nudgeTree();
          this.fit();
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', up);
      });
    }
    status() {
      const doc = this.doc;
      const el = this.statusEl;
      if (!el) return;
      el.replaceChildren();
      el.classList.toggle('warn', !!Scholar.blockedURL);
      if (Scholar.blockedURL) {
        el.append('Google Scholar asked for a CAPTCHA. ' + Scholar.deferred.size + ' waiting.');
        el.append(h(doc, 'button', { class: 'btn', text: 'Solve CAPTCHA', onclick: () => Scholar.solve() }));
        el.append(h(doc, 'button', { class: 'btn', text: 'Resume', onclick: () => Scholar.resume() }));
        return;
      }
      const parts = [];
      if (Jobs.oa.size) parts.push(Jobs.oa.size + ' OpenAlex');
      if (Jobs.gs.size) parts.push(Jobs.gs.size + ' Google Scholar');
      if (Jobs.ai.size) parts.push(Jobs.ai.size + ' AI');
      el.textContent = parts.length ? 'Fetching ' + parts.join(', ') : '';
    }
    targets() {
      const zp = this.win.ZoteroPane;
      let sel = [];
      try { sel = zp.getSelectedItems().map(regularOf).filter(Boolean); } catch (e) { /* ignore */ }
      sel = C.uniq(sel.map(i => i.id)).map(id => Zotero.Items.get(id));
      return sel.length ? sel : this.nodes.map(n => n.item);
    }
    runCitations() {
      const items = this.targets();
      if (items.length > 30 && !Services.prompt.confirm(this.win, 'Update citations', 'Look up ' + items.length + ' papers on Google Scholar? Large batches are spaced out to avoid CAPTCHAs and can take a while.')) return;
      Jobs.citations(items);
    }
    runAI() {
      const items = this.targets();
      if (!Secrets.has() && pref('ai.provider') !== 'custom') { this.openSettings('Add an API key to analyze papers with AI.'); return; }
      if (items.length > 5 && !Services.prompt.confirm(this.win, 'Analyze with AI', 'Analyze ' + items.length + ' papers with ' + LLM.model() + '? Each paper is one request to your AI account.')) return;
      Jobs.analyze(items);
    }

    // ---- graph
    refresh(force) {
      if (!this.host.isConnected || this.dragging) return;
      const zp = this.win.ZoteroPane;
      let items = [];
      try { items = (zp.getSortedItems() || []).filter(i => i && i.isRegularItem && i.isRegularItem()); } catch (e) { items = []; }
      const total = items.length;
      items = items.slice(0, MAX_NODES);
      const sig = total + ':' + items.map(i => i.id).join(',') + '|' + Store.rev + '|' + pref('map.layout') + pref('map.size') + pref('map.color') + pref('map.shared');
      if (!force && sig === this.sig) return;
      this.sig = sig;
      this.total = total;
      const sizeBy = pref('map.size');
      const colorBy = pref('map.color');
      const order = techOrder();
      let cur = null;
      try { cur = zp.getSelectedCollection() || null; } catch (e) { cur = null; }
      const nodes = items.map(item => {
        const m = metrics(item);
        const rec = m.rec;
        const techniques = terms(item, rec, 'techniques').list;
        return {
          id: item.id, item, m, rec,
          label: shortLabel(item, rec),
          year: yearOf(item),
          oaID: rec.oa && rec.oa.id,
          refs: new Set((rec.oa && rec.oa.refs) || []),
          techniques, materials: terms(item, rec, 'materials').list,
          folder: colorBy === 'folder' ? folderLabel(item, cur) : '',
          r: sizeBy === 'score' ? (m.score == null ? 5 : 5 + (m.score / 100) * 22) : C.radiusFor(m.cites),
          w: shortLabel(item, rec).length * 5.6 + 8,
          color: null, tech: techniques[0] || null,
        };
      });
      const years = nodes.map(n => n.year).filter(Boolean);
      const ymin = years.length ? Math.min.apply(null, years) : 0;
      const ymax = years.length ? Math.max.apply(null, years) : 1;
      // Folders get colors in order of size, so the biggest subfolders get the most distinct ones.
      const folderOrder = new Map();
      if (colorBy === 'folder') {
        const counts = new Map();
        for (const n of nodes) counts.set(n.folder, (counts.get(n.folder) || 0) + 1);
        Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).forEach(([f], i) => folderOrder.set(f, i));
      }
      this.folderOrder = folderOrder;
      for (const n of nodes) {
        if (colorBy === 'technique') n.color = C.categoryColor(n.tech, order);
        else if (colorBy === 'folder') n.color = C.categoryColor(n.folder, folderOrder);
        else if (colorBy === 'score') n.color = n.m.score != null ? C.rampColor(n.m.score / 100) : '#8f9bb3';
        else if (colorBy === 'year') n.color = n.year ? C.rampColor(ymax > ymin ? (n.year - ymin) / (ymax - ymin) : 1) : '#8f9bb3';
        else n.color = n.m.ai != null ? C.rampColor((n.m.ai - 1) / 9) : '#8f9bb3';
      }
      const byOA = new Map();
      nodes.forEach((n, i) => { if (n.oaID) byOA.set(n.oaID, i); });
      const edges = [];
      nodes.forEach((n, i) => {
        for (const ref of n.refs) {
          const j = byOA.get(ref);
          if (j != null && j !== i) edges.push({ s: i, t: j });
        }
      });
      const pairs = new Set(edges.map(e => e.s + '>' + e.t));
      for (const e of edges) e.mutual = pairs.has(e.t + '>' + e.s);
      const shared = [];
      if (pref('map.shared')) {
        const bases = nodes.map(n => new Set(n.materials.map(C.materialBase).filter(Boolean)));
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            if (pairs.has(i + '>' + j) || pairs.has(j + '>' + i)) continue;
            for (const b of bases[i]) if (bases[j].has(b)) { shared.push({ s: i, t: j, base: b }); break; }
          }
        }
      }
      // Layout in a fixed logical box; the view transform fits it to the stage.
      const W = Math.max(600, this.stage.clientWidth || 900);
      const H = Math.max(200, this.stage.clientHeight || 260);
      const known = nodes.filter(n => this.pos.has(n.id)).length;
      const res = C.layout(nodes, edges.concat(shared.map(s => ({ s: s.s, t: s.t }))), {
        width: W, height: H, timeline: pref('map.layout') === 'timeline', prev: this.pos, pinned: this.pinned,
        warm: nodes.length && known / nodes.length > 0.7,
      });
      nodes.forEach((n, i) => { n.x = res.positions[i].x; n.y = res.positions[i].y; this.pos.set(n.id, { x: n.x, y: n.y }); });
      this.years = res.years;
      this.unlinkedWidth = res.unlinkedWidth || 0;
      this.box = { W, H };
      this.nodes = nodes;
      this.edges = edges;
      this.shared = shared;
      this.draw();
      if (!this.fitted) this.fit();
      this.stats.textContent = (total > nodes.length ? nodes.length + ' of ' + total : nodes.length) + ' papers, ' +
        edges.length + ' citation link' + (edges.length === 1 ? '' : 's');
      this.legendPaint(colorBy, order, ymin, ymax);
      this.emptyPaint();
      this.selection(true);
      // Quietly fetch reference lists for papers the map has no data on.
      if (pref('oa.auto')) {
        for (const n of nodes) {
          const oa = n.rec.oa;
          if (!oa || (Date.now() - oa.at > (oa.miss ? 30 : 60) * 864e5)) Jobs.oa.push(n.id, () => fetchOpenAlex(n.item));
        }
      }
    }
    emptyPaint() {
      let msg = '';
      if (!this.nodes.length) msg = 'No papers in this view. Pick a collection to see how its papers cite each other.';
      else if (!this.edges.length) {
        const withRefs = this.nodes.filter(n => n.oaID).length;
        msg = withRefs < this.nodes.length && Jobs.oa.size
          ? 'Loading reference lists from OpenAlex… citation lines appear as they arrive.'
          : 'None of these papers cite each other yet. Citation lines come from OpenAlex reference lists.';
      }
      this.empty.textContent = msg;
      this.empty.style.display = msg ? 'flex' : 'none';
      if (msg && this.nodes.length) { this.empty.style.alignItems = 'flex-start'; this.empty.style.paddingTop = '10px'; }
      else this.empty.style.alignItems = 'center';
    }
    legendPaint(colorBy, order, ymin, ymax) {
      const doc = this.doc;
      const L = this.legend;
      L.replaceChildren();
      L.append(h(doc, 'span', { text: (pref('map.size') === 'score' ? 'Circle size: score' : 'Circle size: citations') }));
      L.append(h(doc, 'span', { text: 'Arrow: cites' }));
      const ramp = 'linear-gradient(90deg,' + [0, 0.2, 0.4, 0.6, 0.8, 1].map(C.rampColor).join(',') + ')';
      const noData = text => L.append(h(doc, 'span', { text, style: 'color:var(--fg)' }));
      if (colorBy === 'score') {
        L.append(h(doc, 'span', null, 'Score 0', h(doc, 'span', { class: 'ramp', style: 'background:' + ramp }), '100', h(doc, 'span', { class: 'dot', style: 'background:#8f9bb3;margin-left:10px' }), 'no data'));
        if (this.nodes.length && !this.nodes.some(n => n.m.score != null)) noData('Scores appear once citation counts load. Click Update citations.');
      }
      if (colorBy === 'ai') {
        L.append(h(doc, 'span', null, 'AI rating 1', h(doc, 'span', { class: 'ramp', style: 'background:' + ramp }), '10', h(doc, 'span', { class: 'dot', style: 'background:#8f9bb3;margin-left:10px' }), 'not rated'));
        if (this.nodes.length && !this.nodes.some(n => n.m.ai != null)) noData('No AI ratings yet. Select papers and click Analyze with AI.');
      }
      if (colorBy === 'folder') {
        const groups = Array.from(this.folderOrder.keys());
        for (const f of groups.slice(0, 8)) L.append(h(doc, 'span', null, h(doc, 'span', { class: 'dot', style: 'background:' + C.categoryColor(f, this.folderOrder) }), f));
        if (groups.length > 8) L.append(h(doc, 'span', { text: '+' + (groups.length - 8) + ' more' }));
        if (groups.length === 1 && this.nodes.length > 1) noData('All in one folder. Turn on View \u2192 Show Items from Subcollections and pick a parent folder.');
      }
      if (colorBy === 'year' && ymin) L.append(h(doc, 'span', null, String(ymin), h(doc, 'span', { class: 'ramp', style: 'background:' + ramp }), String(ymax)));
      if (colorBy === 'technique') {
        const seen = C.uniq(this.nodes.map(n => n.tech).filter(Boolean)).slice(0, 8);
        for (const t of seen) L.append(h(doc, 'span', null, h(doc, 'span', { class: 'dot', style: 'background:' + C.categoryColor(t, order) }), t));
        if (!seen.length) L.append(h(doc, 'span', { text: 'No techniques recorded yet' }));
      }
    }
    draw() {
      const doc = this.doc;
      const svg = this.svg;
      svg.replaceChildren();
      svg.classList.remove('focus');
      this.hovered = null;
      this.tip.style.display = 'none';
      const s = (tag, attrs) => h(doc, tag, Object.assign({ svg: true }, attrs || {}));
      this.bg = s('rect', { x: -5000, y: -5000, width: 10000, height: 10000, fill: 'transparent' });
      const vp = s('g', { class: 'vp' });
      this.vp = vp;
      svg.append(this.bg, vp);
      const N = this.nodes;
      // Timeline axis
      if (pref('map.layout') === 'timeline' && this.years) {
        const ax = s('g', { class: 'axis' });
        const { y0, y1, xOfYear } = this.years;
        const span = y1 - y0;
        const step = span > 40 ? 10 : span > 16 ? 5 : span > 8 ? 2 : 1;
        for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) {
          const x = xOfYear(y);
          ax.append(s('line', { x1: x, x2: x, y1: 8, y2: this.box.H - 8 }));
          ax.append(s('text', { x: x + 3, y: this.box.H - 4, text: String(y) }));
        }
        vp.append(ax);
      }
      if (this.unlinkedWidth && pref('map.layout') !== 'timeline') {
        vp.append(s('text', { class: 'axis-note', x: 24, y: 12, text: 'Not linked' }));
        vp.append(s('line', { class: 'divider', x1: this.unlinkedWidth + 14, x2: this.unlinkedWidth + 14, y1: 4, y2: this.box.H - 10 }));
      }
      this.edgeEls = [];
      for (const e of this.shared) {
        const a = N[e.s];
        const b = N[e.t];
        const l = s('line', { class: 'shared', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
        l.append(s('title', { text: 'Both study ' + e.base }));
        vp.append(l);
        this.edgeEls.push({ e, el: l, shared: true });
      }
      for (const e of this.edges) {
        const path = s('path', { class: 'edge' });
        const head = s('path', { class: 'arrow' });
        const t = s('title', { text: N[e.s].label + ' cites ' + N[e.t].label });
        path.append(t);
        vp.append(path, head);
        this.edgeEls.push({ e, el: path, head });
      }
      this.nodeEls = new Map();
      N.forEach((n, i) => {
        const g = s('g', { class: 'node', transform: 'translate(' + n.x.toFixed(1) + ',' + n.y.toFixed(1) + ')', tabindex: '0', role: 'button', 'aria-label': n.label });
        // A soft spot: halo, body and bright centre.
        g.append(s('circle', { r: (n.r * 1.55).toFixed(1), fill: n.color, opacity: '0.13' }));
        g.append(s('circle', { r: (n.r * 1.22).toFixed(1), fill: n.color, opacity: '0.22' }));
        g.append(s('circle', { class: 'core', r: n.r.toFixed(1), fill: n.color, 'fill-opacity': '0.92' }));
        g.append(s('circle', { r: Math.max(1.2, n.r * 0.34).toFixed(1), fill: '#fff', opacity: '0.5' }));
        g.append(s('text', { class: 'lbl', y: (n.r + 12).toFixed(1), 'text-anchor': 'middle', text: n.label }));
        g.dataset.i = String(i);
        vp.append(g);
        this.nodeEls.set(n.id, g);
      });
      this.paintEdges();
      this.applyView();
    }
    paintEdges() {
      const N = this.nodes;
      for (const x of this.edgeEls || []) {
        const a = N[x.e.s];
        const b = N[x.e.t];
        if (x.shared) { x.el.setAttribute('x1', a.x); x.el.setAttribute('y1', a.y); x.el.setAttribute('x2', b.x); x.el.setAttribute('y2', b.y); continue; }
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const ux = dx / d;
        const uy = dy / d;
        const bend = x.e.mutual ? 14 : 0; // separate the two directions of a mutual citation
        const mx = (a.x + b.x) / 2 - uy * bend;
        const my = (a.y + b.y) / 2 + ux * bend;
        const sx = a.x + ux * a.r;
        const sy = a.y + uy * a.r;
        // End at the target's rim, along the curve's final direction.
        let ex = b.x - mx;
        let ey = b.y - my;
        const el = Math.sqrt(ex * ex + ey * ey) || 1;
        ex /= el; ey /= el;
        const tx = b.x - ex * (b.r + 1.5);
        const ty = b.y - ey * (b.r + 1.5);
        const L = 7;
        const W = 3.4;
        const bx = tx - ex * L;
        const by = ty - ey * L;
        x.el.setAttribute('d', 'M' + sx.toFixed(1) + ',' + sy.toFixed(1) + ' Q' + mx.toFixed(1) + ',' + my.toFixed(1) + ' ' + bx.toFixed(1) + ',' + by.toFixed(1));
        x.head.setAttribute('d', 'M' + tx.toFixed(1) + ',' + ty.toFixed(1) + ' L' + (bx - ey * W).toFixed(1) + ',' + (by + ex * W).toFixed(1) + ' L' + (bx + ey * W).toFixed(1) + ',' + (by - ex * W).toFixed(1) + 'Z');
      }
    }
    applyView() {
      if (this.vp) this.vp.setAttribute('transform', 'translate(' + this.view.x.toFixed(1) + ',' + this.view.y.toFixed(1) + ') scale(' + this.view.k.toFixed(4) + ')');
    }
    fit() {
      const W = this.stage.clientWidth || 900;
      const H = this.stage.clientHeight || 260;
      if (!this.nodes.length) { this.view = { x: 0, y: 0, k: 1 }; this.applyView(); return; }
      let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
      for (const n of this.nodes) {
        x0 = Math.min(x0, n.x - n.r - 40); x1 = Math.max(x1, n.x + n.r + 40);
        y0 = Math.min(y0, n.y - n.r - 6); y1 = Math.max(y1, n.y + n.r + 18);
      }
      if (pref('map.layout') === 'timeline' && this.box) { y1 = Math.max(y1, this.box.H); y0 = Math.min(y0, 0); }
      if (this.unlinkedWidth && pref('map.layout') !== 'timeline') { y0 = Math.min(y0, 0); x0 = Math.min(x0, 0); }
      const k = Math.max(0.2, Math.min(2.2, Math.min(W / (x1 - x0), (H - 26) / (y1 - y0))));
      this.view = { k, x: (W - (x1 - x0) * k) / 2 - x0 * k, y: Math.max(0, (H - 26 - (y1 - y0) * k) / 2) - y0 * k };
      this.fitted = true;
      this.applyView();
    }
    toLocal(e) {
      const r = this.svg.getBoundingClientRect();
      return { x: (e.clientX - r.left - this.view.x) / this.view.k, y: (e.clientY - r.top - this.view.y) / this.view.k };
    }
    bindStage() {
      const svg = this.svg;
      let drag = null;
      const nodeOf = t => { const g = t && t.closest ? t.closest('.node') : null; return g ? this.nodes[+g.dataset.i] : null; };
      svg.addEventListener('wheel', e => {
        e.preventDefault();
        const r = svg.getBoundingClientRect();
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        const k = Math.max(0.15, Math.min(6, this.view.k * Math.exp(-e.deltaY * 0.0018)));
        this.view.x = px - ((px - this.view.x) * k) / this.view.k;
        this.view.y = py - ((py - this.view.y) * k) / this.view.k;
        this.view.k = k;
        this.applyView();
      }, { passive: false });
      svg.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        const n = nodeOf(e.target);
        drag = { n, x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y, moved: false };
        this.dragging = true;
        svg.setPointerCapture(e.pointerId);
        if (!n) svg.classList.add('panning');
      });
      svg.addEventListener('pointermove', e => {
        if (!drag) { const n = nodeOf(e.target); this.hover(n, e); return; }
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        if (!drag.moved) return;
        if (drag.n) {
          const p = this.toLocal(e);
          drag.n.x = p.x; drag.n.y = p.y;
          this.pos.set(drag.n.id, { x: p.x, y: p.y });
          this.pinned.add(drag.n.id);
          this.nodeEls.get(drag.n.id).setAttribute('transform', 'translate(' + p.x.toFixed(1) + ',' + p.y.toFixed(1) + ')');
          this.paintEdges();
        } else {
          this.view.x = drag.vx + dx;
          this.view.y = drag.vy + dy;
          this.applyView();
        }
      });
      const end = () => {
        if (!drag) return;
        const d = drag;
        drag = null;
        this.dragging = false;
        svg.classList.remove('panning');
        if (!d.moved && d.n) this.select(d.n);
      };
      svg.addEventListener('pointerup', end);
      svg.addEventListener('pointercancel', end);
      svg.addEventListener('pointerleave', () => { if (!drag) this.hover(null); });
      svg.addEventListener('dblclick', e => {
        const n = nodeOf(e.target);
        if (n) openAtBookmark(n.item).catch(report);
        else { this.fitted = false; this.fit(); }
      });
      svg.addEventListener('keydown', e => {
        const n = nodeOf(e.target);
        if (n && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); this.select(n); }
      });
      svg.addEventListener('focusin', e => { const n = nodeOf(e.target); if (n) this.hover(n, null); });
    }
    select(n) {
      try { Promise.resolve(this.win.ZoteroPane.selectItem(n.id)).catch(report); } catch (e) { report(e); }
    }
    hover(n, e) {
      const svg = this.svg;
      if (!n) {
        svg.classList.remove('focus');
        for (const el of svg.querySelectorAll('.hl')) el.classList.remove('hl');
        this.tip.style.display = 'none';
        this.hovered = null;
        return;
      }
      if (this.hovered !== n) {
        this.hovered = n;
        for (const el of svg.querySelectorAll('.hl')) el.classList.remove('hl');
        svg.classList.add('focus');
        const i = this.nodes.indexOf(n);
        const keep = new Set([i]);
        let cites = 0;
        let citedBy = 0;
        for (const x of this.edgeEls) {
          if (x.e.s === i || x.e.t === i) {
            x.el.classList.add('hl');
            if (x.head) x.head.classList.add('hl');
            keep.add(x.e.s); keep.add(x.e.t);
            if (!x.shared) { if (x.e.s === i) cites++; else citedBy++; }
          }
        }
        for (const j of keep) this.nodeEls.get(this.nodes[j].id).classList.add('hl');
        this.tipPaint(n, cites, citedBy);
      }
      if (e) {
        const r = this.stage.getBoundingClientRect();
        const tw = this.tip.offsetWidth || 300;
        const th = this.tip.offsetHeight || 140;
        let x = e.clientX - r.left + 14;
        let y = e.clientY - r.top + 14;
        if (x + tw > r.width) x = Math.max(4, e.clientX - r.left - tw - 14);
        if (y + th > r.height) y = Math.max(4, e.clientY - r.top - th - 10);
        this.tip.style.left = x + 'px';
        this.tip.style.top = y + 'px';
      }
    }
    tipPaint(n, cites, citedBy) {
      const doc = this.doc;
      const m = n.m;
      const t = this.tip;
      t.replaceChildren();
      t.append(h(doc, 'div', { class: 't', text: C.plainTitle(field(n.item, 'title')) }));
      t.append(h(doc, 'div', { class: 's', text: firstAuthorLast(n.item) + ' et al., ' + (venueName(n.item) || 'no journal') + (n.year ? ', ' + n.year : '') }));
      const dl = h(doc, 'dl', { class: 'grid' });
      const row = (k, v) => { if (v !== '' && v != null) dl.append(h(doc, 'dt', { text: k }), h(doc, 'dd', { text: String(v) })); };
      row('Citations', m.cites != null ? m.cites + ' (' + m.citesSrc + ')' : '');
      row('Cites/yr', m.cpy != null ? m.cpy.toFixed(1) : '');
      row('IF*', m.venueIF != null ? m.venueIF.toFixed(1) : '');
      row('AI rating', m.ai != null ? m.ai + '/10' : '');
      row('Score', m.score != null ? m.score : '');
      row('PI', valueOf(n.rec, 'pi'));
      row('Materials', n.materials.join(', '));
      row('Techniques', n.techniques.join(', '));
      row('In this view', 'cites ' + cites + ', cited by ' + citedBy);
      const r = n.rec.reading;
      if (r && r.total) row('Reading', (r.bookmark ? 'bookmark p. ' + r.bookmark + ', ' : '') + 'last p. ' + (r.page || '?') + ' of ' + r.total);
      t.append(dl);
      t.style.display = 'block';
    }
    selection(force) {
      let sel = [];
      try { sel = this.win.ZoteroPane.getSelectedItems().map(regularOf).filter(Boolean); } catch (e) { /* ignore */ }
      const sig = sel.map(i => i.id).join(',') + '|' + Store.rev + '|' + (sel.length === 1 ? JSON.stringify((Store.peek(sel[0]) || {}).reading || null) : '');
      if (!force && sig === this.selSig) return;
      this.selSig = sig;
      const ids = new Set(sel.map(i => i.id));
      if (this.nodeEls) for (const [id, g] of this.nodeEls) g.classList.toggle('sel', ids.has(id));
      this.detailPaint(sel);
    }
    detailPaint(sel) {
      const doc = this.doc;
      const D = this.detail;
      D.replaceChildren();
      if (sel.length !== 1) {
        D.append(h(doc, 'h3', { text: sel.length > 1 ? sel.length + ' papers selected' : 'Papers in this view' }));
        D.append(h(doc, 'div', { class: 'sub', text: 'Select one paper to see its details and edit PI, materials and techniques.' }));
        const ranked = this.nodes.filter(n => n.m.score != null).sort((a, b) => b.m.score - a.m.score).slice(0, 8);
        if (ranked.length) {
          D.append(h(doc, 'div', { class: 'k', text: 'Highest score' }));
          const list = h(doc, 'div', { class: 'list' });
          for (const n of ranked) {
            const b = h(doc, 'button', { title: C.plainTitle(field(n.item, 'title')) }, h(doc, 'b', { text: String(n.m.score) }), n.label);
            b.addEventListener('click', () => this.select(n));
            list.append(b);
          }
          D.append(list);
        }
        return;
      }
      const item = sel[0];
      const rec = Store.peek(item) || {};
      const m = metrics(item);
      D.append(h(doc, 'h3', { text: C.plainTitle(field(item, 'title')), title: C.plainTitle(field(item, 'title')) }));
      D.append(h(doc, 'div', { class: 'sub', text: firstAuthorLast(item) + ' et al., ' + (venueName(item) || 'no journal') + (yearOf(item) ? ', ' + yearOf(item) : '') }));
      // Reading
      const r = rec.reading;
      const rs = h(doc, 'div', { class: 'sec' });
      if (r && r.total) {
        const read = (r.visited || '').split('').filter(c => c === '1').length;
        rs.append(h(doc, 'div', { class: 'k' }, h(doc, 'span', { text: 'Reading' }), h(doc, 'button', { text: r.bookmark ? 'Open at bookmark' : 'Open', onclick: () => openAtBookmark(item).catch(report) })));
        const sc = readingScale(doc, r, 274, 16, 60, 'var(--accent)');
        sc.style.color = 'var(--fg)';
        rs.append(sc);
        rs.append(h(doc, 'div', { class: 'note', text: (r.bookmark ? 'Bookmark p. ' + r.bookmark + '. ' : '') + 'Last viewed p. ' + (r.page || '?') + ' of ' + r.total + '. Read ' + read + ' pages (' + Math.round((100 * read) / r.total) + '%).' }));
      } else {
        rs.append(h(doc, 'div', { class: 'k' }, h(doc, 'span', { text: 'Reading' }), h(doc, 'button', { text: 'Open', onclick: () => openAtBookmark(item).catch(report) })));
        rs.append(h(doc, 'div', { class: 'note', text: 'Not opened yet. Use the bookmark button in the PDF toolbar to mark your place.' }));
      }
      D.append(rs);
      // Metrics
      const mt = h(doc, 'div', { class: 'metrics' });
      const cell = (v, k, title) => mt.append(h(doc, 'div', { title: title || '' }, h(doc, 'b', { text: v == null || v === '' ? '–' : String(v) }), h(doc, 'span', { text: k })));
      cell(m.gs, 'Google Scholar', rec.gs && rec.gs.miss ? 'Not found on Google Scholar' : (rec.gs && rec.gs.at ? 'Checked ' + new Date(rec.gs.at).toLocaleDateString() : 'Not checked yet'));
      cell(m.oa, 'OpenAlex');
      cell(m.cpy != null ? (m.cpy >= 10 ? Math.round(m.cpy) : m.cpy.toFixed(1)) : null, 'Cites/yr');
      cell(m.venueIF != null ? m.venueIF.toFixed(1) : null, m.ifUser != null ? 'IF (yours)' : 'IF*', m.ifUser != null ? 'Impact factor you entered' : 'OpenAlex 2-year mean citedness');
      cell(m.ai != null ? m.ai + '/10' : null, m.aiUser != null ? 'AI (yours)' : 'AI rating');
      cell(m.score, 'Score', scoreTooltip(m));
      D.append(h(doc, 'div', { class: 'sec' }, mt));
      // Editable fields
      const fieldRow = (f, label, content) => {
        const sec = h(doc, 'div', { class: 'sec' });
        const edit = h(doc, 'button', { text: 'Edit', 'aria-label': 'Edit ' + label });
        edit.addEventListener('click', () => Editor.open(item, f, sec));
        sec.append(h(doc, 'div', { class: 'k' }, h(doc, 'span', { text: label, title: sourceLabel(rec, f) }), edit), content);
        D.append(sec);
      };
      const pi = valueOf(rec, 'pi');
      fieldRow('pi', 'PI', h(doc, 'div', { class: 'chips' }, pi ? h(doc, 'span', { text: pi }) : h(doc, 'span', { class: 'empty-v', text: 'Not set' })));
      for (const [f, label] of [['materials', 'Materials'], ['techniques', 'Techniques']]) {
        const t = terms(item, rec, f);
        const chips = h(doc, 'div', { class: 'chips' + (t.detected ? ' auto' : ''), title: t.detected ? DETECTED_NOTE : '' },
          t.list.length ? t.list.map(x => h(doc, 'span', { text: x })) : h(doc, 'span', { class: 'empty-v', text: 'Not set' }));
        fieldRow(f, label + (t.detected ? ' (detected)' : ''), chips);
      }
      if (rec.ai) {
        const a = rec.ai;
        D.append(h(doc, 'div', { class: 'sec' },
          h(doc, 'div', { class: 'k', text: 'AI notes' }),
          a.oneLine ? h(doc, 'div', { text: a.oneLine }) : null,
          a.reason ? h(doc, 'div', { class: 'note', text: a.reason }) : null,
          h(doc, 'div', { class: 'note', style: 'margin-top:4px;font-size:11px', text: 'Novelty ' + (a.novelty || '?') + ', rigor ' + (a.rigor || '?') + '. ' + (a.model || '') + ', from the ' + (a.basis || 'abstract') + ', ' + new Date(a.at).toLocaleDateString() + '.' })));
      }
      if (rec.aiError) D.append(h(doc, 'div', { class: 'sec err', text: rec.aiError }));
      D.append(h(doc, 'div', { class: 'actions' },
        h(doc, 'button', { class: 'btn', text: Jobs.gs.has(item.id) || Jobs.oa.has(item.id) ? 'Updating…' : 'Update citations', disabled: Jobs.gs.has(item.id), onclick: () => Jobs.citations([item]) }),
        h(doc, 'button', { class: 'btn', text: Jobs.ai.has(item.id) ? 'Analyzing…' : (rec.ai ? 'Analyze again' : 'Analyze with AI'), disabled: Jobs.ai.has(item.id), onclick: () => this.runAI() })));
    }

    // ---- settings
    openSettings(message) {
      const doc = this.doc;
      const S = this.sheet;
      S.replaceChildren();
      S.classList.add('open');
      S.append(h(doc, 'h2', { text: 'Paper map settings' }));
      if (message) S.append(h(doc, 'p', { class: 'err', text: message }));
      const form = h(doc, 'div', { class: 'form' });
      const provider = h(doc, 'select', { id: 'p' });
      for (const [v, label] of PROVIDERS) { const o = h(doc, 'option', { value: v, text: label }); if (pref('ai.provider') === v) o.selected = true; provider.append(o); }
      const model = h(doc, 'input', { type: 'text', value: pref('ai.model') || '' });
      const key = h(doc, 'input', { type: 'password', autocomplete: 'off' });
      const base = h(doc, 'input', { type: 'text', value: pref('ai.baseURL') || '', placeholder: 'http://localhost:11434/v1' });
      const paintProvider = () => {
        const p = provider.value;
        model.placeholder = DEFAULT_MODEL[p];
        key.value = '';
        key.placeholder = Secrets.has(p) ? 'Saved. Type a new key to replace it.' : (p === 'custom' ? 'Optional' : 'Paste your API key');
        base.disabled = p !== 'custom';
      };
      provider.addEventListener('change', paintProvider);
      paintProvider();
      const focus = h(doc, 'textarea');
      focus.value = pref('focus');
      const tech = h(doc, 'textarea');
      tech.value = pref('vocab.techniques');
      const mats = h(doc, 'textarea');
      mats.value = pref('vocab.materials');
      const check = (k, label) => { const i = h(doc, 'input', { type: 'checkbox' }); i.checked = !!pref(k); return [k, i, h(doc, 'label', null, i, label)]; };
      const checks = [
        check('gs.auto', 'Look up Google Scholar citations when a paper is added'),
        check('ai.auto', 'Analyze new papers with AI (up to 5 at a time)'),
        check('oa.auto', 'Load OpenAlex reference lists for papers shown in the map'),
      ];
      const gsDelay = h(doc, 'input', { type: 'number', min: '3', step: '1', value: String(pref('gs.delay')) });
      const mail = h(doc, 'input', { type: 'text', value: pref('oa.mailto') || '', placeholder: 'you@university.edu' });
      const lab = (t, f) => h(doc, 'label', { text: t, for: f || null });
      form.append(
        lab('AI provider'), provider,
        lab('Model'), model,
        h(doc, 'div', { class: 'hint', text: 'Leave empty to use ' + DEFAULT_MODEL.anthropic + ' for Claude.' }),
        lab('API key'), key,
        h(doc, 'div', { class: 'hint', text: 'Stored in Zotero\u2019s password manager, not in the data file.' }),
        lab('Server address'), base,
        lab('Research focus'), focus,
        h(doc, 'div', { class: 'hint', text: 'The AI rates importance for the field and for this focus.' }),
        lab('Technique names'), tech,
        lab('Material names'), mats,
        h(doc, 'div', { class: 'hint', text: 'Comma-separated. The AI reuses these spellings, and names you type in the editor are added here.' }),
        lab('Automatic lookups'), h(doc, 'div', { class: 'checks' }, checks.map(c => c[2])),
        lab('Google Scholar pause'), gsDelay,
        h(doc, 'div', { class: 'hint', text: 'Seconds between Google Scholar requests. Longer pauses mean fewer CAPTCHAs.' }),
        lab('OpenAlex contact email'), mail,
        h(doc, 'div', { class: 'hint', text: 'Optional. OpenAlex gives faster service to requests that include an email.' }),
        lab('Data file'), h(doc, 'div', { class: 'note', text: Store.path })
      );
      S.append(form);
      const result = h(doc, 'div', { class: 'note', role: 'status', style: 'margin-top:10px' });
      const save = async () => {
        setPref('ai.provider', provider.value);
        setPref('ai.model', model.value.trim());
        setPref('ai.baseURL', base.value.trim());
        setPref('focus', focus.value.trim());
        setPref('vocab.techniques', C.parseList(tech.value).join(', '));
        setPref('vocab.materials', C.parseList(mats.value).join(', '));
        for (const [k, i] of checks) setPref(k, i.checked);
        setPref('gs.delay', Math.max(3, Math.round(+gsDelay.value || 8)));
        setPref('oa.mailto', mail.value.trim());
        if (key.value.trim()) {
          const where = await Secrets.set(provider.value, key.value.trim());
          key.value = '';
          paintProvider();
          return 'Settings saved. Key stored in the ' + where + '.';
        }
        return 'Settings saved.';
      };
      S.append(h(doc, 'div', { class: 'actions' },
        h(doc, 'button', { class: 'btn primary', text: 'Save settings', onclick: async () => { try { result.textContent = await save(); Store.changed('data'); } catch (e) { result.textContent = String(e.message || e); } } }),
        h(doc, 'button', {
          class: 'btn', text: 'Test AI connection',
          onclick: async () => {
            try {
              result.textContent = (await save()) + ' Testing…';
              const out = await LLM.complete('Reply with JSON only.', 'Return {"ok": true}.', 30);
              result.textContent = /ok/i.test(out) ? 'Connected to ' + LLM.model() + '.' : 'Unexpected reply: ' + out.slice(0, 120);
            } catch (e) { result.textContent = String(e.message || e); }
          },
        }),
        h(doc, 'button', { class: 'btn', text: 'Show data file', onclick: () => { try { Zotero.File.reveal(Store.path); } catch (e) { result.textContent = Store.path; } } }),
        h(doc, 'button', { class: 'btn', text: 'Close', onclick: () => { S.classList.remove('open'); } })
      ), result);
    }
  }

  // -------------------------------------------------------------------- UI
  function mainWindows() {
    try { return Zotero.getMainWindows().filter(w => w && w.ZoteroPane); } catch (e) { return []; }
  }
  const UI = {
    status() { for (const st of windows.values()) if (st.panel) st.panel.status(); },
    dataChanged() {
      for (const st of windows.values()) {
        if (!st.panel) continue;
        clearTimeout(st.refreshT);
        st.refreshT = setTimeout(() => { try { st.panel.refresh(); st.panel.selection(); } catch (e) { report(e); } }, 300);
      }
    },
    toggle(win, open) {
      const st = windows.get(win);
      if (!st) return;
      const want = open === undefined ? !st.panel : open;
      setPref('panel.open', want);
      if (want && !st.panel) { try { st.panel = new Panel(win); } catch (e) { report(e); } }
      if (!want && st.panel) { st.panel.destroy(); st.panel = null; }
      if (st.button) st.button.setAttribute('aria-pressed', String(!!st.panel));
      if (st.menu) st.menu.setAttribute('checked', String(!!st.panel));
    },
    settings(win) {
      this.toggle(win, true);
      const st = windows.get(win);
      if (st && st.panel) st.panel.openSettings();
    },
  };

  function addWindow(win) {
    if (!alive || windows.has(win) || !win.ZoteroPane) return;
    const doc = win.document;
    const st = { panel: null, els: [] };
    windows.set(win, st);
    // Items toolbar button
    try {
      const anchor = doc.getElementById('zotero-tb-note-add');
      const bar = doc.getElementById('zotero-items-toolbar');
      if (anchor || bar) {
        const b = h(doc, 'button', {
          id: 'shoa-map-button', title: 'Show or hide the paper map', 'aria-pressed': 'false',
          style: 'font:inherit;font-size:12px;margin:0 6px;padding:2px 9px;border-radius:5px;border:1px solid color-mix(in srgb,currentColor 22%,transparent);background:transparent;color:inherit;cursor:pointer;align-self:center',
          text: 'Map',
        });
        b.addEventListener('click', () => UI.toggle(win));
        if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(b, anchor.nextSibling);
        else bar.append(b);
        st.button = b;
        st.els.push(b);
      }
    } catch (e) { report(e); }
    // Menus
    try {
      const xul = tag => (doc.createXULElement ? doc.createXULElement(tag) : doc.createElement(tag));
      const tools = doc.getElementById('menu_ToolsPopup');
      if (tools) {
        const sep = xul('menuseparator');
        const mi = xul('menuitem');
        mi.setAttribute('label', 'Paper map (SHO)');
        mi.setAttribute('type', 'checkbox');
        mi.addEventListener('command', () => UI.toggle(win));
        const ms = xul('menuitem');
        ms.setAttribute('label', 'SHO annotation settings…');
        ms.addEventListener('command', () => UI.settings(win));
        tools.append(sep, mi, ms);
        st.menu = mi;
        st.els.push(sep, mi, ms);
      }
      const ctx = doc.getElementById('zotero-itemmenu');
      if (ctx) {
        const sep = xul('menuseparator');
        const sel = () => C.uniq(win.ZoteroPane.getSelectedItems().map(regularOf).filter(Boolean).map(i => i.id)).map(id => Zotero.Items.get(id));
        const m1 = xul('menuitem');
        m1.setAttribute('label', 'Update citation counts (SHO)');
        m1.addEventListener('command', () => Jobs.citations(sel()));
        const m2 = xul('menuitem');
        m2.setAttribute('label', 'Analyze with AI (SHO)');
        m2.addEventListener('command', () => {
          const items = sel();
          if (!Secrets.has() && pref('ai.provider') !== 'custom') { UI.settings(win); return; }
          if (items.length > 5 && !Services.prompt.confirm(win, 'Analyze with AI', 'Analyze ' + items.length + ' papers? Each paper is one request to your AI account.')) return;
          Jobs.analyze(items);
        });
        const m3 = xul('menuitem');
        m3.setAttribute('label', 'Open at bookmark (SHO)');
        m3.addEventListener('command', () => { const it = sel()[0]; if (it) openAtBookmark(it).catch(report); });
        ctx.append(sep, m1, m2, m3);
        st.els.push(sep, m1, m2, m3);
      }
    } catch (e) { report(e); }
    if (pref('panel.open')) UI.toggle(win, true);
  }
  function removeWindow(win) {
    const st = windows.get(win);
    if (!st) return;
    if (st.panel) { try { st.panel.destroy(); } catch (e) { /* ignore */ } }
    for (const el of st.els) { try { el.remove(); } catch (e) { /* ignore */ } }
    clearTimeout(st.refreshT);
    windows.delete(win);
    if (Editor.host && Editor.host.ownerDocument === win.document) Editor.close();
  }

  // ---------------------------------------------------------- new papers
  function isSyncing() {
    try { return !!(Zotero.Sync && Zotero.Sync.Runner && Zotero.Sync.Runner.syncInProgress); } catch (e) { return false; }
  }
  function onAdded(ids) {
    const syncing = isSyncing();
    setTimeout(() => {
      if (!alive) return;
      const items = ids.map(id => Zotero.Items.get(id)).filter(i => i && !i.deleted && !i.isFeedItem && i.isRegularItem && i.isRegularItem());
      if (!items.length) return;
      for (const it of items) Store.get(it).added = Date.now();
      if (syncing) return; // synced from another computer: the map loads data lazily
      Jobs.citations(items, { gs: !!pref('gs.auto') && items.length <= 25 });
      if (pref('ai.auto') && items.length <= 5 && (Secrets.has() || pref('ai.provider') === 'custom')) {
        Jobs.analyze(items, { waitForText: true });
      }
    }, 5000);
  }

  function tick() {
    if (!alive) return;
    try { Reading.tick(); } catch (e) { report(e); }
    for (const [win, st] of windows) {
      if (win.closed) { windows.delete(win); continue; }
      if (!st.panel) continue;
      try { st.panel.refresh(); st.panel.selection(); } catch (e) { report(e); }
    }
  }

  async function startup(opts) {
    pluginID = opts.id;
    alive = true;
    await Store.load();
    await registerColumns();
    observerID = Zotero.Notifier.registerObserver({
      notify(event, type, ids) { if (type === 'item' && event === 'add') onAdded(ids); },
    }, ['item'], 'paper-annotation-sho');
    try { await Zotero.uiReadyPromise; } catch (e) { /* ignore */ }
    for (const win of mainWindows()) addWindow(win);
    ticker = setInterval(tick, 900);
    log('started ' + opts.version);
  }
  async function shutdown() {
    alive = false;
    clearInterval(ticker);
    if (observerID) { try { Zotero.Notifier.unregisterObserver(observerID); } catch (e) { /* ignore */ } }
    Editor.close();
    for (const win of Array.from(windows.keys())) removeWindow(win);
    Reading.cleanup();
    await unregisterColumns();
    for (const q of [Jobs.oa, Jobs.gs, Jobs.ai]) q.drain();
    await Store.flush();
  }

  return {
    startup, shutdown, addWindow, removeWindow,
    // exposed for tests and debugging
    _internal: { Store, Jobs, Scholar, Secrets, LLM, Reading, Editor, Panel, COLUMNS, metrics, cellData, renderCell, fetchOpenAlex, fetchScholar, analyzeAI, windows, UI, shortInst, onAdded, tick },
  };
})();
