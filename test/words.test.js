// UKAI-POPUP: the words behind a line's *N new ›*. The popup sizes to its content and a hover bubble is drawn inside
// it, so the ? that listed the words was cut off. Now a press on *N new ›* grows the popup in place with the list —
// real content — each word with its reading, in the line's order; a second press or Esc folds it; open or folded is
// kept (chrome.storage.local, this browser only). Both lines: the episode line (a video in Surasura) and the score
// (one not in it). Real words: 蜘蛛の糸's (Test Resources/ja expected_output.csv, Unidic readings) and the night
// market's (Test Resources/zh).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const S = require('../src/stats.js');
const { all, hintOf, makeDom, loadHint } = require('./fakedom.js');
const { popup, FIG, YT, later } = require('./popuphost.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const JA = [['極楽', 'ゴクラク'], ['御釈迦様', 'オシャカサマ'], ['血の池', 'チノイケ'], ['蓮池', 'ハスイケ'], ['ごちそうさま', 'ゴチソウサマ'],
  ['上手', 'ジョウズ'], ['友達', 'トモダチ'], ['カフェラテ', 'カフェラテ'], ['到頭', 'トウトウ'], ['手繰る', 'タグル'], ['下りる', 'オリル'],
  ['絶え間無い', 'タエマナイ'], ['針の山', 'ハリノヤマ'], ['日本語', 'ニホンゴ'], ['家庭教師', 'カテイキョウシ'], ['お寺', 'オテラ'], ['門', 'モン']];
const ZH = ['夜市', '小吃', '排队', '老板', '便宜', '热闹'];
// a video in Surasura: 92% known, 17 new (Sonic's screenshot), every word with its reading
const IN = { ok: true, in_library: true, language: 'ja', pct: 92, band: 'ok', score: 'words', new: 17,
  new_words: JA.slice(0, 10).map((p) => p[0]), new_more: 7, new_list: JA, new_list_more: 0,
  young_words: [], young_more: 0, cards: 0, fresh: true, why: null };

const listOf = (p) => p.els.stats.children.find((c) => c.className === 'words');
const pressOf = (p) => all(p.els.stats).find((e) => e.tagName === 'button' && e.className === 'fold');
// the list's rows: [word, reading shown] (the reading '' when none is shown), and its "+N more"
const rows = (box) => all(box).filter((e) => e.tagName === 'li' && e.className !== 'more')
  .map((li) => [li.children[0].textContent, li.children[1] ? li.children[1].textContent : '']);
const more = (box) => { const m = all(box).find((e) => e.tagName === 'li' && e.className === 'more'); return m ? m.textContent : null; };

test('folded by default: the line reads as today, *17 new ›* a press, the words not shown', async () => {
  const p = popup(YT, { stats: IN });
  await later();
  assert.strictEqual(p.statsLine(), '✓ 92% known · 17 new ›');
  const b = pressOf(p);
  assert.strictEqual(b.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(b.getAttribute('aria-controls'), listOf(p).id);
  assert.strictEqual(listOf(p).hidden, true);
  assert.ok(!hintOf(p.els.stats.children[0]).includes('極楽'), 'the ? keeps its one line: the words are in the fold');
});

test('a press grows the popup with every word, its reading in hiragana beside it (none for a kana word), in the line\'s order', async () => {
  const p = popup(YT, { stats: IN });
  await later();
  pressOf(p).onclick();
  await later();
  const box = listOf(p);
  assert.strictEqual(box.hidden, false);
  assert.strictEqual(pressOf(p).getAttribute('aria-expanded'), 'true');
  assert.deepStrictEqual(rows(box).slice(0, 5), [['極楽', 'ごくらく'], ['御釈迦様', 'おしゃかさま'], ['血の池', 'ちのいけ'], ['蓮池', 'はすいけ'], ['ごちそうさま', '']]);
  assert.deepStrictEqual(rows(box)[7], ['カフェラテ', ''], 'a katakana word read as written: no reading');
  assert.strictEqual(rows(box).length, 17);
  assert.strictEqual(more(box), null);
  assert.strictEqual(p.local.wordsOpen, true, 'kept: open');
  assert.strictEqual(box.tabIndex, 0, 'its box scrolls by keyboard too');
  assert.strictEqual(box.lang, 'ja');
});

test('Esc folds it (and keeps the popup open: the key is taken), focus back on the press; a second Esc is the browser\'s', async () => {
  const p = popup(YT, { stats: IN });
  await later();
  pressOf(p).onclick();
  listOf(p).focus();
  const ev = p.document.fire('keydown', { key: 'Escape' });
  await later();
  assert.strictEqual(listOf(p).hidden, true);
  assert.strictEqual(ev.defaultPrevented, true);
  assert.strictEqual(p.document.activeElement, pressOf(p));
  assert.strictEqual(p.local.wordsOpen, false, 'kept: folded');
  assert.strictEqual(p.document.fire('keydown', { key: 'Escape' }).defaultPrevented, false, 'folded: Esc closes the popup as before');
  pressOf(p).onclick();
  pressOf(p).onclick();
  assert.strictEqual(listOf(p).hidden, true, 'a second press folds it');
});

test('remembered: open last time, the next popup opens with the words shown', async () => {
  const p = popup(YT, { stats: IN, store: { wordsOpen: true } });
  await later();
  assert.strictEqual(listOf(p).hidden, false);
  assert.strictEqual(pressOf(p).getAttribute('aria-expanded'), 'true');
  const q = popup(YT, { stats: IN, store: { wordsOpen: false } });
  await later();
  assert.strictEqual(listOf(q).hidden, true);
});

test('a press before the kept state is read wins (the read never undoes it)', () => {
  const { document } = makeDom();
  let release;
  const gate = new Promise((r) => { release = r; });
  const local = { wordsOpen: false };
  const ctx = { document, self: null, chrome: { storage: { local: {
    get: async (k) => { const was = local[k]; await gate; return { [k]: was }; }, set: async (v) => { Object.assign(local, v); } } } } };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('popup/words.js'), ctx, { filename: 'words.js' });
  const f = ctx.UkaiWords.make(S.parts(IN).lists, '17 new', 'ja');
  f.button.onclick();
  release();
  return ctx.UkaiWords.ready.then(() => {
    assert.strictEqual(f.list.hidden, false, 'still open');
    assert.strictEqual(local.wordsOpen, true);
  });
});

