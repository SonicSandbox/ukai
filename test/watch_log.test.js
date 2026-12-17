// Watch time (src/watch_log.js; CONTRACT.md v5 § POST /v1/watch-log): the meter over the video's own events, the
// background's sessions and their one report, the call, and the Netflix / Disney+ page's part (src/content.js).
//
// What a wrong answer would cost a learner: Ukai pinging or waking while he watches (Sonic: "extremely efficient");
// a paused or muted hour counted as immersion; his English shows logged; watch time kept before he paired Ukai; a
// Surasura that is down losing it, or a Surasura that is down for days making Ukai retry every minute; the same
// session counted twice.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const L = require('../src/watch_log.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const T0 = Date.UTC(2026, 11, 15, 12, 0, 0);
const YT = '3QQAOfnEcJg'; // 【ゆっくり解説】… (the Y1 probe's)

// ---- the meter ----
function vid(o) { return Object.assign({ paused: false, ended: false, seeking: false, readyState: 4, muted: false, volume: 1, currentTime: 0, currentSrc: 'blob:a', playbackRate: 1 }, o); }

test('the meter counts only spans the video counted, from the moments its events came', () => {
  const v = vid();
  const m = L.meter();
  m.mark(0, true, v);
  v.currentTime = 10; v.paused = true;
  m.mark(10000, L.counting(v, false), v); // paused: 10 s
  m.mark(500000, L.counting(v, false), v); // paused a long while: nothing
  v.paused = false;
  m.mark(500000, true, v);
  v.currentTime = 30; v.playbackRate = 2; // twice as fast: 20 s of video in 10 s
  assert.strictEqual(m.take(510000, true, v), 20, 'what he spent: 10 + 10');
  assert.strictEqual(m.take(510000, true, v), 0, 'handed over: nothing owed');
});

test('counting: paused, ended, seeking, buffering, muted, volume 0 or an ad never count', () => {
  assert.strictEqual(L.counting(vid(), false), true);
  for (const o of [{ paused: true }, { ended: true }, { seeking: true }, { readyState: 2 }, { muted: true }, { volume: 0 }]) {
    assert.strictEqual(L.counting(vid(o), false), false, JSON.stringify(o));
  }
  assert.strictEqual(L.counting(vid(), true), false, 'an ad');
  assert.strictEqual(L.counting(null, false), false);
});

// ---- the background's sessions (a fake env) ----
function env({ token = 'T', post = () => ({ status: 'ok' }) } = {}) {
  const local = {};
  const posts = [];
  let now = T0;
  let chain = Promise.resolve();
  return {
    local, posts,
    tick: (ms) => { now += ms; },
    now: () => now,
    get: async (k) => (k in local ? JSON.parse(JSON.stringify(local[k])) : undefined),
    set: async (k, v) => { local[k] = JSON.parse(JSON.stringify(v)); },
    token: async () => (typeof token === 'function' ? token() : token),
    post: async (t, sessions) => { posts.push(JSON.parse(JSON.stringify(sessions))); return post(sessions); },
    locked: (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; },
  };
}
const s = (o) => Object.assign({ site: 'youtube', video: YT, language: 'ja', start: T0 - 600000, seconds: 0, done: false }, o);

test('a session\'s words add up; it ends on its page\'s last word and goes in one report', async () => {
  const e = env();
  assert.strictEqual(await L.played(e, s({ seconds: 240 }), 7), true); // the tab hid
  assert.strictEqual(await L.played(e, s({ seconds: 72.5, done: true }), 7), true); // he left
  assert.deepStrictEqual(await L.flush(e), { sent: 1, kept: 0 });
  assert.deepStrictEqual(e.posts, [[{ site: 'youtube', video: YT, language: 'ja', start: T0 - 600000, seconds: 312.5 }]]);
  assert.deepStrictEqual(await L.flush(e), { sent: 0, kept: 0 }, 'nothing left: nothing sent');
  assert.strictEqual(e.posts.length, 1);
});

