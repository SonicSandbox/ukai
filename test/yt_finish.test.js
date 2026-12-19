// The finish (src/yt_finish.js, CONTRACT.md v13; UKAI-WATCH-FIRST): the measure from a fake <video>'s events, the
// record across tabs and sittings, and the one send Surasura takes. What a wrong answer would cost a learner: a seek to
// the end marking a video done; 2× speed never finishing; an ad counted as watching; two tabs doubling a watch; a finish
// lost because Surasura was closed; a finish sent twice.
const test = require('node:test');
const assert = require('node:assert');
const F = require('../src/yt_finish.js');

const L = 1420; // a 23:40 video
const video = (t, src = 'a') => ({ currentTime: t, currentSrc: src, playbackRate: 1 });

// a meter driven through `steps`: [ms, on, currentTime, rate?]
function measure(steps) {
  const m = F.meter();
  for (const [ms, on, t, rate] of steps) m.mark(ms, on, Object.assign(video(t), rate ? { playbackRate: rate } : {}));
  return m.read();
}

test('Surasura checks the same rule: 90 % reached, 60 % played', () => {
  assert.strictEqual(F.REACH, 0.9); // (Surasura's FINISH_REACH / FINISH_COVERED: modules/ukai/study.py)
  assert.strictEqual(F.COVERED, 0.6);
});

test('played to 92 %: reach and covered follow the clock', () => {
  const r = measure([[0, true, 0], [1306000, false, 1306]]);
  assert.deepStrictEqual(r, { reach: 1306, covered: 1306 });
  assert.ok(F.isFinished({ length: L, sittings: { a: { from: 0, to: 1, reach: r.reach, covered: r.covered } } }));
});

test('a seek to 95 % then played to the end: reach never jumps, covered too small', () => {
  const r = measure([[0, true, 0], [60000, false, 1349], [60001, true, 1349], [131001, false, 1420]]);
  // the seek's span counts its own minute (60 s), never the jump; then 71 s to the end
  assert.ok(r.covered < 0.6 * L, JSON.stringify(r));
  assert.ok(!F.isFinished({ length: L, sittings: { a: { from: 0, to: 1, reach: r.reach, covered: r.covered } } }));
});

test('2× speed covers the video seconds: finished as at 1×', () => {
  const r = measure([[0, true, 0, 2], [655000, false, 1310, 2]]);
  assert.strictEqual(r.covered, 1310);
  assert.ok(F.isFinished({ length: L, sittings: { a: { from: 0, to: 1, reach: r.reach, covered: r.covered } } }));
});

test('a span that did not count (an ad, paused, muted) adds nothing', () => {
  const r = measure([[0, false, 0], [30000, false, 0], [30001, true, 0], [90001, false, 60]]);
  assert.deepStrictEqual(r, { reach: 60, covered: 60 });
});

test('two tabs at once take the highest; two sittings add up', () => {
  const two = { length: L, sittings: { a: { from: 0, to: 900, reach: 800, covered: 800 }, b: { from: 100, to: 900, reach: 700, covered: 700 } } };
  assert.deepStrictEqual(F.combined(two), { reach: 800, covered: 800 });
  const later = { length: L, sittings: { a: { from: 0, to: 900, reach: 710, covered: 710 }, b: { from: 5000, to: 9000, reach: 1400, covered: 690 } } };
  assert.deepStrictEqual(F.combined(later), { reach: 1400, covered: 1400 });
  assert.ok(F.isFinished(later));
});

function env(o = {}) {
  const store = {}, posts = [], logs = [];
  let t = o.t || 1e12;
  const e = {
    now: () => t, tick: (ms) => { t += ms; },
    get: async (k) => store[k], set: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); },
    followed: async (v) => (o.followed || []).includes(v),
    token: async () => ('token' in o ? o.token : 'T'),
    contract: async () => ('contract' in o ? o.contract : 13),
    post: async (_t, site, v, body) => { posts.push([site, v, body]); return e.answer; },
    answer: { status: 'ok', done: true },
    locked: (fn) => fn(), log: (ev, d) => logs.push([ev, d]), store, posts, logs,
  };
  return e;
}
const V = 'k3GuCkTa3V4';