test('0 new: no press, no list (the line as today)', async () => {
  const p = popup(YT, { stats: Object.assign({}, IN, { pct: 100, new: 0, new_words: [], new_more: 0, new_list: [] }) });
  await later();
  assert.strictEqual(p.statsLine(), '✓ 100% known · 0 new');
  assert.strictEqual(pressOf(p), undefined);
  assert.strictEqual(listOf(p), undefined);
});

test('200 new and more: the list holds Surasura\'s 200, then "+37 more", and scrolls inside a bounded box', async () => {
  const many = Array.from({ length: 200 }, (_, i) => JA[i % JA.length].map((x) => x + (i >= JA.length ? i : '')));
  const p = popup(YT, { stats: Object.assign({}, IN, { new: 237, new_more: 227, new_list: many, new_list_more: 37 }), store: { wordsOpen: true } });
  await later();
  assert.strictEqual(p.statsLine(), '✓ 92% known · 237 new ›');
  assert.strictEqual(rows(listOf(p)).length, 200);
  assert.strictEqual(more(listOf(p)), '+37 more');
  const css = read('popup/popup.html');
  const rule = css.match(/#stats \.words\s*\{([^}]*)\}/);
  assert.ok(rule && /max-height:\s*\d+px/.test(rule[1]) && /overflow-y:\s*auto/.test(rule[1]), 'bounded and scrolling');
  assert.ok(Number(rule[1].match(/max-height:\s*(\d+)px/)[1]) <= 320, 'well inside the popup\'s 600');
});

test('Chinese words: listed as they are (the plan keys no reading for them)', async () => {
  const p = popup(YT, { stats: Object.assign({}, IN, { language: 'zh', new: 6, new_words: ZH, new_more: 0, new_list: ZH.map((w) => [w, '']) }), store: { wordsOpen: true } });
  await later();
  assert.deepStrictEqual(rows(listOf(p)), ZH.map((w) => [w, '']));
  assert.strictEqual(listOf(p).lang, 'zh', 'the browser draws them in Chinese glyphs, not Japanese ones');
});

test('an older Surasura (no new_list): its ten words, no readings, then "+7 more"', async () => {
  const old = Object.assign({}, IN);
  delete old.new_list;
  delete old.new_list_more;
  const p = popup(YT, { stats: old, store: { wordsOpen: true } });
  await later();
  assert.deepStrictEqual(rows(listOf(p)).map((r) => r[0]), JA.slice(0, 10).map((x) => x[0]));
  assert.ok(rows(listOf(p)).every((r) => r[1] === ''));
  assert.strictEqual(more(listOf(p)), '+7 more');
});

test('young words too: the list says which is which', async () => {
  const p = popup(YT, { stats: Object.assign({}, IN, { young_words: ['友達', '上手'], young_more: 0 }), store: { wordsOpen: true } });
  await later();
  const heads = all(listOf(p)).filter((e) => e.className === 'head').map((e) => e.textContent);
  assert.deepStrictEqual(heads, ['🆕 New', '🌱 Young']);
  assert.deepStrictEqual(rows(listOf(p)).slice(-2), [['友達', ''], ['上手', '']]);
});

test('the score (a video not in Surasura): *~23 new ›* opens the same list', async () => {
  const fig = Object.assign({}, FIG, { new: 17, new_more: 7, new_words: JA.slice(0, 10).map((x) => x[0]), new_list: JA, new_list_more: 0 });
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: [[1, 2, '極楽の蓮池のふちを']] } }, score: () => [200, fig] });
  await later();
  assert.strictEqual(p.statsLine(), '📊 ~17 new › · 91% known');
  assert.ok(!hintOf(p.els.stats.children[0]).includes('極楽'), 'the words left the ?');
  pressOf(p).onclick();
  assert.deepStrictEqual(rows(listOf(p))[0], ['極楽', 'ごくらく']);
});