test('nothing is kept while Ukai isn\'t paired; a glance, another language, a broken word are never kept', async () => {
  const unpaired = env({ token: null });
  assert.strictEqual(await L.played(unpaired, s({ seconds: 600, done: true }), 7), false);
  assert.strictEqual(unpaired.local.watchLog, undefined);
  const e = env();
  await L.played(e, s({ seconds: L.MIN_SECONDS - 1, done: true }), 7);
  for (const bad of [s({ language: 'en', seconds: 600 }), s({ site: 'vimeo' }), s({ video: '../x' }), s({ site: 'netflix', video: YT }),
    s({ seconds: -1 }), s({ seconds: NaN }), s({ start: 'x' }), null]) {
    assert.strictEqual(await L.played(e, bad, 7), false, JSON.stringify(bad));
  }
  assert.deepStrictEqual(await L.flush(e), { sent: 0, kept: 0 });
  assert.deepStrictEqual(e.posts, []);
});

test('a tab closed unheard ends its sessions; one quiet for hours ends at the next look', async () => {
  const e = env();
  await L.played(e, s({ seconds: 120 }), 7);
  await L.played(e, s({ site: 'netflix', video: '81234567', seconds: 1400 }), 9);
  assert.strictEqual(await L.tabGone(e, 7), true);
  assert.strictEqual(await L.tabGone(e, 8), false);
  assert.deepStrictEqual((await L.flush(e)).sent, 1);
  e.tick(L.STALE_MS + 1);
  assert.deepStrictEqual((await L.flush(e)).sent, 1);
  assert.deepStrictEqual(e.posts.map((p) => p.map((x) => x.video)), [[YT], ['81234567']]);
});

test('Surasura down: the report waits 1, 2, 4 … minutes, never more than an hour, a week at most; an older Surasura lets it go', async () => {
  let answer = { status: 'offline' };
  const e = env({ post: () => answer });
  await L.played(e, s({ seconds: 300, done: true }), 7);
  assert.deepStrictEqual(await L.flush(e), { sent: 0, kept: 1 });
  const waits = [];
  for (let i = 0; i < 9; i++) {
    const before = e.posts.length;
    e.tick(30 * 1000);
    await L.flush(e); // the minute's look, every 30 s here: asks only once its wait is out
    let waited = 30 * 1000;
    while (e.posts.length === before) { e.tick(30 * 1000); waited += 30 * 1000; await L.flush(e); }
    waits.push(waited / 60000);
  }
  assert.deepStrictEqual(waits, [1, 2, 4, 8, 16, 32, 60, 60, 60]);
  answer = { status: 'rejected', why: 'HTTP 404' };
  e.tick(L.RETRY_MAX);
  assert.deepStrictEqual(await L.flush(e), { sent: 1, kept: 0 });
  assert.deepStrictEqual(e.local.watchLog.done, []);
  // a week unsent: let go
  const old = env({ post: () => ({ status: 'busy' }) });
  await L.played(old, s({ seconds: 300, done: true }), 7);
  old.tick(L.KEEP_MS + 1);
  assert.deepStrictEqual(await L.flush(old), { sent: 0, kept: 0 });
  assert.deepStrictEqual(old.posts, []);
});

test('many sessions: one report carries up to a hundred; the oldest go past the cap', async () => {
  const e = env();
  for (let i = 0; i < L.BATCH + 5; i++) await L.played(e, s({ start: T0 - 1e6 + i * 1000, seconds: 60, done: true }), 7);
  await L.flush(e);
  await L.flush(e);
  assert.deepStrictEqual(e.posts.map((p) => p.length), [L.BATCH, 5]);
  const full = env({ post: () => ({ status: 'busy' }) });
  for (let i = 0; i < L.KEPT + 3; i++) await L.played(full, s({ start: T0 - 1e7 + i * 1000, seconds: 60, done: true }), 7);
  assert.strictEqual(full.local.watchLog.done.length, L.KEPT);
  assert.strictEqual(full.local.watchLog.done[0].start, T0 - 1e7 + 3000);
});

