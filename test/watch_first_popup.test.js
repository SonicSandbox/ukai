// UKAI-WATCH-FIRST (CONTRACT.md v13): the popup's ✓ line under ▶ for a YouTube video he opened with ▶ Study this now
// (src/yt_finish.js `stateOf`: studied / waiting / done), none when his setting is off, for an older Surasura, a video
// not studied or a Netflix episode; and ▶'s press records the study with the video's title. Real words: 蜘蛛の糸's
// (Test Resources/ja).
const test = require('node:test');
const assert = require('node:assert');
const { all, hintOf, words } = require('./fakedom.js');
const { popup, YT, VID, NF, CUES, later } = require('./popuphost.js');

const JA = [['極楽', 'ゴクラク'], ['御釈迦様', 'オシャカサマ'], ['蓮池', 'ハスイケ']];
const IN = { ok: true, in_library: true, language: 'ja', pct: 88, band: 'ok', score: 'words', new: 3, new_words: JA.map((p) => p[0]),
  new_more: 0, new_list: JA, new_list_more: 0, young_words: [], young_more: 0, cards: 0, fresh: true, why: null, tier: 'now', study: true };
const HELLO = { app: 'surasura', contract: 13, languages: ['ja', 'zh'], watch_first: true };
const finishLine = (p) => all(p.els.stats).find((e) => e.className === 'line finish') || null;

test('studied, not finished: "▶ Studied · finish it → ✓ Done" under ▶ (never 🏁), what the finish does behind its ?', async () => {
  const p = popup(YT, { stats: IN, hello: HELLO, finish: 'studied' });
  await later();
  const f = finishLine(p);
  assert.ok(f, 'the ✓ line is drawn');
  assert.strictEqual(words(f), '▶ Studied · finish it → ✓ Done, cards first');
  assert.doesNotMatch(words(f), /🏁|Finished/);
  assert.match(hintOf(f), /to its end|to the end/);
  assert.match(hintOf(f), /✓ Done/);
  // under the episode line (and ▶, when shown): the last thing in the box
  const kids = p.els.stats.children;
  assert.strictEqual(kids[kids.length - 1], f);
  assert.deepStrictEqual(p.bg.filter((m) => m.type === 'ytFinishState').map((m) => m.video), [VID]);
});

test('finished and taken: "✓ Done · cards first" (never 🏁 Finished: a studied video lands in ✓ Done), its Undo in Surasura', async () => {
  const p = popup(YT, { stats: IN, hello: HELLO, finish: 'done' });
  await later();
  assert.strictEqual(words(finishLine(p)), '✓ Done · cards first');
  assert.doesNotMatch(words(finishLine(p)), /🏁|Finished/);
  assert.match(hintOf(finishLine(p)), /first in Anki/);
  assert.match(hintOf(finishLine(p)), /Undo in Surasura/);
});

test('finished while Surasura can\'t take it: "waiting for Surasura", kept a week — said even with hello unanswered', async () => {
  const p = popup(YT, { stats: IN, hello: HELLO, finish: 'waiting' });
  await later();
  assert.strictEqual(words(finishLine(p)), '⏳ ✓ Done · waiting for Surasura');
  assert.match(hintOf(finishLine(p)), /week/);
  // the stats line came from the background's keep while hello finds no Surasura: the recorded finish is still said
  const q = popup(YT, { stats: IN, hello: null, finish: 'waiting' });
  await later();
  assert.strictEqual(words(finishLine(q)), '⏳ ✓ Done · waiting for Surasura');
});

test('no ✓ line: his setting off, Surasura took it as off, an older Surasura, a video never studied', async () => {
  for (const [why, o] of [
    ['setting off', { hello: Object.assign({}, HELLO, { watch_first: false }), finish: 'studied' }],
    ['taken as off', { hello: HELLO, finish: 'off' }],
    ['contract 12', { hello: Object.assign({}, HELLO, { contract: 12, watch_first: undefined }), finish: 'studied' }],
    ['not studied', { hello: HELLO, finish: null }],
  ]) {
    const p = popup(YT, Object.assign({ stats: IN }, o));
    await later();
    assert.strictEqual(finishLine(p), null, why);
    assert.ok(words(p.els.stats.children[0]).length || p.statsLine().startsWith('✓'), why + ': the episode line is still drawn');
  }
});

test('a Netflix episode never asks for a ✓ line (YouTube only in v13)', async () => {
  const p = popup(NF, { stats: IN, hello: HELLO, finish: 'studied' });
  await later();
  assert.deepStrictEqual(p.bg.filter((m) => m.type === 'ytFinishState'), []);
  assert.strictEqual(finishLine(p), null);
});

test('a redraw replaces the line, never adds a second ✓ line', async () => {
  let n = 0;
  const p = popup(YT, { stats: () => Object.assign({}, IN, ++n === 1 ? { pending: 'counting' } : {}), hello: HELLO, finish: 'studied' });
  await later(150);
  assert.strictEqual(all(p.els.stats).filter((e) => e.className === 'line finish').length, 1);
});

test('▶ pressed on YouTube records the study with the video\'s title (its " - YouTube" left off) and its line\'s language', async () => {
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } }, hello: HELLO, study: () => [200, { ok: true, opened: true }] });
  await later();
  await p.studyYt().onclick();
  assert.deepStrictEqual(p.bg.filter((m) => m.type === 'ytStudied').map((m) => [m.site, m.video, m.title, m.language]),
    [['youtube', VID, '駅前の喫茶店', 'ja']]);  // (the score line's language: the record's, sent with its finish)
});

test('▶ not opened (Surasura said no): no study recorded', async () => {
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } }, hello: HELLO,
    study: () => [409, { kind: 'no-plan', why: 'Generate in Surasura first' }] });
  await later();
  await p.studyYt().onclick();
  assert.deepStrictEqual(p.bg.filter((m) => m.type === 'ytStudied'), []);
});
