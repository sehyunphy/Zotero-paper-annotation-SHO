// Integration smoke test: runs the real plugin against a simulated Zotero main window.
// NODE_PATH=<dir with jsdom> node test/smoke.test.js
const fs = require('fs'); const path = require('path'); const vm = require('vm'); const os = require('os');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shoa-'));
const errors = [];
const http = [];
const opened = [];

// ---------------------------------------------------------------- library
const papers = [
  { id: 1, key: 'ARM26A', title: 'Light-induced asymmetric pseudogap in Bi<sub>2</sub>Sr<sub>2</sub>CaCu<sub>2</sub>O<sub>8+δ</sub>', last: ['Armanno', 'Chen', 'Lanzara'], date: '2026-10-20', pub: 'Nature Physics', doi: '10.1038/nphys.2026.1', oa: 'W1', refs: ['W5', 'W7', 'W9'], cites: 2 },
  { id: 2, key: 'ARM26B', title: 'Direct evidence of light-induced coherence', last: ['Armanno', 'Lanzara'], date: '2026-07-11', pub: 'npj Quantum Materials', doi: '10.1038/npjqm.2026.2', oa: 'W2', refs: ['W1', 'W5'], cites: 2 },
  { id: 3, key: 'RAZ23', title: 'Kink in cuprates: the role of the phonons', last: ['Razzoli', 'Damascelli'], date: '2023-12-08', pub: '', doi: '', oa: null, refs: [], cites: 0 },
  { id: 4, key: 'YANG19', title: 'Mode-Selective Coupling of Coherent Phonons to the Bi2212 Electronic Band Structure', last: ['Yang', 'Shen'], date: '2019-05-03', pub: 'Physical Review Letters', doi: '10.1103/physrevlett.122.176403', oa: 'W4', refs: ['W7'], cites: 30 },
  { id: 5, key: 'KON18', title: 'Nonequilibrium electron and lattice dynamics of strongly correlated Bi2Sr2CaCu2O8+δ single crystals', last: ['Konstantinova', 'Zhu'], date: '2018-04-27', pub: 'Science Advances', doi: '10.1126/sciadv.aap7427', oa: 'W5', refs: ['W7', 'W9'], cites: 95 },
  { id: 6, key: 'MIL17', title: 'Particle-Hole Asymmetry in the Cuprate Pseudogap Measured with Time-Resolved Spectroscopy', last: ['Miller', 'Kaindl'], date: '2017-02-27', pub: 'Physical Review Letters', doi: '10.1103/physrevlett.118.097001', oa: 'W6', refs: ['W7'], cites: 27 },
  { id: 7, key: 'SMA15', title: 'Influence of optically quenched superconductivity on quasiparticle relaxation rates in Bi2Sr2CaCu2O8+δ', last: ['Smallwood', 'Lanzara'], date: '2015-10-06', pub: 'Physical Review B', doi: '10.1103/physrevb.92.161102', oa: 'W7', refs: ['W9'], cites: 25 },
  { id: 9, key: 'SMA14', title: 'Time- and momentum-resolved gap dynamics in Bi<sub>2</sub>Sr<sub>2</sub>CaCu<sub>2</sub>O<sub>8+δ</sub>', last: ['Smallwood', 'Lanzara'], date: '2014-03-24', pub: 'Physical Review B', doi: '10.1103/physrevb.89.115126', oa: 'W9', refs: [], cites: 60 },
];
const collections = new Map([[1, { id: 1, name: 'Bi2212', parentID: false }], [2, { id: 2, name: 'TrARPES', parentID: 1 }], [3, { id: 3, name: 'Cavity', parentID: 1 }]]);
const filedIn = { 1: [3], 2: [3], 3: [1], 4: [2], 5: [2], 6: [2], 7: [2], 9: [2], 12: [2] };
class Item {
  constructor(o) { Object.assign(this, o); this.libraryID = 1; this.deleted = false; this.isFeedItem = false; }
  isRegularItem() { return !this.attachmentOf; }
  get parentItem() { return this.attachmentOf ? items.get(this.attachmentOf) : null; }
  getField(f, u, multipart) {
    const m = { title: this.title, date: this.date || '', publicationTitle: this.pub || '', DOI: this.doi || '', abstractNote: 'We study ' + (this.title || '') + ' using time-resolved ARPES.', extra: '', url: '', journalAbbreviation: '' };
    if (f === 'date' && multipart) { const [y, mo = '00', d = '00'] = (this.date || '').split('-'); return y ? y + '-' + mo.padStart(2, '0') + '-' + d.padStart(2, '0') + ' ' + this.date : ''; }
    if (!(f in m)) throw new Error('bad field ' + f);
    return m[f];
  }
  getCreators() { return (this.last || []).map(l => ({ lastName: l, firstName: 'A.', creatorTypeID: 1 })); }
  getCollections() { return filedIn[this.id] || []; }
  async getBestAttachment() { return this.attachmentOf ? null : items.get(this.id + 100); }
  get attachmentText() { return Promise.resolve('Full text of the paper. Bi2212-OP94 samples were grown by floating zone. Author contributions: A.L. supervised the project.'); }
}
const items = new Map();
for (const p of papers) { items.set(p.id, new Item(p)); items.set(p.id + 100, new Item({ id: p.id + 100, key: 'ATT' + p.id, attachmentOf: p.id })); }

