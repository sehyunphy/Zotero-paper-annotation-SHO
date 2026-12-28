// node test/core.test.js
const fs = require('fs'); const vm = require('vm'); const assert = require('assert');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../src/core.js', 'utf8'), ctx);
const C = ctx.ShoaCore;
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('journal abbreviations', () => {
  assert.strictEqual(C.abbrJournal('Physical Review B'), 'PRB');
  assert.strictEqual(C.abbrJournal('Physical Review Letters'), 'PRL');
  assert.strictEqual(C.abbrJournal('Nature Physics'), 'Nat. Phys.');
  assert.strictEqual(C.abbrJournal('npj Quantum Materials'), 'npj QM');
  assert.strictEqual(C.abbrJournal('Science Advances'), 'Sci. Adv.');
  assert.strictEqual(C.abbrJournal('Nature Communications'), 'Nat. Commun.');
  assert.strictEqual(C.abbrJournal('Some Long Journal of Obscure Things', 'Obscure J.'), 'Obscure J.');
  assert.strictEqual(C.abbrJournal('Journal of Very Specific Ultrafast Things Quarterly'), 'JVSUTQ');
  assert.strictEqual(C.abbrJournal(''), '');
});

t('title similarity and rich text', () => {
  assert.strictEqual(C.plainTitle('Gap in Bi<sub>2</sub>Sr<sub>2</sub>CaCu<sub>2</sub>O<sub>8</sub>'), 'Gap in Bi2Sr2CaCu2O8');
  assert.ok(C.titleSim('Time- and momentum-resolved gap dynamics in Bi2Sr2CaCu2O8+δ', 'Time- and momentum-resolved gap dynamics in Bi 2 Sr 2 CaCu 2 O 8+δ') > 0.6);
  assert.ok(C.titleSim('Kink in cuprates: the role of the phonons', 'kink in cuprates the role of the phonons') > 0.99);
  assert.ok(C.titleSim('Kink in cuprates', 'Charge density waves in kagome metals') < 0.2);
});

t('DOI clean-up', () => {
  assert.strictEqual(C.cleanDOI('https://doi.org/10.1103/PhysRevB.89.115126.'), '10.1103/physrevb.89.115126');
  assert.strictEqual(C.cleanDOI('DOI: 10.1038/s41567-026-0001-2'), '10.1038/s41567-026-0001-2');
  assert.strictEqual(C.cleanDOI('none'), '');
});

t('Google Scholar parsing', () => {
  const html = `<html><body><div id="gs_res_ccl_mid">
  <div class="gs_r gs_or gs_scl" data-cid="abc" data-rp="0"><div class="gs_ri">
    <h3 class="gs_rt" ontouchstart=""><span class="gs_ctc"><span class="gs_ct1">[HTML]</span></span>
      <a id="abc" href="https://journals.aps.org/prb/abstract/10.1103/PhysRevB.89.115126">Time- and momentum-resolved gap dynamics in Bi<sub>2</sub>Sr<sub>2</sub>CaCu<sub>2</sub>O<sub>8+δ</sub></a></h3>
    <div class="gs_fl gs_flb"><a href="/scholar?cites=1234567890123&amp;as_sdt=2005&amp;sciodt=0,5&amp;hl=en">Cited by 95</a> <a href="/scholar?q=related:abc">Related articles</a></div>
  </div></div>
  <div class="gs_r gs_or gs_scl" data-cid="def"><div class="gs_ri"><h3 class="gs_rt"><a href="x">Something unrelated about graphene</a></h3>
    <div class="gs_fl"><a href="/scholar?cites=999">Cited by 3000</a></div></div></div>
  </div></body></html>`;
  const p = C.parseScholar(html);
  assert.strictEqual(p.captcha, false);
  assert.strictEqual(p.results.length, 2);
  assert.strictEqual(p.results[0].cites, 95);
  assert.strictEqual(p.results[0].cluster, '1234567890123');
  const best = C.pickScholar(p.results, 'Time- and momentum-resolved gap dynamics in Bi<sub>2</sub>Sr<sub>2</sub>CaCu<sub>2</sub>O<sub>8+δ</sub>');
  assert.ok(best && best.cites === 95);
  assert.strictEqual(C.pickScholar(p.results, 'A totally different paper title here'), null);
  // no "Cited by" link means zero citations
  const zero = C.parseScholar('<div class="gs_r gs_or gs_scl"><h3 class="gs_rt"><a href="u">Fresh paper</a></h3></div>');
  assert.strictEqual(zero.results[0].cites, 0);
  assert.strictEqual(C.parseScholar('<form id="gs_captcha_f">').captcha, true);
  assert.strictEqual(C.parseScholar('Our systems have detected unusual traffic from your computer').captcha, true);
});