test('the parts: lists only for counted words; the ? one line', () => {
  const P = S.parts(IN);
  assert.deepStrictEqual([P.newBit, P.lists.length, P.lists[0].words.length], ['17 new', 1, 17]);
  assert.ok(!P.hint.includes('\n'), P.hint);
  const pending = S.parts(Object.assign({}, IN, { new: null, new_list: [], new_words: [], pending: 'counting' }));
  assert.deepStrictEqual(pending.lists, []);
  const arrival = S.parts(Object.assign({}, IN, { arrival: true, new: 48, new_words: [], new_list: [] }));
  assert.deepStrictEqual(arrival.lists, [], 'its words show once it has a place');
  assert.match(arrival.hint, /48 if you start it next/);
});

test('the popup\'s CSS: the press is plain text, not a first button\'s accent; the ›\'s turn stops under reduced motion', () => {
  const css = read('popup/popup.html');
  assert.match(css, /#stats button\.fold\s*\{[^}]*background:\s*none/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.fold \.chev\s*\{[^}]*transition:\s*none/);
  const html = read('popup/popup.html');
  assert.ok(html.indexOf('src="words.js"') > -1 && html.indexOf('src="words.js"') < html.indexOf('src="score.js"'), 'loaded before the lines that use it');
});

test('the ? bubble: when it would end below the popup, the page grows to hold it, and shrinks back when it hides', () => {
  const { document } = makeDom();
  const ctx = { document, self: null, addEventListener: () => {}, setTimeout, clearTimeout, Date };
  ctx.self = ctx;
  vm.createContext(ctx);
  loadHint(ctx);
  document.documentElement.clientWidth = 360;
  document.documentElement.scrollHeight = 96; // the popup today: its brand and one line
  const q = ctx.UkaiHint.mark('Surasura\'s figures for it, as its row shows them.');
  q.getBoundingClientRect = () => ({ left: 300, top: 8, width: 16, height: 16, bottom: 24 }); // near the top: shown below
  q.matches = () => true;
  const make = document.createElement;
  document.createElement = (t) => { const e = make(t); e.getBoundingClientRect = () => ({ width: 280, height: 90 }); return e; };
  document.fire('focusin', { target: Object.assign(q, { closest: () => q }) });
  const bubble = document.body.children.find((c) => c.className === 'hint-bubble');
  assert.strictEqual(bubble.hidden, false);
  assert.strictEqual(bubble.style.top, '30px');
  assert.strictEqual(document.body.style.minHeight, '126px', 'its bottom + 6 px: the browser grows the popup to it');
  // to another ? straight away: measured afresh (never against the room the last bubble made)
  const low = ctx.UkaiHint.mark('Ukai asks again when you open it with Surasura running.');
  low.getBoundingClientRect = () => ({ left: 20, top: -2, width: 16, height: 16, bottom: 14 }); // its bubble ends at 110:
  // past the page (96), inside the room the last one made (126)
  low.matches = () => true;
  Object.defineProperty(document.documentElement, 'scrollHeight', { get: () => (document.body.style.minHeight ? 126 : 96), configurable: true });
  document.fire('focusin', { target: Object.assign(low, { closest: () => low }) });
  assert.strictEqual(document.body.style.minHeight, '116px', '14 + 6 + 90 + 6');
  document.fire('keydown', { key: 'Escape' });
  assert.strictEqual(document.body.style.minHeight, '');
});