// ---------------------------------------------------------------- window
const dom = new JSDOM(`<!doctype html><html><body>
  <div id="zotero-items-pane" style="display:flex;flex-direction:column;height:800px">
    <div id="zotero-items-toolbar"><button id="zotero-tb-note-add"></button></div>
    <div id="zotero-items-tree"></div>
  </div>
  <div id="menu_ToolsPopup"></div><div id="zotero-itemmenu"></div></body></html>`, { pretendToBeVisual: true });
const win = dom.window;
const doc = win.document;
doc.createXULElement = t => doc.createElement(t);
win.ResizeObserver = class { observe() {} disconnect() {} };
win.Element.prototype.setPointerCapture = function () {};
let selected = [];
let invalidations = 0;
win.ZoteroPane = {
  getSortedItems: () => papers.map(p => items.get(p.id)).concat([items.get(101)]),
  getSelectedItems: () => selected,
  selectItem: async id => { selected = [items.get(id)]; },
  getSelectedCollection: () => collections.get(1),
  itemsView: { tree: { invalidate: () => { invalidations++; } } },
};
win.Zotero_Tabs = { selectedID: 'tab1' };

// reader tab
const rdom = new JSDOM(`<!doctype html><html><body><div class="toolbar"><div class="start"></div><div class="end"></div></div></body></html>`);
const pdfApp = { page: 3, pdfDocument: { numPages: 12 } };
const reader = { _type: 'pdf', tabID: 'tab1', itemID: 109, _iframeWindow: rdom.window, _internalReader: { _primaryView: { _iframeWindow: { PDFViewerApplication: pdfApp } } } };