// ---- the call ----
test('the report\'s call: taken, busy, an older Surasura, not running', async () => {
  const D = require('../src/delivery.js');
  const sessions = [{ site: 'youtube', video: YT, language: 'ja', start: T0, seconds: 312.5 }];
  const net = (h) => {
    const asked = [];
    const f = async (url, opts) => {
      asked.push({ url, body: opts && opts.body ? JSON.parse(opts.body) : undefined });
      const p = url.replace(/^http:\/\/127\.0\.0\.1:\d+/, '');
      if (p === '/v1/hello') return { ok: true, status: 200, json: async () => ({ app: 'surasura', contract: 5 }) };
      if (p !== '/v1/watch-log' || !h) throw new TypeError('Failed to fetch');
      const [status, body] = h();
      return { ok: status === 200, status, json: async () => body };
    };
    f.asked = asked;
    return f;
  };
  for (const [h, want] of [[() => [200, { ok: true, kept: 1 }], { status: 'ok', kept: 1 }], [() => [503, { ok: false }], { status: 'busy' }],
    [() => [404, { ok: false }], { status: 'rejected', why: 'HTTP 404' }]]) {
    await D.keepPort(null);
    const f = net(h);
    assert.deepStrictEqual(await D.postWatchLog('T', sessions, f), want);
    assert.deepStrictEqual(f.asked.at(-1).body, { schema: 1, sessions });
  }
  await D.keepPort(null);
  assert.deepStrictEqual(await D.postWatchLog('T', sessions, async () => { throw new TypeError('Failed to fetch'); }), { status: 'offline' });
});

// ---- the Netflix / Disney+ page (src/content.js) ----
function netflix({ href = 'https://www.netflix.com/watch/81234567', site = 'netflix', noTimers = true } = {}) {
  const sent = [], posted = [], doc = {}, win = {};
  const timers = { interval: [], timeout: 0 };
  let now = T0;
  const video = vid({ videoWidth: 1920, videoHeight: 1080, paused: true });
  const location = { href, hostname: new URL(href).hostname };
  const window = {
    postMessage: (data) => posted.push(JSON.parse(JSON.stringify(data))),
    addEventListener: (n, f) => { (win[n] = win[n] || []).push(f); },
  };
  const document = {
    title: 'Netflix', visibilityState: 'visible',
    querySelector: () => null, querySelectorAll: (q) => (q === 'video' ? [video] : []),
    addEventListener: (n, f) => { (doc[n] = doc[n] || []).push(f); },
  };
  const ctx = vm.createContext({
    window, document, location, JSON, Object, Array, Set, Map, Promise, String, Number, Math, URL, console: { log() {}, warn() {} },
    Date: { now: () => now },
    setInterval: (f, ms) => { timers.interval.push(ms); return 1; },
    setTimeout: () => { if (noTimers) throw new Error('a timer for watch time'); timers.timeout++; return 1; }, clearTimeout: () => {},
    chrome: { runtime: { onMessage: { addListener() {} }, sendMessage: async (m) => { sent.push(JSON.parse(JSON.stringify(m))); return { ok: true }; } } },
  });
  ctx.self = ctx;
  for (const f of ['src/parsers.js', `src/sites/${site}.js`, 'src/watch_log.js', 'src/content.js']) vm.runInContext(read(f), ctx, { filename: f });
  return {
    video, sent, posted, timers, document, location,
    media: (n, t, ct) => { now = T0 + t * 1000; if (ct !== undefined) video.currentTime = ct; (doc[n] || []).forEach((f) => f({ type: n, target: video })); },
    fire: (n) => (doc[n] || []).forEach((f) => f({})),
    winFire: (n, ev) => (win[n] || []).forEach((f) => f(Object.assign({ source: window }, ev))),
    hook: (data) => (win.message || []).forEach((f) => f({ source: window, data })),
  };
}
const watched = (p) => p.sent.filter((m) => m.type === 'watched');
const TTML = read('test/fixtures/sample.ttml');