test('a studied video finished is sent once, studied, with the rule\'s numbers', async () => {
  const e = env();
  assert.ok(await F.studied(e, 'youtube', V, '文化祭の準備'));
  assert.strictEqual(await F.stateOf(e, V), 'studied');
  assert.strictEqual(await F.progress(e, 'youtube', V, 7, e.now(), { reach: 700, covered: 700, length: L }), 'kept');
  e.tick(60000);
  assert.strictEqual(await F.progress(e, 'youtube', V, 7, e.now() - 60000, { reach: 1310, covered: 1310, length: L }), 'finished');
  assert.strictEqual(await F.stateOf(e, V), 'waiting');
  const r = await F.send(e);
  assert.deepStrictEqual(r.sent, [V]);
  const [site, v, body] = e.posts[0];
  assert.deepStrictEqual([site, v, body.studied, body.length, body.language], ['youtube', V, true, L, 'ja']);
  assert.ok(body.reach >= 0.9 && body.covered >= 0.6 * L);
  assert.strictEqual(await F.stateOf(e, V), 'done');
  assert.deepStrictEqual((await F.send(e)).sent, []); // never twice
  assert.strictEqual(await F.progress(e, 'youtube', V, 8, e.now(), { reach: 1400, covered: 1400, length: L }), 'kept'); // a rewatch: nothing
  assert.strictEqual(e.posts.length, 1);
});

test('Surasura closed: kept, sent again after a growing wait, forgotten after a week', async () => {
  const e = env();
  await F.studied(e, 'youtube', V, '');
  await F.progress(e, 'youtube', V, 1, e.now(), { reach: 1300, covered: 1300, length: L });
  e.answer = { status: 'offline' };
  assert.deepStrictEqual((await F.send(e)).kept, [V]);
  e.tick(30000);
  assert.strictEqual((await F.send(e)).kept.length, 0); // (the wait not over: nothing asked)
  e.tick(31000);
  assert.deepStrictEqual((await F.send(e)).kept, [V]);
  e.answer = { status: 'ok', done: true };
  e.tick(2 * 60000 + 1000);
  assert.deepStrictEqual((await F.send(e)).sent, [V]);
  const old = env();
  await F.studied(old, 'youtube', V, '');
  await F.progress(old, 'youtube', V, 1, old.now(), { reach: 1300, covered: 1300, length: L });
  old.answer = { status: 'busy' };
  await F.send(old);
  old.tick(F.KEEP_MS + 1);
  await F.send(old);
  assert.deepStrictEqual(old.store.ytFinish, {});
  assert.ok(old.logs.some(([ev]) => ev === 'yt-finish-forgotten'));
});

test('an older Surasura never hears it; a video neither studied nor followed keeps no record', async () => {
  const e = env({ contract: 12 });
  await F.studied(e, 'youtube', V, '');
  await F.progress(e, 'youtube', V, 1, e.now(), { reach: 1300, covered: 1300, length: L });
  await F.send(e);
  assert.strictEqual(e.posts.length, 0);
  const n = env();
  assert.strictEqual(await F.progress(n, 'youtube', V, 1, n.now(), { reach: 1300, covered: 1300, length: L }), false);
  assert.strictEqual(n.store.ytFinish, undefined);
});

test('a followed video he never studied is sent as not studied (Surasura: to Finished)', async () => {
  const e = env({ followed: [V] });
  assert.strictEqual(await F.progress(e, 'youtube', V, 1, e.now(), { reach: 1300, covered: 1300, length: L }), 'finished');
  await F.send(e);
  assert.strictEqual(e.posts[0][2].studied, false);
  assert.strictEqual(await F.wasStudied(e, V), false);
  await F.studied(e, 'youtube', V, '');
  assert.strictEqual(await F.wasStudied(e, V), true); // (the watch report's `studied`: the short watch keeps it)
});

test('a bad message keeps nothing', async () => {
  const e = env({ followed: [V] });
  for (const m of [{ reach: -1, covered: 1, length: L }, { reach: 1, covered: NaN, length: L }, null]) {
    assert.strictEqual(await F.progress(e, 'youtube', V, 1, e.now(), m), false);
  }
  assert.strictEqual(await F.progress(e, 'youtube', 'not-an-id', 1, e.now(), { reach: 1, covered: 1, length: L }), false);
});

// ---- review fixes (UKAI-WATCH-FIRST s2) ----