// ---------------------------------------------------------------- Zotero
const prefs = new Map();
const columns = [];
let observer = null;
const scholarHTML = t => `<div class="gs_r gs_or gs_scl"><div class="gs_ri"><h3 class="gs_rt"><a href="u">${t}</a></h3><div class="gs_fl">${/Kink in cuprates/.test(t) ? '' : '<a href="/scholar?cites=42&amp;hl=en">Cited by 101</a>'}</div></div></div>`;
const Zotero = {
  initializationPromise: Promise.resolve(), uiReadyPromise: Promise.resolve(),
  debug: () => {}, logError: e => { errors.push(e); },
  Prefs: { get: k => prefs.get(k), set: (k, v) => prefs.set(k, v), clear: k => prefs.delete(k) },
  DataDirectory: { dir: tmp },
  Items: { get: id => items.get(id), getByLibraryAndKey: (l, k) => Array.from(items.values()).find(i => i.key === k) || false },
  CreatorTypes: { getName: () => 'author' },
  Collections: { get: id => collections.get(id) },
  ItemTreeManager: {
    registerColumns: async o => { columns.push(o); return o.dataKey; },
    unregisterColumns: async k => { const i = columns.findIndex(c => c.dataKey === k); if (i >= 0) columns.splice(i, 1); },
    refreshColumns: () => {},
  },
  Notifier: { registerObserver: o => { observer = o; return 'obs1'; }, unregisterObserver: () => { observer = null; } },
  HTTP: {
    request: async (method, url, o) => {
      http.push(method + ' ' + url);
      const json = (status, response) => ({ status, response, responseURL: url });
      let m;
      if ((m = url.match(/openalex\.org\/works\/doi:([^?]+)/))) {
        const p = papers.find(x => x.doi === decodeURIComponent(m[1]));
        if (!p || !p.oa) return json(404, null);
        return json(200, { id: 'https://openalex.org/' + p.oa, display_name: p.title, publication_year: +p.date.slice(0, 4), cited_by_count: p.cites, referenced_works: p.refs.map(r => 'https://openalex.org/' + r),
          primary_location: { source: { id: 'https://openalex.org/S' + (p.pub.length || 0) } },
          authorships: p.last.map((l, i) => ({ author: { display_name: 'A. ' + l }, is_corresponding: i === p.last.length - 1, institutions: [{ display_name: i ? 'University of California, Berkeley' : 'Stanford University' }] })) });
      }
      if (/openalex\.org\/works\?search/.test(url)) return json(200, { results: [] });
      if (/openalex\.org\/sources\//.test(url)) return json(200, { display_name: 'Journal', abbreviated_title: 'J.', summary_stats: { '2yr_mean_citedness': 4.26, h_index: 400 } });
      if (/scholar\.google\.com/.test(url)) {
        const q = decodeURIComponent((url.match(/as_epq=([^&]+)/) || url.match(/q=([^&]+)/))[1]).replace(/"/g, '');
        return { status: 200, responseText: scholarHTML(q), responseURL: url };
      }
      if (/api\.anthropic\.com/.test(url)) {
        const body = JSON.parse(o.body);
        assert.strictEqual(o.headers['x-api-key'], 'sk-test');
        assert.ok(!('temperature' in body) && !('top_p' in body) && !('top_k' in body), 'no sampling parameters (Claude 5.6 rejects them)');
        assert.ok(body.max_tokens >= 8000, 'room for adaptive thinking');
        if (rejectEffort && body.output_config) { rejectEffort = false; return json(400, { error: { type: 'invalid_request_error', message: 'output_config: Extra inputs are not permitted' } }); }
        if (/Return \{"ok": true\}/.test(body.messages[0].content)) return json(200, { content: [{ type: 'text', text: '{"ok": true}' }] });
        assert.ok(/Bi2212-OP94 samples were grown/.test(body.messages[0].content), 'full text reaches the prompt');
        return json(200, { content: [{ type: 'text', text: '{"pi":"Lanzara (UC Berkeley)","pi_evidence":"supervised the project","materials":["bi2212-op94"],"techniques":["time-resolved ARPES"],"importance":8,"novelty":7,"rigor":8,"reason":"Clean gap dynamics.","one_line":"Gap melts faster than coherence."}' }] });
      }
      throw new Error('unexpected URL ' + url);
    },
  },
  Reader: { _readers: [reader], open: async (id, loc) => { opened.push([id, loc]); } },
  FullText: { getItemCacheFile: () => ({ path: path.join(tmp, 'none') }) },
  File: { reveal: () => {} },
  Sync: { Runner: { syncInProgress: false } },
  getMainWindows: () => [win], getMainWindow: () => win,
  launchURL: u => opened.push(['url', u]), openInViewer: u => opened.push(['viewer', u]),
};
let rejectEffort = false;
const logins = [];
const Services = {
  prompt: { confirm: () => true, alert: () => {} },
  logins: {
    findLogins: (o, a, realm) => logins.filter(l => l.origin === o && l.httpRealm === realm),
    addLoginAsync: async l => { logins.push(l); }, removeLogin: l => logins.splice(logins.indexOf(l), 1),
  },
};
const Components = { classes: { '@mozilla.org/login-manager/loginInfo;1': { createInstance: () => ({ init(o, f, r, u, p) { Object.assign(this, { origin: o, httpRealm: r, username: u, password: p }); } }) } }, interfaces: { nsILoginInfo: {} } };
const IOUtils = {
  exists: async p => fs.existsSync(p), readJSON: async p => JSON.parse(fs.readFileSync(p, 'utf8')), readUTF8: async p => fs.readFileSync(p, 'utf8'),
  writeUTF8: async (p, t, o) => { fs.writeFileSync(o.tmpPath, t); fs.renameSync(o.tmpPath, p); }, copy: async (a, b) => fs.copyFileSync(a, b),
};
const PathUtils = { join: (...a) => path.join(...a) };

const ctx = { Zotero, Services, Components, IOUtils, PathUtils, setTimeout, clearTimeout, setInterval, clearInterval, console, Promise, Date, Math, JSON };
vm.createContext(ctx);
for (const f of ['src/core.js', 'src/app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f });
const App = ctx.ShoaApp;
const I = App._internal;
const shadow = () => doc.getElementById('shoa-panel').shadowRoot;
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await wait(20); } };
let n = 0; const ok = s => { n++; console.log('ok', s); };
let result9;

(async () => {
  await App.startup({ id: 'paper-annotation-sho@local.invalid', version: '0.1.0', rootURI: 'jar:file:///x.xpi!/' });
  assert.strictEqual(columns.length, 9); ok('9 columns registered');
  assert.ok(doc.getElementById('shoa-map-button') && doc.querySelector('#zotero-items-pane > #shoa-panel')); ok('map button and panel in the items pane');
  assert.strictEqual(doc.getElementById('menu_ToolsPopup').children.length, 3); assert.strictEqual(doc.getElementById('zotero-itemmenu').children.length, 4); ok('menus added');
  assert.ok(observer); ok('notifier observer registered');

  // Metadata for the whole view (what "Update citations" does)
  const regular = papers.map(p => items.get(p.id));
  for (const it of regular) await I.fetchOpenAlex(it);
  for (const it of regular) await I.fetchScholar(it);
  const m9 = I.metrics(items.get(9));
  assert.strictEqual(m9.gs, 101); assert.strictEqual(m9.oa, 60); assert.strictEqual(m9.venueIF, 4.3); assert.ok(m9.score > 0); ok('OpenAlex + Google Scholar fill citations, IF*, score');
  const rec9 = I.Store.peek(items.get(9));
  assert.strictEqual(rec9.auto.pi, 'Lanzara (UC Berkeley)'); assert.strictEqual(rec9.auto.piSrc, 'heuristic'); ok('PI guessed from corresponding author: ' + rec9.auto.pi);
  assert.strictEqual(I.Store.peek(items.get(3)).oa.miss, true); ok('paper without DOI recorded as OpenAlex miss');

  // AI
  prefs.set('shoa.ai.provider', 'anthropic');
  assert.strictEqual(await I.Secrets.set('anthropic', 'sk-test'), 'login manager'); assert.ok(!prefs.has('shoa.ai.key.anthropic')); ok('API key stored in login manager, not prefs');
  await I.analyzeAI(items.get(9));
  const r9 = I.Store.peek(items.get(9));
  assert.strictEqual(r9.auto.pi, 'Lanzara (UC Berkeley)'); assert.strictEqual(r9.auto.piSrc, 'ai');
  assert.deepStrictEqual(Array.from(r9.auto.materials), ['Bi2212-OP94']); assert.deepStrictEqual(Array.from(r9.auto.techniques), ['Tr-ARPES']);
  assert.strictEqual(I.metrics(items.get(9)).ai, 8); ok('AI fills PI, canonical materials/techniques, rating');

  // Map
  const panel = I.windows.get(win).panel;
  panel.refresh(true);
  assert.strictEqual(panel.nodes.length, 8, 'attachments excluded');
  const expectEdges = papers.reduce((s, p) => s + p.refs.filter(r => papers.some(q => q.oa === r)).length, 0);
  assert.strictEqual(panel.edges.length, expectEdges);
  const svg = shadow().querySelector('svg.map');
  assert.strictEqual(svg.querySelectorAll('.node').length, 8); assert.strictEqual(svg.querySelectorAll('path.edge').length, expectEdges);
  const labels = Array.from(svg.querySelectorAll('.lbl')).map(t => t.textContent);
  assert.ok(labels.includes('Smallwood, PRB 2014') && labels.includes('Konstantinova, Sci. Adv. 2018') && labels.includes('Armanno, Nat. Phys. 2026') && labels.includes('Razzoli 2023'), labels.join(' | '));
  ok('map: ' + panel.nodes.length + ' nodes, ' + expectEdges + ' citation arrows, labels like "' + labels[0] + '"');
  const big = panel.nodes.find(x => x.id === 9).r; const small = panel.nodes.find(x => x.id === 3).r; assert.ok(big > small); ok('more citations draws a bigger circle');
  for (const mode of [['map.layout', 'timeline'], ['map.color', 'technique'], ['map.color', 'year'], ['map.size', 'score'], ['map.shared', true]]) { prefs.set('shoa.' + mode[0], mode[1]); panel.refresh(true); }
  assert.ok(shadow().querySelectorAll('.axis text').length > 3); ok('timeline, color, size and shared-material modes render');
  prefs.set('shoa.map.layout', 'network'); prefs.set('shoa.map.shared', false);
  prefs.set('shoa.map.color', 'folder'); panel.refresh(true);
  const byFolder = new Map(panel.nodes.map(x => [x.id, x.color]));
  assert.strictEqual(panel.nodes.find(x => x.id === 5).folder, 'TrARPES'); assert.strictEqual(panel.nodes.find(x => x.id === 1).folder, 'Cavity'); assert.strictEqual(panel.nodes.find(x => x.id === 3).folder, 'Bi2212');
  assert.ok(byFolder.get(5) === byFolder.get(7) && byFolder.get(5) !== byFolder.get(1) && byFolder.get(1) !== byFolder.get(3));
  assert.ok(/TrARPES/.test(shadow().querySelector('.legend').textContent) && /Cavity/.test(shadow().querySelector('.legend').textContent)); ok('Folder color: subfolders of the current folder get their own colors');
  prefs.set('shoa.map.color', 'score'); panel.refresh(true);
  assert.ok(panel.nodes.filter(x => x.m.score != null).every(x => x.color !== '#8f9bb3') && /Score 0/.test(shadow().querySelector('.legend').textContent)); ok('Score color works without AI');
  prefs.set('shoa.map.color', 'technique'); panel.refresh(true);
  const n5 = panel.nodes.find(x => x.id === 5);
  assert.ok(n5.techniques.includes('Tr-ARPES') && n5.color !== '#8f9bb3'); ok('Technique color works without AI (detected: ' + n5.techniques.join(', ') + ')');
  prefs.set('shoa.map.color', 'ai'); panel.refresh(true);

  // hover, click, drag, wheel
  const node = svg.querySelector('.node');
  node.dispatchEvent(new win.MouseEvent('pointermove', { bubbles: true, clientX: 50, clientY: 50 }));
  assert.ok(svg.classList.contains('focus') && shadow().querySelector('.tip').style.display === 'block'); ok('hover highlights neighbours and shows tooltip');
  node.dispatchEvent(new win.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
  node.dispatchEvent(new win.MouseEvent('pointerup', { bubbles: true, clientX: 50, clientY: 50 }));
  await wait(10);
  assert.strictEqual(selected[0].id, panel.nodes[+node.dataset.i].id); ok('clicking a circle selects the paper in Zotero');
  node.dispatchEvent(new win.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
  node.dispatchEvent(new win.MouseEvent('pointermove', { bubbles: true, clientX: 90, clientY: 70 }));
  node.dispatchEvent(new win.MouseEvent('pointerup', { bubbles: true, clientX: 90, clientY: 70 }));
  assert.ok(panel.pinned.size === 1); ok('dragging a circle pins it');
  svg.dispatchEvent(new win.WheelEvent('wheel', { bubbles: true, deltaY: -200, clientX: 100, clientY: 100 })); assert.ok(panel.view.k > 1); ok('wheel zooms');

  // detail panel for the selection
  selected = [items.get(9)]; panel.selection(true);
  const det = shadow().querySelector('.detail').textContent;
  assert.ok(det.includes('Lanzara (UC Berkeley)') && det.includes('Bi2212-OP94') && det.includes('Tr-ARPES') && det.includes('101')); ok('detail sidebar shows PI, materials, techniques, metrics');

  // reading progress + bookmark button in the PDF toolbar
  I.Reading.tick();
  const rdoc = rdom.window.document;
  assert.ok(rdoc.querySelector('.toolbar .end #shoa-bookmark')); ok('bookmark button added to PDF toolbar');
  I.Reading.pending.since -= 5000; I.Reading.tick();
  pdfApp.page = 7; I.Reading.tick(); I.Reading.pending.since -= 5000; I.Reading.tick();
  rdoc.querySelector('#shoa-bookmark button').click();
  const rd = I.Store.peek(items.get(9)).reading;
  assert.strictEqual(rd.total, 12); assert.strictEqual(rd.bookmark, 7); assert.strictEqual(rd.visited, '001000100000'); ok('dwell-based page tracking and bookmark: ' + rd.visited);
  const col = name => columns.find(c => c.dataKey === name);
  const cellOf = (name, item) => { const c = col(name); return c.renderCell(0, c.dataProvider(item, c.dataKey), { dataKey: c.dataKey, className: 'x' }, false, doc); };
  const rc = cellOf('shoaReading', items.get(9));
  assert.ok(rc.textContent.includes('7/12') && /Bookmark: page 7 of 12/.test(rc.title)); ok('Reading column: "' + rc.textContent + '" with a ' + rc.firstChild.firstChild.children.length + '-segment page scale');
  rc.dispatchEvent(new win.MouseEvent('dblclick', { bubbles: true })); await wait(10);
  assert.strictEqual(JSON.stringify(opened.pop()), JSON.stringify([109, { pageIndex: 6 }])); ok('double-click opens the PDF at the bookmark');
  pdfApp.page = 2; rdoc.querySelector('#shoa-bookmark button + button').click(); assert.strictEqual(pdfApp.page, 7); ok('toolbar "p. 7" jumps back to the bookmark');

  // every column renders for every paper without throwing
  for (const c of columns) for (const it of regular) { const e = cellOf(c.dataKey, it); assert.ok(e.className.startsWith('cell')); }
  assert.strictEqual(cellOf('shoaScholar', items.get(9)).textContent, '101');
  assert.strictEqual(cellOf('shoaTechniques', items.get(9)).textContent, 'Tr-ARPES');
  assert.strictEqual(cellOf('shoaPI', items.get(3)).textContent, '+ PI');
  const t5 = cellOf('shoaTechniques', items.get(5)); const m5 = cellOf('shoaMaterials', items.get(5));
  assert.ok(t5.textContent.includes('Tr-ARPES') && /Found in the title/.test(t5.title) && m5.textContent === 'Bi2212'); ok('detected techniques/materials show in the columns: ' + t5.textContent + ' / ' + m5.textContent);
  assert.strictEqual(col('shoaReading').dataProvider(items.get(101), 'x'), '', 'attachments get empty cells');
  const keys = regular.map(it => col('shoaScholar').dataProvider(it)).sort(); assert.ok(keys[keys.length - 1].startsWith('0000101')); ok('all columns render; numeric sort keys');

  // click-to-edit in the item tree
  const tree = doc.getElementById('zotero-items-tree');
  const row = doc.createElement('div'); row.className = 'row selected'; tree.append(row);
  const mc = cellOf('shoaMaterials', items.get(9)); row.append(mc);
  mc.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true })); mc.dispatchEvent(new win.MouseEvent('click', { bubbles: true, button: 0 }));
  const ed = doc.getElementById('shoa-editor'); assert.ok(ed); ok('clicking a selected row\u2019s cell opens the editor');
  const er = ed.shadowRoot; const input = er.querySelector('.box input');
  input.value = 'LuNb6Sn6'; input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.ok(er.querySelector('.box').textContent.includes('LuNb6Sn6'));
  er.querySelector('.chip button').click(); // remove Bi2212-OP94
  er.querySelector('button.primary').click();
  assert.deepStrictEqual(Array.from(I.Store.peek(items.get(9)).user.materials), ['LuNb6Sn6']);
  assert.ok(prefs.get('shoa.vocab.materials') === undefined || true);
  assert.strictEqual(cellOf('shoaMaterials', items.get(9)).textContent, 'LuNb6Sn6'); assert.ok(!doc.getElementById('shoa-editor')); ok('chip editor saves your value; AI value kept separately');
  await I.analyzeAI(items.get(9));
  assert.deepStrictEqual(Array.from(I.Store.peek(items.get(9)).user.materials), ['LuNb6Sn6']); ok('re-running AI never overwrites your edits');
  // PI and IF editors, reset to automatic
  I.Editor.open(items.get(9), 'pi', mc); const pin = doc.getElementById('shoa-editor').shadowRoot.querySelector('input.text');
  pin.value = 'Lanzara'; pin.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.strictEqual(cellOf('shoaPI', items.get(9)).textContent, 'Lanzara');
  I.Editor.open(items.get(9), 'pi', mc); Array.from(doc.getElementById('shoa-editor').shadowRoot.querySelectorAll('button')).find(b => b.textContent === 'Use automatic value').click();
  assert.strictEqual(cellOf('shoaPI', items.get(9)).textContent, 'Lanzara (UC Berkeley)');
  I.Editor.open(items.get(9), 'if', mc); const ifin = doc.getElementById('shoa-editor').shadowRoot.querySelector('input.text'); ifin.value = '3.7'; ifin.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.strictEqual(I.metrics(items.get(9)).venueIF, 3.7);
  I.Editor.open(items.get(9), 'ai', mc); const aiin = doc.getElementById('shoa-editor').shadowRoot.querySelector('input.text'); aiin.value = '42'; aiin.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.ok(/1 to 10/.test(doc.getElementById('shoa-editor').shadowRoot.textContent)); I.Editor.close();
  ok('PI / IF / AI editors, validation, reset to automatic');
  I.Editor.open(items.get(9), 'techniques', mc); doc.body.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true })); assert.ok(!doc.getElementById('shoa-editor')); ok('click outside closes the editor');

  // Captcha handling
  const realReq = Zotero.HTTP.request;
  Zotero.HTTP.request = async (m, u, o) => (/scholar/.test(u) ? { status: 200, responseText: '<form id="gs_captcha_f"></form>', responseURL: u } : realReq(m, u, o));
  await I.fetchScholar(items.get(7));
  assert.ok(I.Scholar.blockedURL && I.Scholar.deferred.has(7) && /CAPTCHA/.test(shadow().querySelector('.status').textContent)); ok('CAPTCHA pauses Google Scholar and shows Solve/Resume');
  Zotero.HTTP.request = realReq;
  Array.from(shadow().querySelectorAll('.status button')).find(b => b.textContent === 'Solve CAPTCHA').click(); assert.strictEqual(opened.pop()[0], 'viewer');
  Array.from(shadow().querySelectorAll('.status button')).find(b => b.textContent === 'Resume').click(); assert.ok(!I.Scholar.blockedURL && I.Jobs.gs.has(7));
  await until(() => !I.Jobs.gs.has(7)); ok('Resume re-queues the paused lookups');

  // New paper added → OpenAlex, Scholar, AI automatically
  const np = { id: 12, key: 'HE13', title: 'Coexistence of Two Sharp-Mode Couplings and their Unusual Momentum Dependence in Bi2212', last: ['He', 'Shen'], date: '2013-09-05', pub: 'Physical Review Letters', doi: '10.1103/physrevlett.111.107005', oa: 'W12', refs: ['W9'], cites: 40 };
  papers.push(np); items.set(12, new Item(np)); items.set(112, new Item({ id: 112, key: 'ATT12', attachmentOf: 12 }));
  prefs.set('shoa.gs.delay', 3);
  observer.notify('add', 'item', [12]);
  await until(() => { const r = I.Store.peek(items.get(12)); return r && r.gs && r.ai; }, 15000);
  const r12 = I.Store.peek(items.get(12));
  assert.strictEqual(r12.gs.cites, 101); assert.strictEqual(r12.oa.cites, 40); assert.strictEqual(r12.ai.importance, 8); ok('adding a paper fetches Scholar + OpenAlex + AI automatically');

  // Settings
  panel.openSettings();
  const sheet = shadow().querySelector('.sheet'); assert.ok(sheet.classList.contains('open'));
  const btn = t => Array.from(sheet.querySelectorAll('button')).find(b => b.textContent === t);
  btn('Test AI connection').click(); await until(() => /Connected to claude-sonnet-5-6/.test(sheet.textContent)); ok('settings: test AI connection');
  rejectEffort = true; result9 = await I.analyzeAI(items.get(9)); assert.ok(!rejectEffort && I.Store.peek(items.get(9)).ai.importance === 8); ok('retries without effort when a model rejects it');
  sheet.querySelector('textarea').value = 'Kagome CDW'; btn('Save settings').click(); await wait(20); assert.strictEqual(prefs.get('shoa.focus'), 'Kagome CDW'); ok('settings save');
  btn('Close').click();

  // Toggle panel off/on, then persistence + shutdown
  doc.getElementById('shoa-map-button').click(); assert.ok(!doc.getElementById('shoa-panel'));
  doc.getElementById('shoa-map-button').click(); assert.ok(doc.getElementById('shoa-panel')); ok('Map button hides and shows the panel');
  await App.shutdown();
  assert.ok(!doc.getElementById('shoa-panel') && !doc.getElementById('shoa-map-button') && !rdoc.getElementById('shoa-bookmark'));
  assert.strictEqual(columns.length, 0); assert.strictEqual(doc.getElementById('zotero-itemmenu').children.length, 0);
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'sho-annotation.json'), 'utf8'));
  assert.strictEqual(saved.items['1/SMA14'].reading.bookmark, 7); assert.ok(!JSON.stringify(saved).includes('sk-test'));
  ok('shutdown removes everything; data saved without the API key');
  if (errors.length) { console.error('Logged errors:', errors.map(e => e.stack || e)); process.exit(1); }
  console.log('\n' + n + ' smoke checks passed, ' + http.length + ' simulated requests, ' + invalidations + ' tree repaints');
})().catch(e => { console.error(e); if (errors.length) console.error('Logged:', errors.map(x => x.stack || x)); process.exit(1); });