test('Netflix: an episode with a Japanese subtitle is told once he leaves, its seconds from the video\'s events; no timer', () => {
  const p = netflix();
  p.video.paused = false;
  p.media('playing', 0, 0);
  assert.deepStrictEqual(p.posted.filter((m) => m.op === 'audio').length, 1, 'its audio asked once, no wait');
  p.hook({ source: 'surasura-hook', kind: 'text', url: 'https://ipv4-c001.nflxvideo.net/?o=1&v=5&e=ja', body: TTML, format: 'ttml' });
  p.video.paused = true;
  p.media('pause', 1500, 1500);
  p.video.paused = false;
  p.media('playing', 1600, 1500);
  p.winFire('pagehide');
  assert.deepStrictEqual(watched(p), [{ type: 'watched', site: 'netflix', video: '81234567', language: 'ja', start: T0, seconds: 1500, ended: false, done: true }]);
  assert.deepStrictEqual(p.timers, { interval: [2000], timeout: 0 }, 'only the title\'s look Ukai already had');
});

test('Netflix: Japanese audio as its player says counts with no Japanese subtitle; an English-only episode is never told', () => {
  const p = netflix();
  p.video.paused = false;
  p.media('playing', 0, 0);
  const ask = p.posted.find((m) => m.op === 'audio');
  p.hook({ source: 'surasura-reply', id: ask.id, result: 'ja-JP' });
  p.video.paused = true;
  p.media('pause', 600, 600);
  p.winFire('pagehide');
  assert.deepStrictEqual(watched(p).map((m) => m.seconds), [600]);
  const en = netflix();
  en.video.paused = false;
  en.media('playing', 0, 0);
  en.hook({ source: 'surasura-reply', id: en.posted.find((m) => m.op === 'audio').id, result: 'en' });
  en.video.paused = true;
  en.media('pause', 600, 600);
  en.document.visibilityState = 'hidden';
  en.fire('visibilitychange');
  en.winFire('pagehide');
  assert.deepStrictEqual(watched(en), []);
});

test('Netflix: the next episode in the same page ends the last one\'s session; Disney+ asks its player nothing', () => {
  const p = netflix();
  p.video.paused = false;
  p.media('playing', 0, 0);
  p.hook({ source: 'surasura-reply', id: p.posted.find((m) => m.op === 'audio').id, result: 'ja' });
  p.location.href = 'https://www.netflix.com/watch/81234568';
  p.video.currentSrc = 'blob:b';
  p.media('emptied', 1440, 0);
  p.media('playing', 1445, 0);
  assert.deepStrictEqual(watched(p).map((m) => [m.video, m.seconds, m.done]), [['81234567', 1440, true]]);
  assert.strictEqual(p.posted.filter((m) => m.op === 'audio').length, 2, 'the new episode\'s audio asked');
  const d = netflix({ href: 'https://www.disneyplus.com/play/0f6d2e2a-6a4b-4c1e-9d8e-3b5a7c9e1f20', site: 'disneyplus' });
  d.video.paused = false;
  d.media('playing', 0, 0);
  assert.deepStrictEqual(d.posted, []);
});

// ---- UKAI-YT-AUTO-3b: the review's fixes ----
test('a speed change closes the span at the old speed: 30 min at 1x then 30 min at 2x is an hour', () => {
  assert.ok(L.EVENTS.includes('ratechange'), 'the video\'s own rate change is one of its events');
  const v = vid();
  const m = L.meter();
  m.mark(0, true, v);
  v.currentTime = 1800; v.playbackRate = 2;
  m.mark(1800000, true, v); // ratechange
  v.currentTime = 1800 + 3600;
  assert.strictEqual(m.take(3600000, false, v), 3600);
  const slow = vid({ playbackRate: 0.5 }); // half speed: 300 s of video in 600 s of his time
  const n = L.meter();
  n.mark(0, true, slow);
  slow.currentTime = 300;
  assert.strictEqual(n.take(600000, false, slow), 600, 'the span measured at its own speed');
});

test('Netflix: seconds played before its language is known wait for it, never thrown away at a hide', () => {
  const p = netflix();
  p.video.paused = false;
  p.media('playing', 0, 0);
  p.media('pause', 300, 300); // (still playing a moment: a pause event with paused false)
  p.document.visibilityState = 'hidden';
  p.fire('visibilitychange'); // hidden before the player's audio answer
  assert.deepStrictEqual(watched(p), []);
  p.hook({ source: 'surasura-reply', id: p.posted.find((m) => m.op === 'audio').id, result: 'ja-JP' });
  p.video.paused = true;
  p.media('pause', 600, 600);
  p.winFire('pagehide');
  assert.deepStrictEqual(watched(p).map((m) => m.seconds), [600]);
});