t('Scholar URLs', () => {
  const u = C.scholarURL('Kink in cuprates', 'Razzoli');
  assert.ok(u.includes('as_epq=Kink%20in%20cuprates') && u.includes('as_sauthors=Razzoli') && u.includes('hl=en'));
  assert.ok(C.scholarURL('Kink').includes('q=%22Kink%22'));
});

t('metrics', () => {
  const now = Date.UTC(2026, 11, 27);
  const cpy = C.citesPerYear(95, '2018-04-27', now);
  assert.ok(cpy > 10 && cpy < 12.5, cpy);
  assert.strictEqual(C.citesPerYear(2, '2026-10-20', now), 2); // younger than a year counts as one year
  assert.strictEqual(C.citesPerYear(null, '2020'), null);
  const full = C.composite({ cpy: 11, cites: 95, venueIF: 10, ai: 8 });
  assert.ok(full.score > 40 && full.score < 90, full.score);
  const noAI = C.composite({ cpy: 11, cites: 95, venueIF: 10 });
  assert.ok(noAI.score != null && noAI.parts.ai === undefined);
  assert.strictEqual(C.composite({}).score, null);
  assert.ok(C.composite({ cpy: 200, cites: 5000, venueIF: 60, ai: 10 }).score === 100);
});

t('vocabulary', () => {
  assert.deepStrictEqual(Array.from(C.canonicalTechniques(['time-resolved ARPES', 'raman spectroscopy', 'STM', 'mev ued', 'Tr-ARPES'], ['Tr-ARPES', 'Raman', 'STM', 'MeV-UED'])), ['Tr-ARPES', 'Raman', 'STM', 'MeV-UED']);
  assert.deepStrictEqual(Array.from(C.canonicalMaterials(['bi2212-op94', 'BSCCO', 'CsV3Sb5'], ['Bi2212-OP94'])), ['Bi2212-OP94', 'Bi2212', 'CsV3Sb5']);
  assert.strictEqual(C.materialBase('Y-Bi2212-UD80'), 'bi2212');
  assert.strictEqual(C.materialBase('Bi2212-OP94'), 'bi2212');
  assert.strictEqual(C.materialBase('CsV3Sb5'), 'csv3sb5');
  assert.strictEqual(C.materialBase('YBCO'), 'ybco');
  assert.deepStrictEqual(Array.from(C.parseList('Tr-ARPES, Raman;STM\nraman,')), ['Tr-ARPES', 'Raman', 'STM']);
});

t('AI JSON parsing', () => {
  const out = C.parseAIJSON('```json\n{"pi":"Lanzara (UC Berkeley)","pi_evidence":"corresponding author","materials":["Bi2212-OP94"],"techniques":"Tr-ARPES, ARPES","importance":"8","novelty":7,"rigor":11,"reason":"r","one_line":"o"}\n```');
  assert.strictEqual(out.pi, 'Lanzara (UC Berkeley)');
  assert.deepStrictEqual(Array.from(out.techniques), ['Tr-ARPES', 'ARPES']);
  assert.strictEqual(out.importance, 8);
  assert.strictEqual(out.rigor, null);
  assert.throws(() => C.parseAIJSON('no json here'));
  const p = C.buildPrompt({ title: 'T', abstract: 'A' }, { focus: 'cuprates', vocabMaterials: ['Bi2212-OP94'], vocabTechniques: ['Tr-ARPES'] });
  assert.ok(p.user.includes('Bi2212-OP94') && p.user.includes('Tr-ARPES') && p.user.includes('cuprates') && p.system.includes('JSON'));
});