test('the finish is sent as it was when it finished: later sittings (50 kept) or a new length never undo it', async () => {
  const e = env();
  await F.studied(e, 'youtube', V, '');
  assert.strictEqual(await F.progress(e, 'youtube', V, 1, e.now(), { reach: 1310, covered: 1310, length: L }), 'finished');
  e.answer = { status: 'offline' };
  await F.send(e);
  for (let i = 0; i < 60; i++) { // Surasura closed, the video opened again and again for a moment: the oldest sittings go
    e.tick(60000);
    await F.progress(e, 'youtube', V, 2, e.now(), { reach: 5, covered: 5, length: i === 59 ? 600 : L });
  }
  e.answer = { status: 'ok', done: true };
  e.tick(2 * 60 * 60000);
  assert.deepStrictEqual((await F.send(e)).sent, [V]);
  const body = e.posts[e.posts.length - 1][2];
  assert.strictEqual(body.length, L);
  assert.ok(body.reach >= 0.9 && body.reach <= 1 && body.covered >= 0.6 * L, JSON.stringify(body)); // (Surasura's rule holds)
});

test('▶ pressed again while its finish waits for Surasura: the finish is kept and still sent', async () => {
  const e = env();
  await F.studied(e, 'youtube', V, '');
  await F.progress(e, 'youtube', V, 1, e.now(), { reach: 1310, covered: 1310, length: L });
  e.answer = { status: 'offline' };
  await F.send(e);
  await F.studied(e, 'youtube', V, '');
  assert.strictEqual(await F.stateOf(e, V), 'waiting');
  e.answer = { status: 'ok', done: true };
  e.tick(2 * 60000);
  assert.deepStrictEqual((await F.send(e)).sent, [V]);
  assert.strictEqual(e.posts[e.posts.length - 1][2].studied, true);
});

test('▶ pressed again while its finish is on its way: the answer lands on that finish, never on a newer record', async () => {
  const e = env();
  await F.studied(e, 'youtube', V, '');
  await F.progress(e, 'youtube', V, 1, e.now(), { reach: 1310, covered: 1310, length: L });
  e.post = async (_t, site, v, body) => { // the record replaced while the post is out (another finish, then a new start)
    e.posts.push([site, v, body]);
    const all = await e.get('ytFinish');
    all[V] = Object.assign({}, all[V], { finished: all[V].finished + 1, taken: null });
    await e.set('ytFinish', all);
    return { status: 'ok', done: true };
  };
  await F.send(e);
  assert.strictEqual(e.store.ytFinish[V].taken, null); // (the newer finish is still to send)
});

test('a finish waiting for Surasura is never pushed out by the records of many followed videos', async () => {
  const ids = Array.from({ length: F.KEPT + 5 }, (_, i) => 'v' + String(i).padStart(10, '0'));
  const e = env({ followed: ids });
  await F.studied(e, 'youtube', V, '');
  await F.progress(e, 'youtube', V, 1, e.now(), { reach: 1310, covered: 1310, length: L });
  e.answer = { status: 'offline' };
  await F.send(e);
  for (const id of ids) { e.tick(1000); await F.progress(e, 'youtube', id, 3, e.now(), { reach: 10, covered: 10, length: L }); }
  assert.ok(e.store.ytFinish[V] && e.store.ytFinish[V].finished, 'the waiting finish is kept');
  assert.ok(Object.keys(e.store.ytFinish).length <= F.KEPT);
});

test('a video studied in a Chinese library is sent with its language; none or another: Japanese', async () => {
  for (const [lang, sent] of [['zh', 'zh'], ['ja', 'ja'], [undefined, 'ja'], ['fr', 'ja']]) {
    const e = env();
    await F.studied(e, 'youtube', V, '夜市的小吃', lang);
    await F.progress(e, 'youtube', V, 1, e.now(), { reach: 1310, covered: 1310, length: L });
    await F.send(e);
    assert.strictEqual(e.posts[0][2].language, sent, String(lang));
  }
});

test('a followed video he never studied: no 🏁 line in the popup, finished or not (Surasura sends it to Finished)', async () => {
  const e = env({ followed: [V] });
  await F.progress(e, 'youtube', V, 1, e.now(), { reach: 1310, covered: 1310, length: L });
  assert.strictEqual(await F.stateOf(e, V), null);
  await F.send(e);
  assert.strictEqual(await F.stateOf(e, V), null);
});