test('a word after its session ended (the tab\'s last word late, a pause past hours) is a next part, never over the first', async () => {
  const e = env();
  await L.played(e, s({ seconds: 2400 }), 7);
  await L.tabGone(e, 7); // closed before the page's own last word landed
  await L.played(e, s({ seconds: 60, done: true }), 7);
  assert.deepStrictEqual((await L.flush(e)).sent, 2);
  const [sent] = e.posts;
  assert.deepStrictEqual(sent.map((x) => [x.start - (T0 - 600000), x.seconds]), [[0, 2400], [1, 60]],
    'two rows for Surasura (site, video, start): the second a millisecond later');
  await L.played(e, s({ seconds: 30, done: true }), 7); // and a third, after the report took the first two
  assert.deepStrictEqual((await L.flush(e)).sent, 1);
  assert.strictEqual(e.posts[1][0].start - (T0 - 600000), 2);
});

test('Chrome started afresh: the sessions open before end and go at the next look', async () => {
  const e = env();
  await L.played(e, s({ seconds: 500 }), 7);
  assert.strictEqual(await L.restarted(e), true);
  assert.strictEqual(await L.restarted(e), false, 'nothing open: nothing written');
  assert.deepStrictEqual((await L.flush(e)).sent, 1);
});

test('the minute\'s look reads nothing once the log is empty (no storage read while he watches nothing)', async () => {
  const e = env();
  await L.played(e, s({ seconds: 100, done: true }), 7);
  await L.flush(e);
  let reads = 0;
  const get = e.get;
  e.get = async (k) => { reads++; return get(k); };
  await L.flush(e);
  await L.flush(e);
  assert.strictEqual(reads, 1, 'one look finds it empty; the next ones read nothing');
  await L.played(e, s({ start: T0, seconds: 50, done: true }), 7);
  assert.deepStrictEqual((await L.flush(e)).sent, 1, 'a new session: looked at again');
});

test('the events the meter listens to: the video\'s own state changes only, never a per-tick one', () => {
  const allowed = new Set(['play', 'playing', 'pause', 'ended', 'seeking', 'seeked', 'waiting', 'ratechange', 'volumechange', 'emptied']);
  for (const n of L.EVENTS) assert.ok(allowed.has(n), n);
  for (const n of ['timeupdate', 'progress', 'loadeddata']) assert.ok(!L.EVENTS.includes(n), n);
  const bg = read('src/background.js');
  const part = bg.slice(bg.indexOf('// The watch-time log'), bg.indexOf("chrome.alarms.create('flush'"));
  assert.ok(part.includes('watchTabGone'));
  assert.doesNotMatch(part.replace(/function ytSweepSoon\(\) \{[\s\S]*?\n\}\n/, ''), /setInterval|setTimeout|chrome\.alarms|requestAnimationFrame/,
    'the background\'s watch-time code: no timer of its own (the leave\'s sweep is Ukai\'s, from before)');
  assert.doesNotMatch(read('src/yt_auto.js'), /setInterval|setTimeout|chrome\.alarms|requestAnimationFrame/);
  assert.doesNotMatch(read('src/content.js'), /requestVideoFrameCallback|MutationObserver|addEventListener\('timeupdate'/);
});

test('Netflix: an audio answer of nothing (its player not ready) is asked again at the next playing, three times at most', () => {
  const p = netflix();
  p.video.paused = false;
  const asks = () => p.posted.filter((m) => m.op === 'audio');
  p.media('playing', 0, 0);
  p.media('playing', 1, 1);
  assert.strictEqual(asks().length, 1, 'one ask at a time: none while the first waits');
  for (let i = 0; i < 5; i++) {
    p.hook({ source: 'surasura-reply', id: asks().at(-1).id, result: '' });
    p.media('playing', 2 + i, 2 + i);
  }
  assert.strictEqual(asks().length, 3);
});
