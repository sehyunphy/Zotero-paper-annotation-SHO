/* Paper Annotation SHO — core.js
 * Pure helpers with no Zotero dependency, so they can be unit-tested in Node.
 * Loaded into the plugin scope with Services.scriptloader.loadSubScript.
 */
/* exported ShoaCore */
var ShoaCore = (function () {
  'use strict';

  // ---------------------------------------------------------------- journals
  const JOURNAL_ABBR = {
    'physical review letters': 'PRL',
    'physical review b': 'PRB',
    'physical review x': 'PRX',
    'physical review research': 'PRR',
    'physical review materials': 'PRM',
    'physical review a': 'PRA',
    'physical review e': 'PRE',
    'physical review applied': 'PR Applied',
    'physical review': 'Phys. Rev.',
    'reviews of modern physics': 'RMP',
    'nature': 'Nature',
    'science': 'Science',
    'nature physics': 'Nat. Phys.',
    'nature materials': 'Nat. Mater.',
    'nature communications': 'Nat. Commun.',
    'nature photonics': 'Nat. Photon.',
    'nature nanotechnology': 'Nat. Nanotechnol.',
    'nature electronics': 'Nat. Electron.',
    'nature chemistry': 'Nat. Chem.',
    'nature reviews physics': 'Nat. Rev. Phys.',
    'nature reviews materials': 'Nat. Rev. Mater.',
    'science advances': 'Sci. Adv.',
    'npj quantum materials': 'npj QM',
    'npj computational materials': 'npj Comput. Mater.',
    'npj 2d materials and applications': 'npj 2D Mater.',
    'proceedings of the national academy of sciences': 'PNAS',
    'proceedings of the national academy of sciences of the united states of america': 'PNAS',
    'nano letters': 'Nano Lett.',
    'acs nano': 'ACS Nano',
    'advanced materials': 'Adv. Mater.',
    'journal of the american chemical society': 'JACS',
    'applied physics letters': 'APL',
    'journal of applied physics': 'JAP',
    'review of scientific instruments': 'RSI',
    'structural dynamics': 'Struct. Dyn.',
    'communications physics': 'Commun. Phys.',
    'communications materials': 'Commun. Mater.',
    'scientific reports': 'Sci. Rep.',
    'new journal of physics': 'NJP',
    'journal of physics: condensed matter': 'JPCM',
    'journal of physics condensed matter': 'JPCM',
    'reports on progress in physics': 'Rep. Prog. Phys.',
    'annual review of condensed matter physics': 'Annu. Rev. CMP',
    'journal of electron spectroscopy and related phenomena': 'JESRP',
    'europhysics letters': 'EPL',
    'epl europhysics letters': 'EPL',
    'chinese physics letters': 'CPL',
    'journal of the physical society of japan': 'JPSJ',
    'science bulletin': 'Sci. Bull.',
    'national science review': 'Natl. Sci. Rev.',
    'ultrafast science': 'Ultrafast Sci.',
    'optica': 'Optica',
    'light science and applications': 'Light Sci. Appl.',
    'light science applications': 'Light Sci. Appl.',
    'faraday discussions': 'Faraday Discuss.',
    'arxiv': 'arXiv',
    'superconductor science and technology': 'SUST',
    'physica c superconductivity': 'Physica C',
    'physica c superconductivity and its applications': 'Physica C',
  };
  const SMALL_WORDS = new Set(['of', 'the', 'and', 'for', 'in', 'on', 'a', 'an', 'to', 'its', 'with']);

  function normJournal(s) {
    return String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9: ]+/g, ' ')
      .replace(/\s+/g, ' ').replace(/^the /, '').trim();
  }
  function abbrJournal(name, zoteroAbbr, oaAbbr) {
    const n = normJournal(name);
    if (JOURNAL_ABBR[n]) return JOURNAL_ABBR[n];
    const n2 = n.replace(/:/g, '').replace(/\s+/g, ' ');
    if (JOURNAL_ABBR[n2]) return JOURNAL_ABBR[n2];
    if (zoteroAbbr && zoteroAbbr.length <= 22) return zoteroAbbr.trim();
    if (oaAbbr && oaAbbr.length <= 22) return oaAbbr.trim();
    const raw = String(name || '').trim();
    if (!raw) return '';
    if (raw.length <= 16) return raw;
    // Fall back to initials of significant words, e.g. "Journal of Foo Bar" → "JFB"
    const words = raw.replace(/[^A-Za-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !SMALL_WORDS.has(w.toLowerCase()));
    return words.map(w => (/^\d/.test(w) ? w : w[0].toUpperCase())).join('').slice(0, 8);
  }

  // ------------------------------------------------------------------ text
  function decodeEntities(s) {
    return String(s || '')
      .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n))
      .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)))
      .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  function stripTags(s) {
    return decodeEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  }
  /** Zotero titles may contain rich-text tags such as <sub>2</sub>; join them without spaces. */
  function plainTitle(s) {
    return decodeEntities(String(s || '').replace(/<\/?(sub|sup|i|b|span)[^>]*>/gi, '').replace(/<[^>]+>/g, ' '))
      .replace(/\$_?\{?([^$}]*)\}?\$/g, '$1').replace(/\s+/g, ' ').trim();
  }
  function normTitle(s) {
    return plainTitle(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }
  const STOP = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'and', 'for', 'to', 'with', 'by', 'at', 'from', 'as', 'its', 'via']);
  const words = s => normTitle(s).split(' ').filter(w => w && !STOP.has(w));
  /** Dice coefficient on content-word sets, 0..1 */
  function titleSim(a, b) {
    const A = new Set(words(a));
    const B = new Set(words(b));
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const w of A) if (B.has(w)) inter++;
    const wordDice = (2 * inter) / (A.size + B.size);
    return Math.max(wordDice, bigramDice(Array.from(A).join(''), Array.from(B).join('')));
  }
  /** Character-bigram Dice on space-free text: tolerant of "Bi 2 Sr 2" vs "Bi2Sr2". */
  function bigramDice(a, b) {
    a = words(a).join(''); b = words(b).join('');
    if (a.length < 2 || b.length < 2) return 0;
    const grams = s => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
    const A = grams(a);
    const B = grams(b);
    let inter = 0;
    for (const [g, c] of A) inter += Math.min(c, B.get(g) || 0);
    return (2 * inter) / (a.length - 1 + b.length - 1);
  }
  function cleanDOI(d) {
    const m = String(d || '').trim().match(/10\.\d{4,9}\/[^\s"<>]+/);
    return m ? m[0].replace(/[.,;)\]]+$/, '').toLowerCase() : '';
  }
  function parseList(s) {
    const out = [];
    const seen = new Set();
    for (const part of String(s || '').split(/[,;\n]+/)) {
      const v = part.trim().replace(/\s+/g, ' ');
      if (!v || seen.has(v.toLowerCase())) continue;
      seen.add(v.toLowerCase());
      out.push(v);
    }
    return out;
  }
  function uniq(list) {
    const seen = new Set();
    return (list || []).filter(v => {
      const k = String(v).toLowerCase();
      if (!v || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  // ------------------------------------------------------- Google Scholar
  function isScholarCaptcha(html) {
    return /gs_captcha|g-recaptcha|recaptcha\/api|unusual traffic|not a robot|\/sorry\/index/i.test(String(html || ''));
  }
  function parseScholar(html) {
    html = String(html || '');
    if (isScholarCaptcha(html)) return { captcha: true, results: [] };
    const blocks = html.split(/<div[^>]*\bclass="gs_r gs_or gs_scl[^"]*"/).slice(1);
    const results = blocks.map(block => {
      const h3 = block.match(/<h3[^>]*class="gs_rt"[^>]*>([\s\S]*?)<\/h3>/);
      let title = h3 ? plainTitle(h3[1]) : '';
      title = title.replace(/^(\s*\[(PDF|HTML|CITATION|C|BOOK|B|DOC)\]\s*)+/i, '').trim();
      const cited = block.match(/>\s*Cited by (\d+)\s*</);
      const cluster = block.match(/[?&;]cites=(\d+)/);
      const link = h3 && h3[1].match(/href="([^"]+)"/);
      return { title, cites: cited ? +cited[1] : 0, cluster: cluster ? cluster[1] : null, url: link ? decodeEntities(link[1]) : null };
    }).filter(r => r.title);
    return { captcha: false, results };
  }
  function pickScholar(results, title, min) {
    let best = null;
    let bestSim = min == null ? 0.72 : min;
    for (const r of results || []) {
      const s = titleSim(r.title, title);
      if (s >= bestSim) { best = r; bestSim = s; }
    }
    return best;
  }
  function scholarURL(title, author) {
    const t = encodeURIComponent(plainTitle(title));
    if (author) {
      return 'https://scholar.google.com/scholar?hl=en&as_sdt=0%2C5&num=5&as_occt=title&as_epq=' + t +
        '&as_sauthors=' + encodeURIComponent(author);
    }
    return 'https://scholar.google.com/scholar?hl=en&as_sdt=0%2C5&num=5&q=' + encodeURIComponent('"' + plainTitle(title) + '"');
  }

  // --------------------------------------------------------------- metrics
  function parseDate(s) {
    const m = String(s || '').match(/(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/);
    if (!m) return null;
    const y = +m[1];
    const mo = m[2] && +m[2] ? +m[2] : 7; // unknown month → mid-year
    const d = m[3] && +m[3] ? +m[3] : 1;
    return new Date(Date.UTC(y, mo - 1, d));
  }
  function ageYears(dateStr, now) {
    const d = parseDate(dateStr);
    if (!d) return null;
    const t = (now || Date.now()) - d.getTime();
    return Math.max(0.25, t / (365.25 * 24 * 3600 * 1000));
  }
  function citesPerYear(cites, dateStr, now) {
    if (cites == null || !isFinite(cites)) return null;
    const age = ageYears(dateStr, now);
    if (age == null) return null;
    return cites / Math.max(1, age);
  }
  const clamp01 = x => Math.max(0, Math.min(1, x));
  /**
   * Composite importance 0–100. Components that are unavailable are dropped and the
   * remaining weights are renormalised, so a paper without an AI rating still gets a score.
   */
  function composite(m, weights) {
    const w = Object.assign({ velocity: 0.3, total: 0.2, venue: 0.2, ai: 0.3 }, weights || {});
    const parts = {};
    if (m.cpy != null) parts.velocity = clamp01(Math.log10(1 + m.cpy) / Math.log10(1 + 50));
    if (m.cites != null) parts.total = clamp01(Math.log10(1 + m.cites) / Math.log10(1 + 1000));
    if (m.venueIF != null && m.venueIF > 0) parts.venue = clamp01(Math.log10(1 + m.venueIF) / Math.log10(1 + 40));
    if (m.ai != null) parts.ai = clamp01((m.ai - 1) / 9);
    let sw = 0;
    let s = 0;
    for (const k of Object.keys(parts)) { s += w[k] * parts[k]; sw += w[k]; }
    if (!sw) return { score: null, parts };
    return { score: Math.round((100 * s) / sw), parts };
  }

  // ------------------------------------------------------- vocabulary/AI
  const TECH_ALIASES = {
    'tr-arpes': 'Tr-ARPES', 'trarpes': 'Tr-ARPES', 'tr arpes': 'Tr-ARPES', 'time-resolved arpes': 'Tr-ARPES',
    'time resolved arpes': 'Tr-ARPES', 'time-resolved angle-resolved photoemission spectroscopy': 'Tr-ARPES',
    'time- and angle-resolved photoemission spectroscopy': 'Tr-ARPES', 'trpes': 'Tr-PES',
    'arpes': 'ARPES', 'angle-resolved photoemission spectroscopy': 'ARPES', 'angle-resolved photoemission': 'ARPES',
    'mev-ued': 'MeV-UED', 'mev ued': 'MeV-UED', 'mev ultrafast electron diffraction': 'MeV-UED',
    'ued': 'UED', 'ultrafast electron diffraction': 'UED', 'kev-ued': 'keV-UED',
    'raman': 'Raman', 'raman spectroscopy': 'Raman', 'raman scattering': 'Raman', 'tr-raman': 'Tr-Raman',
    'time-resolved raman': 'Tr-Raman',
    'stm': 'STM', 'scanning tunneling microscopy': 'STM', 'sts': 'STS', 'scanning tunneling spectroscopy': 'STS',
    'xps': 'XPS', 'x-ray photoelectron spectroscopy': 'XPS', 'xpp': 'XPP', 'x-ray pump-probe': 'XPP',
    'edx': 'EDX', 'eds': 'EDX', 'energy-dispersive x-ray spectroscopy': 'EDX',
    'rixs': 'RIXS', 'resonant inelastic x-ray scattering': 'RIXS', 'tr-rixs': 'Tr-RIXS',
    'xrd': 'XRD', 'x-ray diffraction': 'XRD', 'tr-xrd': 'Tr-XRD', 'time-resolved x-ray diffraction': 'Tr-XRD',
    'ultrafast x-ray diffraction': 'Tr-XRD', 'xfel': 'XFEL',
    'optical pump-probe': 'Optical pump-probe', 'pump-probe reflectivity': 'Optical pump-probe',
    'transient reflectivity': 'Optical pump-probe', 'thz': 'THz', 'thz spectroscopy': 'THz',
    'terahertz spectroscopy': 'THz', 'shg': 'SHG', 'tr-shg': 'Tr-SHG', 'second harmonic generation': 'SHG',
    'dft': 'DFT', 'density functional theory': 'DFT', 'dmft': 'DMFT', 'inelastic neutron scattering': 'INS',
    'ins': 'INS', 'neutron scattering': 'Neutron', 'nmr': 'NMR', 'musr': 'μSR', 'μsr': 'μSR',
    'mbe': 'MBE', 'molecular beam epitaxy': 'MBE', 'tem': 'TEM', 'stem': 'STEM', 'leed': 'LEED',
    'rheed': 'RHEED', 'transport': 'Transport', 'magnetotransport': 'Transport',
    'time-resolved photoemission': 'Tr-PES', 'time-resolved photoemission spectroscopy': 'Tr-PES',
    'tr optical spectroscopy': 'Optical pump-probe', 'time-resolved optical spectroscopy': 'Optical pump-probe',
    'ultrafast optical spectroscopy': 'Optical pump-probe', 'time-resolved reflectivity': 'Optical pump-probe',
    'mir optical probe': 'MIR', 'mid-infrared': 'MIR', 'mid-ir': 'MIR',
    'scanning tunnelling microscopy': 'STM', 'scanning tunnelling spectroscopy': 'STS',
  };
  const MAT_ALIASES = {
    'bscco': 'Bi2212', 'bi-2212': 'Bi2212', 'bi2sr2cacu2o8': 'Bi2212', 'bi2sr2cacu2o8+δ': 'Bi2212',
    'bi2sr2cacu2o8+d': 'Bi2212', 'bi2sr2cacu2o8+x': 'Bi2212', 'bi-2201': 'Bi2201', 'bi2sr2cuo6': 'Bi2201',
    'bi-2223': 'Bi2223', 'yba2cu3o7': 'YBCO', 'yba2cu3o7-δ': 'YBCO', 'yba2cu3o6+x': 'YBCO', 'ybco': 'YBCO',
    'la2-xsrxcuo4': 'LSCO', 'lsco': 'LSCO', 'la2-xbaxcuo4': 'LBCO', 'lbco': 'LBCO',
    'bi2sr2cuo6+δ': 'Bi2201', 'bi2sr2ca2cu3o10': 'Bi2223', 'hgba2ca2cu3o8': 'Hg1223', 'bslco': 'BSLCO',
  };
  function canonical(list, vocab, aliases) {
    const byLower = new Map();
    for (const v of vocab || []) byLower.set(String(v).toLowerCase(), v);
    return uniq((list || []).map(x => {
      const v = String(x || '').trim().replace(/\s+/g, ' ');
      const l = v.toLowerCase();
      if (byLower.has(l)) return byLower.get(l);
      if (aliases[l]) return aliases[l];
      return v;
    }).filter(Boolean));
  }
  function canonicalTechniques(list, vocab) { return canonical(list, vocab, TECH_ALIASES); }
  function canonicalMaterials(list, vocab) { return canonical(list, vocab, MAT_ALIASES); }
  /** "Y-Bi2212-UD80" → "Bi2212", "CsV3Sb5" → "CsV3Sb5" (used for shared-material links). */
  function materialBase(m) {
    const parts = String(m || '').split(/[-\s_(]+/).filter(Boolean);
    const chem = parts.filter(p => /[A-Za-z]/.test(p) && /\d/.test(p) && !/^(OP|UD|OD|x)\d/i.test(p));
    if (chem.length) return chem.sort((a, b) => b.length - a.length)[0].toLowerCase();
    return (parts[0] || '').toLowerCase();
  }

  // ------------------------------------------------- free detection (no AI)
  // Techniques and materials found in the title, abstract and folder names, used until
  // the AI or the user fills the fields in.
  const ELEMENTS = new Set(('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As ' +
    'Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf ' +
    'Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu').split(' '));
  const NOT_SAMPLES = new Set(['cuo2', 'sio2', 'h2o', 'co2', 'o2', 'n2', 'al2o3', 'he3', 'he4', 'h2']);
  const DETECT_SKIP = new Set(['transport', 'magnetotransport']);
  const escRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const isAcronym = v => v === v.toUpperCase() && /[A-Z]/.test(v);
  /** "Bi2Sr2CaCu2O8+δ", "CsV3Sb5", "1T-TaS2", "Bi2212", "FeSe" → sample name, or '' */
  function formulaOf(word) {
    const w = String(word || '').replace(/[.,:;!?]+$/, '');
    const core = w.replace(/^\d[A-Za-z]-/, '').replace(/[+\-]?[δxyd]$/i, m => (/^[+\-]/.test(m) ? '' : m)).replace(/[+\-]$/, '');
    if (!/^(?:[A-Z][a-z]?(?:\d+(?:\.\d+)?)?)+$/.test(core)) return '';
    const els = core.match(/[A-Z][a-z]?/g) || [];
    if (!els.every(e => ELEMENTS.has(e))) return '';
    const digits = (core.match(/\d/g) || []).length;
    if (els.length === 1 && digits < 3) return '';          // keeps Bi2212, Hg1223; drops "In", "B1"
    if (!digits && !/[a-z]/.test(core)) return '';          // drops acronyms such as "SC", "BCS"
    if (NOT_SAMPLES.has(core.toLowerCase())) return '';
    const prefix = (w.match(/^\d[A-Za-z]-/) || [''])[0];
    return MAT_ALIASES[core.toLowerCase()] || prefix + core;
  }
  const matcherCache = new Map();
  function matchers(vocab, aliases, kind) {
    const key = kind + '|' + (vocab || []).join(',');
    if (matcherCache.has(key)) return matcherCache.get(key);
    const phrase = new Map();   // lowercase pattern → canonical (case-insensitive)
    const acro = new Map();     // UPPERCASE pattern → canonical (case-sensitive, so "stem from" is not STEM)
    const add = (pat, canon) => {
      if (!pat || DETECT_SKIP.has(pat)) return;
      if (kind === 'tech' && isAcronym(canon) && !/[\s-]/.test(pat)) acro.set(pat.toUpperCase(), canon);
      else phrase.set(pat, canon);
    };
    for (const [k, v] of Object.entries(aliases)) add(k, v);
    for (const v of vocab || []) {
      const l = String(v).toLowerCase();
      add(l, v);
      if (kind === 'mat') { const b = materialBase(v); if (b && b !== l) add(b, String(v).split(/[-\s_(]+/).find(p => p.toLowerCase() === b) || v); }
    }
    const build = (m, flags) => m.size ? new RegExp('(?:^|[^a-z0-9])(' + Array.from(m.keys()).sort((a, b) => b.length - a.length).map(escRe).join('|') + ')(?=[^a-z0-9]|$)', flags) : null;
    const out = { phrase, acro, rePhrase: build(phrase, 'gi'), reAcro: acro.size ? new RegExp('(?:^|[^A-Za-z0-9])(' + Array.from(acro.keys()).sort((a, b) => b.length - a.length).map(escRe).join('|') + ')(?=[^A-Za-z0-9]|$)', 'g') : null };
    matcherCache.set(key, out);
    return out;
  }
  function scan(text, m) {
    const found = [];
    const t = String(text || '').replace(/[\u2010-\u2015\u2212]/g, '-');
    let x;
    if (m.rePhrase) { m.rePhrase.lastIndex = 0; while ((x = m.rePhrase.exec(t))) found.push(m.phrase.get(x[1].toLowerCase())); }
    if (m.reAcro) { m.reAcro.lastIndex = 0; while ((x = m.reAcro.exec(t))) found.push(m.acro.get(x[1])); }
    return found.filter(Boolean);
  }
  /** Drop "ARPES" when "Tr-ARPES" is there, "UED" when "MeV-UED" is there, and so on. */
  function dropSubsumed(list) {
    const lower = list.map(v => v.toLowerCase());
    return list.filter((v, i) => !lower.some((o, j) => j !== i && (o.endsWith('-' + lower[i]) || (o === 'tr-arpes' && lower[i] === 'tr-pes'))));
  }
  /**
   * ctx: {title, abstract, folders: [names]}   vocab: {techniques, materials}
   * → {techniques: [...], materials: [...]}
   */
  function detectTerms(ctx, vocab) {
    const v = vocab || {};
    const tm = matchers(v.techniques, TECH_ALIASES, 'tech');
    const mm = matchers(v.materials, MAT_ALIASES, 'mat');
    const folders = (ctx.folders || []).map(String);
    const text = [ctx.title || '', ctx.abstract || ''].join('\n');
    const techniques = dropSubsumed(uniq(scan(folders.join('\n'), tm).concat(scan(text, tm))));
    const words = s => String(s || '').split(/[\s,;:()[\]/]+/).filter(Boolean);
    const fromFormula = folders.concat([ctx.title || '']).flatMap(words).map(formulaOf).filter(Boolean);
    const materials = uniq(scan(folders.join('\n') + '\n' + text, mm).concat(fromFormula));
    return { techniques: techniques.slice(0, 6), materials: canonicalMaterials(materials, v.materials).slice(0, 6) };
  }

  function excerpt(text, limit) {
    text = String(text || '').replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
    limit = limit || 14000;
    if (text.length <= limit) return text;
    const head = text.slice(0, Math.floor(limit * 0.7));
    const keys = /(corresponding author|correspondence|e-mail|email:|supervised|author contributions|acknowledg|samples were|single crystals|were grown|methods)/ig;
    const snips = [];
    let used = head.length;
    let m;
    while ((m = keys.exec(text)) && used < limit) {
      if (m.index < head.length) continue;
      const s = text.slice(Math.max(0, m.index - 250), m.index + 550);
      snips.push('… ' + s + ' …');
      used += s.length;
      keys.lastIndex = m.index + 550;
    }
    return head + '\n\n[Excerpts from later in the paper]\n' + snips.join('\n');
  }

  function buildPrompt(ctx, opt) {
    const system = [
      'You are a careful research assistant for an experimental condensed-matter physicist.',
      'Read the paper information and return ONLY a JSON object, with no prose and no code fences.',
      'Never invent facts. If something is not stated, use an empty string or empty list.',
    ].join(' ');
    const user = [
      'Researcher focus: ' + (opt.focus || 'quantum materials'),
      '',
      'Return JSON with exactly these keys:',
      '{',
      '  "pi": "Principal investigator(s) / senior corresponding author(s), formatted as \\"Lastname (short affiliation)\\"; separate several with \\"; \\"",',
      '  "pi_evidence": "one short phrase: why (e.g. corresponding author mark, last author, \'supervised the project\')",',
      '  "materials": ["sample names in compact notation"],',
      '  "techniques": ["experimental or theory techniques actually used in this work"],',
      '  "importance": 1-10 integer, importance for the field AND for the researcher focus,',
      '  "novelty": 1-10 integer,',
      '  "rigor": 1-10 integer,',
      '  "reason": "max 30 words justifying importance",',
      '  "one_line": "max 25 words: main finding"',
      '}',
      '',
      'Material notation rules: compact formula or common shorthand, then doping and Tc when stated.',
      'OP = optimally doped, UD = underdoped, OD = overdoped, followed by Tc in kelvin.',
      'Examples: Bi2212-OP94, Y-Bi2212-UD80, Bi2201-OD30, YBCO-OP93, LSCO-x0.15, CsV3Sb5, LuNb6Sn6, 1T-TaS2.',
      'Prefer these existing names when they match: ' + (opt.vocabMaterials || []).join(', '),
      'Technique names: prefer these when they match: ' + (opt.vocabTechniques || []).join(', '),
      'List only techniques used to obtain results in this paper, not ones merely cited.',
      'Importance scale: 10 = field-defining, 7 = strong contribution, 5 = solid/incremental, 3 = minor.',
      '',
      '--- PAPER ---',
      'Title: ' + (ctx.title || ''),
      'Journal: ' + (ctx.journal || '') + '   Year: ' + (ctx.year || '') + '   DOI: ' + (ctx.doi || ''),
      'Authors (in order): ' + (ctx.authors || ''),
      ctx.corresponding ? 'Corresponding author(s) per OpenAlex: ' + ctx.corresponding : '',
      ctx.institutions ? 'Institutions: ' + ctx.institutions : '',
      ctx.folders ? 'Where the researcher filed it (library folders, often material or technique): ' + ctx.folders : '',
      '',
      'Abstract: ' + (ctx.abstract || '(none)'),
      '',
      ctx.fulltext ? 'Full text excerpt:\n' + ctx.fulltext : '(No full text available — judge from the abstract and metadata.)',
    ].filter(x => x !== '').join('\n');
    return { system, user };
  }

  function parseAIJSON(text) {
    let t = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim();
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('The AI reply did not contain JSON.');
    const o = JSON.parse(t.slice(a, b + 1));
    const num = v => {
      const n = Math.round(Number(v));
      return isFinite(n) && n >= 1 && n <= 10 ? n : null;
    };
    const list = v => (Array.isArray(v) ? v : parseList(v)).map(x => String(x).trim()).filter(Boolean).slice(0, 12);
    return {
      pi: String(o.pi || '').trim().slice(0, 200),
      piEvidence: String(o.pi_evidence || '').trim().slice(0, 200),
      materials: list(o.materials),
      techniques: list(o.techniques),
      importance: num(o.importance),
      novelty: num(o.novelty),
      rigor: num(o.rigor),
      reason: String(o.reason || '').trim().slice(0, 400),
      oneLine: String(o.one_line || '').trim().slice(0, 300),
    };
  }

  // ---------------------------------------------------------------- colors
  // Inferno-like ramp (as used for intensity maps), trimmed so both ends stay visible.
  const RAMP = ['#5a1a73', '#8e2a6b', '#c43c4e', '#ea6630', '#f8a01e', '#f5d74a'];
  const PALETTE = ['#4e9cf5', '#f28e2b', '#59c27a', '#e15759', '#b07aa1', '#d9b520', '#5fb8b2', '#ff8fa3', '#a5856c', '#8f9bb3'];
  function hex(c) { return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)); }
  function rampColor(t) {
    t = clamp01(t);
    const x = t * (RAMP.length - 1);
    const i = Math.min(RAMP.length - 2, Math.floor(x));
    const f = x - i;
    const a = hex(RAMP[i]);
    const b = hex(RAMP[i + 1]);
    return '#' + a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, '0')).join('');
  }
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function categoryColor(name, order) {
    if (!name) return '#8f9bb3';
    const i = order && order.has(name) ? order.get(name) : hashStr(name);
    return PALETTE[i % PALETTE.length];
  }
  function radiusFor(cites) {
    return Math.min(30, 5 + 5 * Math.log10(1 + Math.max(0, cites || 0)));
  }

  // ---------------------------------------------------------------- layout
  function seeded(id) {
    let s = hashStr(String(id)) || 1;
    return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
  }
  /**
   * Force-directed layout (Fruchterman–Reingold) followed by a label-aware overlap pass.
   * nodes: [{id, r, year, w?}] (w = label width in px)   edges: [{s, t}] (indices)
   * opt: {width, height, timeline, prev: Map(id → {x, y}), pinned: Set(id), warm}
   */
  let lastSig = '';
  let lastUnlinked = 0;
  function layout(nodes, edges, opt) {
    const W = Math.max(200, opt.width || 900);
    const H = Math.max(120, opt.height || 260);
    const n = nodes.length;
    const pad = 34;
    const prev = opt.prev || new Map();
    const pinned = opt.pinned || new Set();
    const years = nodes.map(d => d.year).filter(Boolean);
    let y0 = Math.min.apply(null, years.length ? years : [2000]);
    let y1 = Math.max.apply(null, years.length ? years : [2001]);
    if (y1 - y0 < 1) { y0 -= 1; y1 += 1; }
    const xOfYear = y => pad + 40 + ((y - y0) / (y1 - y0)) * (W - 2 * pad - 80);
    // Same papers, same links, same box, all already placed: keep positions (cheap refresh
    // while citation counts or AI ratings arrive one by one).
    const sig = [W, H, opt.timeline ? 1 : 0, nodes.map(d => d.id).join(','), edges.map(e => e.s + '>' + e.t).join(',')].join('|');
    if (sig === lastSig && n && nodes.every(d => prev.has(d.id))) {
      return { positions: nodes.map(d => ({ x: prev.get(d.id).x, y: prev.get(d.id).y })), years: { y0, y1, xOfYear }, unlinkedWidth: lastUnlinked };
    }
    const P = nodes.map(d => {
      const p = prev.get(d.id);
      const rnd = seeded(d.id);
      const x = p ? p.x : (opt.timeline && d.year ? xOfYear(d.year) : W / 2 + (rnd() - 0.5) * W * 0.6);
      const y = p ? p.y : H / 2 + (rnd() - 0.5) * H * 0.6;
      return { x, y, dx: 0, dy: 0 };
    });
    const deg = new Array(n).fill(0);
    for (const e of edges) { deg[e.s]++; deg[e.t]++; }
    // Papers without links sit in a tidy column on the left (network view only),
    // ordered by year, so the linked network gets the rest of the space.
    const fixed = new Set(nodes.filter(d => pinned.has(d.id)).map(d => d.id));
    let x0 = 0;
    const iso = nodes.map((d, i) => i).filter(i => !deg[i]);
    if (!opt.timeline && iso.length && iso.length < n) {
      const rows = Math.max(1, Math.floor((H - 2 * pad + 20) / 44));
      const colW = Math.min(150, Math.max(90, Math.max.apply(null, iso.map(i => nodes[i].w || 60)) + 14));
      iso.sort((a, b) => (nodes[a].year || 0) - (nodes[b].year || 0));
      iso.forEach((i, q) => {
        const col = Math.floor(q / rows);
        P[i].x = pad + colW / 2 - 10 + col * colW;
        P[i].y = pad + (q % rows) * 44;
        fixed.add(nodes[i].id);
      });
      x0 = Math.ceil(iso.length / rows) * colW + 10;
    }
    const cx = x0 + (W - x0) / 2;
    const k = Math.sqrt(((W - x0) * H) / Math.max(1, n - (x0 ? iso.length : 0))) * 0.78;
    let iters = n <= 60 ? 320 : Math.max(60, Math.round(12000 / n));
    // A warm start (most nodes already placed) only settles new nodes instead of reshuffling.
    let temp = Math.max(W, H) / (opt.warm ? 40 : 7);
    if (opt.warm) iters = Math.round(iters / 2);
    for (let it = 0; it < iters; it++) {
      for (const p of P) { p.dx = 0; p.dy = 0; }
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          let dx = P[i].x - P[j].x;
          let dy = P[i].y - P[j].y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 0.01) { dx = 0.1 * (i - j); dy = 0.1; d2 = dx * dx + dy * dy; }
          const d = Math.sqrt(d2);
          let f = (k * k) / d;
          const minD = nodes[i].r + nodes[j].r + 14;
          if (d < minD) f += (minD - d) * 4;
          const fx = (dx / d) * f;
          const fy = (dy / d) * f;
          P[i].dx += fx; P[i].dy += fy; P[j].dx -= fx; P[j].dy -= fy;
        }
      }
      for (const e of edges) {
        const a = P[e.s];
        const b = P[e.t];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
        const f = ((d * d) / k) * 0.35;
        const fx = (dx / d) * f;
        const fy = (dy / d) * f;
        a.dx -= fx; a.dy -= fy; b.dx += fx; b.dy += fy;
      }
      for (let i = 0; i < n; i++) {
        const p = P[i];
        const g = deg[i] ? 0.6 : 1.6; // isolated papers are held closer to the centre
        p.dx += (cx - p.x) * g * (deg[i] ? 0.045 : 0.08);
        p.dy += (H / 2 - p.y) * g * 0.22;
        if (opt.timeline && nodes[i].year) p.dx += (xOfYear(nodes[i].year) - p.x) * k * 0.6;
        if (fixed.has(nodes[i].id)) continue;
        const d = Math.sqrt(p.dx * p.dx + p.dy * p.dy) || 1;
        const step = Math.min(d, temp);
        p.x += (p.dx / d) * step;
        p.y += (p.dy / d) * step;
        p.x = Math.max(pad + x0, Math.min(W - pad, p.x));
        p.y = Math.max(pad - 10, Math.min(H - pad, p.y));
      }
      temp *= 0.975;
      if (temp < 0.5) temp = 0.5;
    }
    // Overlap pass: each node is a box wide enough for its label (circle on top, label below).
    const hw = nodes.map(d => Math.max(2 * d.r, d.w || 60) / 2);
    const up = nodes.map(d => d.r);
    const down = nodes.map(d => d.r + 15);
    const isFixed = nodes.map(d => fixed.has(d.id));
    const passes = n <= 60 ? 120 : Math.max(15, Math.round(4000 / n));
    for (let pass = 0; pass < passes; pass++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        const a = P[i];
        for (let j = i + 1; j < n; j++) {
          const b = P[j];
          const ox = hw[i] + hw[j] + 6 - Math.abs(a.x - b.x);
          if (ox <= 0) continue;
          const oy = Math.min(a.y + down[i], b.y + down[j]) - Math.max(a.y - up[i], b.y - up[j]) + 4;
          if (oy <= 0) continue;
          moved = true;
          const pi = isFixed[i];
          const pj = isFixed[j];
          if (pi && pj) continue;
          const share = pi ? 0 : pj ? 1 : 0.5;
          const shareJ = 1 - share;
          // In the timeline the x position means the year, so separate vertically.
          if (opt.timeline || oy < ox) {
            const sgn = b.y >= a.y ? 1 : -1;
            a.y -= sgn * oy * share; b.y += sgn * oy * shareJ;
          } else {
            const sgn = b.x >= a.x ? 1 : -1;
            a.x -= sgn * ox * share; b.x += sgn * ox * shareJ;
          }
        }
      }
      for (let i = 0; i < n; i++) {
        if (isFixed[i]) continue;
        const p = P[i];
        p.x = Math.max(pad + x0, Math.min(W - pad, p.x));
        p.y = Math.max(pad - 14, Math.min(H - pad + 6, p.y));
      }
      if (!moved) break;
    }
    lastSig = sig;
    lastUnlinked = x0;
    return {
      positions: P.map(p => ({ x: p.x, y: p.y })),
      years: { y0, y1, xOfYear },
      unlinkedWidth: x0,
    };
  }

  function fmtCount(n) {
    if (n == null) return '';
    if (n >= 10000) return (n / 1000).toFixed(0) + 'k';
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(n);
  }
  function pad6(n) { return String(Math.max(0, Math.round(n))).padStart(7, '0'); } // sortable key

  return {
    JOURNAL_ABBR, abbrJournal, normJournal,
    decodeEntities, stripTags, plainTitle, normTitle, titleSim, cleanDOI, parseList, uniq,
    isScholarCaptcha, parseScholar, pickScholar, scholarURL,
    parseDate, ageYears, citesPerYear, composite,
    TECH_ALIASES, MAT_ALIASES, canonicalTechniques, canonicalMaterials, materialBase,
    excerpt, buildPrompt, parseAIJSON, detectTerms, formulaOf,
    rampColor, categoryColor, radiusFor, hashStr, PALETTE,
    layout, fmtCount, pad6,
  };
})();