t('free detection of techniques and materials', () => {
  const V = { techniques: ['Tr-ARPES', 'ARPES', 'Raman', 'STM', 'STS', 'MeV-UED', 'UED'], materials: ['Bi2212-OP94', 'Y-Bi2212-UD80', 'CsV3Sb5'] };
  const a = C.detectTerms({ title: 'Gap dynamics in Bi<sub>2</sub>Sr<sub>2</sub>CaCu<sub>2</sub>O<sub>8+δ</sub>', abstract: 'We use trARPES.', folders: ['2. Cuprate SC', 'Bi2212', 'TrARPES'] }, V);
  assert.deepStrictEqual(Array.from(a.techniques), ['Tr-ARPES']);
  assert.deepStrictEqual(Array.from(a.materials), ['Bi2212']);
  const b = C.detectTerms({ title: 'Lattice dynamics', abstract: 'MeV ultrafast electron diffraction and time-resolved ARPES. Differences stem from STM tips.', folders: [] }, V);
  assert.deepStrictEqual(Array.from(b.techniques), ['MeV-UED', 'Tr-ARPES', 'STM']); // no ARPES/UED duplicates, no STEM from "stem"
  const c = C.detectTerms({ title: 'BCS theory of SC in 1T-TaS2', abstract: '', folders: ['B1g', 'MgB2', 'Hg1223', 'FeSe/STO', 'Neutron Scattering', 'Kondo theory'] }, V);
  assert.deepStrictEqual(Array.from(c.materials).sort(), ['1T-TaS2', 'FeSe', 'Hg1223', 'MgB2']);
  assert.deepStrictEqual(Array.from(c.techniques), ['Neutron']);
  assert.strictEqual(C.formulaOf('CsV3Sb5'), 'CsV3Sb5');
  assert.strictEqual(C.formulaOf('ARPES'), '');
  assert.strictEqual(C.formulaOf('In'), '');
  assert.strictEqual(C.formulaOf('CuO2'), '');
  assert.ok(C.buildPrompt({ title: 'T', folders: 'Bi2212 > TrARPES' }, {}).user.includes('Bi2212 > TrARPES'));
});

t('excerpt keeps head and PI clues', () => {
  const body = 'Intro. '.repeat(3000) + ' Author contributions: Z.-X.S. supervised the project. ' + 'tail '.repeat(2000);
  const e = C.excerpt(body, 6000);
  assert.ok(e.length < 8000 && /supervised the project/.test(e));
});

t('colors', () => {
  assert.strictEqual(C.rampColor(0), '#5a1a73');
  assert.strictEqual(C.rampColor(1), '#f5d74a');
  assert.ok(/^#[0-9a-f]{6}$/.test(C.rampColor(0.37)));
  assert.strictEqual(C.categoryColor('Tr-ARPES', new Map([['Tr-ARPES', 0]])), C.PALETTE[0]);
  assert.ok(C.radiusFor(0) === 5 && C.radiusFor(1000) > 19 && C.radiusFor(1e9) === 30);
});

t('layout stays in bounds, is deterministic, and respects timeline', () => {
  const nodes = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, r: 5 + (i % 5) * 3, year: 2010 + (i % 15) }));
  const edges = Array.from({ length: 30 }, (_, i) => ({ s: i, t: (i * 7 + 3) % 40 })).filter(e => e.s !== e.t);
  const a = C.layout(nodes, edges, { width: 900, height: 260 });
  const b = C.layout(nodes, edges, { width: 900, height: 260 });
  assert.deepStrictEqual(a.positions, b.positions);
  for (const p of a.positions) assert.ok(p.x >= 0 && p.x <= 900 && p.y >= 0 && p.y <= 260 && isFinite(p.x) && isFinite(p.y));
  const tl = C.layout(nodes, edges, { width: 900, height: 260, timeline: true });
  const old = tl.positions.filter((p, i) => nodes[i].year === 2010).map(p => p.x);
  const recent = tl.positions.filter((p, i) => nodes[i].year === 2024).map(p => p.x);
  assert.ok(Math.max(...old) < Math.min(...recent), 'older papers sit left of newer ones');
  const t0 = Date.now(); C.layout(Array.from({ length: 150 }, (_, i) => ({ id: i, r: 8 })), [], { width: 1200, height: 300 });
  assert.ok(Date.now() - t0 < 1500, 'layout of 150 nodes is fast');
  // warm start barely moves settled nodes
  const prev = new Map(a.positions.map((p, i) => [nodes[i].id, p]));
  const w = C.layout(nodes, edges, { width: 900, height: 260, prev, warm: true });
  const drift = w.positions.reduce((s, p, i) => s + Math.hypot(p.x - a.positions[i].x, p.y - a.positions[i].y), 0) / nodes.length;
  assert.ok(drift < 60, 'warm drift ' + drift.toFixed(1));
  // nothing structural changed and every node is placed: positions come back unchanged, instantly
  const placed = new Map(w.positions.map((p, i) => [nodes[i].id, p]));
  const t1 = Date.now(); const again = C.layout(nodes, edges, { width: 900, height: 260, prev: placed });
  assert.ok(Date.now() - t1 < 20 && again.positions.every((p, i) => p.x === w.positions[i].x && p.y === w.positions[i].y), 'unchanged graph reuses positions');
  const more = C.layout(nodes, edges.concat([{ s: 0, t: 39 }]), { width: 900, height: 260, prev: placed, warm: true });
  assert.ok(more.positions.some((p, i) => p.x !== w.positions[i].x || p.y !== w.positions[i].y), 'a new citation link re-runs the layout');
});
console.log('\n' + n + ' core tests passed');
