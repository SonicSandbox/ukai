// Add YouTube videos I open (CONTRACT.md v5): the audio rule over YouTube's own player data (Y1), the watch clock, the
// background's decisions (src/yt_auto.js), the content scripts on a fake watch page (src/sites/youtube_page.js,
// src/yt_watch.js), the calls (src/delivery.js) and the wiring in src/background.js.
//
// What a wrong answer would cost a learner: an English video, or one with only Japanese subtitles, added to his
// Japanese library; a Japanese video added to his Chinese one; a video he took out added back each time he opens it;
// a video he watched for an hour reported as a short watch (and taken out); the same video asked for over and over
// while Surasura's downloader is off; ad seconds counted as his watching; a video in his Removed he opens again never
// followed (so a real watch can't bring it back); a page that pings the background while he watches.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const Y = require('../src/yt_auto.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };

// Player responses shaped as YouTube's watch pages carry them (the Y1 probe's own videos, 2026-12-15)
function response({ id, title, asr = [], manual = [], audio = {}, live = false }) {
  return {
    videoDetails: { videoId: id, title, isLive: live || undefined, isLiveContent: live },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [
      ...manual.map((l) => ({ baseUrl: 'https://www.youtube.com/api/timedtext?lang=' + l, languageCode: l, name: { simpleText: l } })),
      ...asr.map((l) => ({ baseUrl: 'https://www.youtube.com/api/timedtext?kind=asr&lang=' + l, languageCode: l, kind: 'asr' })),
    ] } },
    streamingData: { adaptiveFormats: [{ itag: 137, mimeType: 'video/mp4' },
      ...Object.entries(audio).flatMap(([aid, def]) => [{ itag: 140, audioTrack: { id: aid, displayName: aid, audioIsDefault: def } },
        { itag: 251, audioTrack: { id: aid, displayName: aid, audioIsDefault: def } }])] },
  };
}
const YUKKURI = response({ id: '3QQAOfnEcJg', title: '【ゆっくり解説】絶対読み聞かせ厳禁…「裏グリム童話」トラウマ級の原作4選！', asr: ['ja'] });
const DUBBED = response({ id: 'rilgdFUWzt8', title: '【ゆっくり解説】中国の原子力潜水艦が台湾海峡で爆発した？', asr: ['en', 'ja'],
  audio: { 'en-US.10': false, 'ja.4': true } });

test('Y1: Japanese audio as YouTube heard it (its auto-caption track) or a default Japanese audio track', () => {
  assert.strictEqual(Y.audioOf(Y.summary(YUKKURI, '3QQAOfnEcJg')), 'ja');
  assert.strictEqual(Y.audioOf(Y.summary(DUBBED, 'rilgdFUWzt8')), 'ja'); // a Japanese original with an English dub
  // a Japanese original whose speech track YouTube didn't make, its default audio Japanese
  const noAsr = response({ id: 'zIo5vmnMJH8', title: '韓国潜水艦VS日本潜水艦', audio: { 'en-US.10': false, 'ja.4': true } });
  assert.strictEqual(Y.audioOf(Y.summary(noAsr, 'zIo5vmnMJH8')), 'ja');
});

test('Y1: Japanese subtitles alone never count; an English video with a Japanese dub never counts', () => {
  const subsOnly = response({ id: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up', asr: ['en'], manual: ['ja', 'en'] });
  assert.strictEqual(Y.audioOf(Y.summary(subsOnly, 'dQw4w9WgXcQ')), 'other');
  const dub = response({ id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny', asr: ['en'], audio: { 'en.4': true, 'ja.10': false } });
  assert.strictEqual(Y.audioOf(Y.summary(dub, 'aqz-KE-bpKQ')), 'other');
  // (UKAI-PHONE-PROBE) an English video with a Japanese auto-dub: YouTube's speech track heard the dub (`a.ja`), its
  // default audio is English — the audio list decides first
  const autoDub = response({ id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny', asr: ['ja'], audio: { 'en.4': true, 'ja.10': false } });
  assert.strictEqual(Y.audioOf(Y.summary(autoDub, 'aqz-KE-bpKQ')), 'other');
});

test('Y1: no signal at all, or a stream live now, is never added (no transcript to fetch yet)', () => {
  // 日テレNEWS LIVE in the probe: a 24-hour stream with no speech track
  assert.strictEqual(Y.audioOf(Y.summary(response({ id: 'AcX5nVxTNd8', title: '【LIVE】日テレNEWS 24時間ライブ配信' }), 'AcX5nVxTNd8')), null);
  const live = response({ id: 'BJ3Yv572V1A', title: '【雑談 配信】今日のこと', asr: ['ja'], live: true });
  assert.strictEqual(Y.audioOf(Y.summary(live, 'BJ3Yv572V1A')), null);
});

test('the player data of the last video (YouTube swaps videos in one page) or a broken one gives no summary', () => {
  assert.strictEqual(Y.summary(YUKKURI, 'rilgdFUWzt8'), null);
  for (const bad of [null, undefined, 'x', 7, {}, { videoDetails: null }, { videoDetails: { videoId: '3QQAOfnEcJg' }, captions: 'x', streamingData: { adaptiveFormats: 'x' } }]) {
    const s = Y.summary(bad, '3QQAOfnEcJg');
    assert.ok(s === null || Y.audioOf(s) === null, JSON.stringify(bad));
  }
  assert.strictEqual(Y.audioOf(null), null);
});

// ---- the background's decisions (a fake env) ----
function env({ on = true, token = 'T', lib = { contract: 5, language: 'ja', in: false }, add = () => ({ status: 'ok', queued: 1 }),
  report = () => ({ status: 'ok', removed: false }), showing = [] } = {}) {
  const local = {};
  const did = { adds: [], reports: [], looked: 0 };
  let now = 1000000;
  let chain = Promise.resolve();
  const e = {
    local, did, showing: new Set(showing),
    tick: (ms) => { now += ms; },
    now: () => now,
    get: async (k) => (k in local ? JSON.parse(JSON.stringify(local[k])) : undefined),
    set: async (k, v) => { local[k] = JSON.parse(JSON.stringify(v)); },
    on: async () => on,
    token: async () => token,
    library: async () => (typeof lib === 'function' ? lib() : lib),
    add: async (t, url) => { did.adds.push(url); return add(url); },
    report: async (t, body) => { did.reports.push(body); return report(body); },
    locked: (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; },
  };
  const real = e.showing;
  e.showing = async () => { did.looked++; return real; };
  e.shown = real;
  return e;
}
const V = '3QQAOfnEcJg';
const W = 'https://www.youtube.com/watch?v=' + V;

test('a Japanese video he opens is added once, as one automatic watch link, and followed from then on', async () => {
  const e = env();
  assert.strictEqual(await Y.opened(e, V, 'ja'), 'added');
  assert.deepStrictEqual(e.did.adds, [W]);
  assert.strictEqual(e.local.ytAuto[V].state, 'added');
  assert.strictEqual(await Y.opened(e, V, 'ja'), 'followed', 'reloaded: never asked twice');
  assert.deepStrictEqual(e.did.adds, [W]);
});

test('nothing is asked: the option off, not Japanese, not paired, a Surasura before contract 5, a Chinese library, in already', async () => {
  for (const [opts, audio, why] of [
    [{ on: false }, 'ja', 'off'], [{}, 'other', 'not-ja'], [{}, null, 'not-ja'], [{ token: null }, 'ja', 'unpaired'],
    [{ lib: { contract: 4 } }, 'ja', 'old'], [{ lib: { contract: 5, language: 'zh', in: false } }, 'ja', 'not-ja-library'],
    [{ lib: { contract: 5, language: 'ja', in: true } }, 'ja', 'in'], [{ lib: null }, 'ja', 'later'],
  ]) {
    const e = env(opts);
    assert.strictEqual(await Y.opened(e, V, audio), why, JSON.stringify(opts));
    assert.deepStrictEqual(e.did.adds, [], why);
    assert.deepStrictEqual(e.local.ytAuto || {}, {}, why);
  }
  assert.strictEqual(await Y.opened(env(), 'not-an-id', 'ja'), 'failed');
  assert.strictEqual(await Y.opened(env(), V + '; drop', 'ja'), 'failed');
});

// W7 (FRICTION-UKAI): YouTube's wait is never a day-long skip — an older Surasura's 409 kind 'held' is "later" (the next
// open asks again); a Surasura at v12 keeps the link itself and answers ok, `held`: added and followed as any add
test('W7: YouTube\'s wait is "later", never skipped for a day; a link Surasura kept through it is added', async () => {
  const e = env({ add: () => ({ status: 'refused', kind: 'held', why: 'YouTube says wait: in by itself after Sat 19:32' }) });
  assert.strictEqual(await Y.opened(e, V, 'ja'), 'later');
  assert.ok(!e.local.ytSkip || !(V in e.local.ytSkip), 'no day-long skip');
  assert.strictEqual(await Y.opened(e, V, 'ja'), 'later', 'the next open asks again');
  assert.strictEqual(e.did.adds.length, 2);
  const k = env({ add: () => ({ status: 'ok', queued: 1, held: true }) });
  assert.strictEqual(await Y.opened(k, V, 'ja'), 'added');
  assert.strictEqual(k.local.ytAuto[V].state, 'added');
});

test('a no from Surasura (downloader off, no risk OK, in already) is not asked again for a day', async () => {
  for (const [answer, did] of [[{ status: 'refused', why: 'Surasura\'s YouTube downloader is off' }, 'refused'],
    [{ status: 'ok', queued: 0, removed: false }, 'in']]) {
    const e = env({ add: () => answer });
    assert.strictEqual(await Y.opened(e, V, 'ja'), did);
    assert.deepStrictEqual(e.local.ytAuto, {}, 'not followed');
    assert.strictEqual(await Y.opened(e, V, 'ja'), 'skipped');
    e.tick(Y.SKIP_MS + 1);
    assert.strictEqual(await Y.opened(e, V, 'ja'), did, 'a day later: asked again');
    assert.strictEqual(e.did.adds.length, 2);
  }
});

test('a video in his Removed is followed at each open, never skipped: its watch goes to Surasura (a real one brings it back)', async () => {
  let answer = { status: 'ok', queued: 0, removed: true };
  const e = env({ add: () => answer, report: () => ({ status: 'ok', removed: false, put_back: false, why: 'in Removed: watched too briefly to bring back' }) });
  assert.strictEqual(await Y.opened(e, V, 'ja', 7), 'removed');
  assert.strictEqual(e.local.ytAuto[V].state, 'removed');
  assert.strictEqual(e.local.ytSkip, undefined, 'never skipped');
  assert.strictEqual(await Y.played(e, V, 40, false, 7), true, 'its seconds count');
  await Y.left(e, V);
  assert.deepStrictEqual(await Y.sweep(e), { sent: [V], kept: [] });
  assert.deepStrictEqual(e.did.reports, [{ schema: 1, video: V, seconds: 40, ended: false }]);
  assert.strictEqual(await Y.opened(e, V, 'ja'), 'removed', 'opened again: asked and followed again');
  assert.strictEqual(e.did.adds.length, 2);
});

test('Surasura not answering or busy: nothing kept, the next open asks again', async () => {
  let answer = { status: 'busy' };
  const e = env({ add: () => answer });
  assert.strictEqual(await Y.opened(e, V, 'ja'), 'later');
  assert.deepStrictEqual(e.local.ytAuto, {});
  assert.strictEqual(e.local.ytSkip, undefined);
  answer = { status: 'ok', queued: 1 };
  assert.strictEqual(await Y.opened(e, V, 'ja'), 'added');
});

test('two opens of one video at once (two tabs) send one add', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const e = env({ add: () => gate.then(() => ({ status: 'ok', queued: 1 })) });
  const a = Y.opened(e, V, 'ja');
  const b = Y.opened(e, V, 'ja');
  await settle();
  release();
  assert.deepStrictEqual((await Promise.all([a, b])).sort(), ['added', 'followed']);
  assert.strictEqual(e.did.adds.length, 1);
});

test('his seconds count only for a video Ukai follows, each hand-over capped, and the end sticks', async () => {
  const e = env();
  assert.strictEqual(await Y.played(e, V, 30, false), false, 'not added: nothing kept');
  await Y.opened(e, V, 'ja');
  assert.strictEqual(await Y.played(e, V, 4.5, false), true);
  await Y.played(e, V, 1e9, false); // a hand-over can't claim more than MAX_DELTA (6 hours)
  await Y.played(e, V, 5, true);
  await Y.played(e, V, 5, false);
  assert.deepStrictEqual([e.local.ytAuto[V].seconds, e.local.ytAuto[V].ended], [4.5 + Y.MAX_DELTA + 10, true]);
  for (const bad of [-1, NaN, Infinity, '30', null]) assert.strictEqual(await Y.played(e, V, bad, false), false, String(bad));
});

test('the seconds he watches while the add is still being asked count too', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const e = env({ add: () => gate.then(() => ({ status: 'ok', queued: 1 })) });
  const a = Y.opened(e, V, 'ja');
  await settle();
  await Y.played(e, V, 5, false);
  release();
  await a;
  assert.strictEqual(e.local.ytAuto[V].seconds, 5);
});

test('the one report goes once he left it (its page said so) and no tab shows it; taken -> forgotten', async () => {
  const e = env({ showing: [V] });
  await Y.opened(e, V, 'ja');
  await Y.played(e, V, 45, false);
  await Y.left(e, V);
  assert.deepStrictEqual(await Y.sweep(e), { sent: [], kept: [] }, 'another tab still shows it');
  e.shown.delete(V);
  assert.deepStrictEqual(await Y.sweep(e), { sent: [V], kept: [] });
  assert.deepStrictEqual(e.did.reports, [{ schema: 1, video: V, seconds: 45, ended: false }]);
  assert.deepStrictEqual(e.local.ytAuto, {});
  assert.deepStrictEqual(await Y.sweep(e), { sent: [], kept: [] }, 'one report only');
  assert.strictEqual(e.did.reports.length, 1);
});

test('a tab closed (or gone to another site) unheard: reported; a page quiet for any time is never taken as left', async () => {
  const e = env();
  await Y.opened(e, V, 'ja', 7);
  await Y.played(e, V, 50, false, 7);
  e.tick(6 * 3600 * 1000); // paused for hours, or in YouTube's miniplayer while he browses: no word is asked of it
  assert.deepStrictEqual(await Y.sweep(e), { sent: [], kept: [] }, 'its page never said it left');
  assert.strictEqual(await Y.tabGone(e, 8), false, 'another tab: nothing');
  assert.strictEqual(await Y.tabGone(e, 7), true);
  assert.deepStrictEqual(await Y.sweep(e), { sent: [V], kept: [] });
  assert.strictEqual(e.did.reports[0].seconds, 50);
});

test('back to it after a leave: the leave is taken back, the watch counts on', async () => {
  const e = env();
  await Y.opened(e, V, 'ja');
  await Y.played(e, V, 20, false);
  await Y.left(e, V);
  await Y.played(e, V, 5, false); // the back button, before any sweep
  assert.deepStrictEqual(await Y.sweep(e), { sent: [], kept: [] });
  assert.strictEqual(e.local.ytAuto[V].seconds, 25);
});

test('Surasura busy (the transcript still coming) or not answering: sent again after a while, never on each look, a day at most', async () => {
  let answer = { status: 'busy' };
  const e = env({ report: () => answer });
  await Y.opened(e, V, 'ja');
  await Y.played(e, V, 30, true);
  await Y.left(e, V);
  assert.deepStrictEqual(await Y.sweep(e), { sent: [], kept: [V] });
  assert.deepStrictEqual(await Y.sweep(e), { sent: [], kept: [] }, 'a tab\'s move a second later: not sent again');
  e.tick(Y.RETRY_MS);
  answer = { status: 'offline' };
  assert.deepStrictEqual(await Y.sweep(e), { sent: [], kept: [V] });
  e.tick(Y.RETRY_MS);
  answer = { status: 'ok', removed: false };
  assert.deepStrictEqual(await Y.sweep(e), { sent: [V], kept: [] });
  assert.deepStrictEqual(e.did.reports.map((r) => r.ended), [true, true, true]);
  // never taken: given up a day after he last watched, nothing more sent
  const late = env({ report: () => ({ status: 'busy' }) });
  await Y.opened(late, V, 'ja');
  await Y.played(late, V, 10, false);
  late.tick(Y.KEEP_MS - 1000);
  await Y.played(late, V, 1, false); // still open in a tab: watched today
  late.tick(2000);
  assert.ok(late.local.ytAuto[V] && (await Y.sweep(late), late.local.ytAuto[V]), 'counted from his last watch, not the add');
  late.tick(Y.KEEP_MS);
  await Y.sweep(late);
  assert.deepStrictEqual(late.local.ytAuto, {});
});

test('a report Surasura can\'t take (an older Surasura, a bad body) is forgotten, never sent again and again', async () => {
  const e = env({ report: () => ({ status: 'rejected', why: 'HTTP 404' }) });
  await Y.opened(e, V, 'ja');
  await Y.left(e, V);
  assert.deepStrictEqual(await Y.sweep(e), { sent: [V], kept: [] });
  assert.deepStrictEqual(e.local.ytAuto, {});
});

test('the pairing lost: the report waits (a new Connect sends it)', async () => {
  const e = env();
  await Y.opened(e, V, 'ja');
  await Y.left(e, V);
  e.token = async () => null;
  assert.deepStrictEqual(await Y.sweep(e), { sent: [], kept: [V] });
  assert.strictEqual(e.did.reports.length, 0);
});

test('a tab query that fails reports nothing (never a report on a guess)', async () => {
  const e = env();
  await Y.opened(e, V, 'ja');
  await Y.left(e, V);
  e.showing = async () => { throw new Error('Tabs cannot be queried right now (user may be dragging a tab).'); };
  await assert.rejects(Y.sweep(e), /dragging/);
  assert.strictEqual(e.did.reports.length, 0);
  assert.ok(e.local.ytAuto[V]);
});

test('nothing followed: no tab is looked at; an add still being asked is never reported; one that never answered is let go', async () => {
  const e = env();
  await Y.sweep(e);
  assert.strictEqual(e.did.looked, 0);
  e.local.ytAuto = { [V]: { at: e.now(), seconds: 3, ended: false, state: 'adding', left: true } };
  assert.deepStrictEqual(await Y.sweep(e), { sent: [], kept: [] });
  e.tick(Y.ADDING_MS + 1);
  await Y.sweep(e);
  assert.deepStrictEqual(e.local.ytAuto, {});
});

test('two sweeps at once (a closed tab and the minute\'s look) send one report', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const e = env({ report: () => gate.then(() => ({ status: 'ok' })) });
  await Y.opened(e, V, 'ja');
  await Y.left(e, V);
  const a = Y.sweep(e);
  await settle();
  const b = Y.sweep(e);
  await settle();
  release();
  await Promise.all([a, b]);
  assert.strictEqual(e.did.reports.length, 1);
});

test('at most KEPT videos are followed: the oldest go first', async () => {
  const e = env();
  for (let i = 0; i <= Y.KEPT; i++) {
    e.tick(1);
    await Y.opened(e, ('v' + String(i).padStart(10, '0')).slice(0, 11), 'ja');
  }
  const kept = Object.keys(e.local.ytAuto);
  assert.strictEqual(kept.length, Y.KEPT);
  assert.ok(!kept.includes('v0000000000'));
});

// ---- the content scripts on a fake watch page ----
// `answer(m)`: the background's answer to a message (default: it follows every video). `noTimers`: any timer or interval
// the page's scripts start throws (the watch script measures from events only).
function page(href, { player = null, initial = null, noTimers = false, answer = (m) => (m.type === 'ytOpened' ? { ok: true, did: 'added' } : { ok: true }) } = {}) {
  const posted = [], sent = [], listeners = {}, docListeners = {};
  let interval = null;
  const timers = [];
  const video = { paused: true, ended: false, seeking: false, readyState: 4, muted: false, volume: 1, currentTime: 0, currentSrc: 'blob:https://www.youtube.com/v1', playbackRate: 1 };
  const moviePlayer = { className: '', getPlayerResponse: () => (typeof player === 'function' ? player() : player) };
  const app = { mini: false };
  const location = { href, origin: 'https://www.youtube.com' };
  const win = {
    postMessage: (data, origin) => { posted.push(JSON.parse(JSON.stringify({ data, origin }))); (listeners.message || []).forEach((f) => f({ source: win, data })); },
    addEventListener: (n, f) => { (listeners[n] = listeners[n] || []).push(f); },
  };
  const document = {
    visibilityState: 'visible',
    getElementById: (id) => (id === 'movie_player' ? moviePlayer : null),
    querySelector: (q) => {
      if (q === '#movie_player.ad-showing') return moviePlayer.className.includes('ad-showing') ? moviePlayer : null;
      if (q === 'ytd-app[miniplayer-is-active]') return app.mini ? {} : null;
      if (q.startsWith('#movie_player video')) return video;
      return null;
    },
    addEventListener: (n, f) => { (docListeners[n] = docListeners[n] || []).push(f); },
  };
  let now = 0;
  const ctx = {
    window: win, document, location, URL, JSON, Math, Number, String, Set, Object, Array, Promise,
    Date: { now: () => now },
    setTimeout: (f, ms) => { if (noTimers) throw new Error('a timer for watch time'); timers.push(f); return timers.length; }, clearTimeout: () => {},
    setInterval: (f) => { if (noTimers) throw new Error('an interval for watch time'); interval = f; return 1; },
    requestAnimationFrame: () => { throw new Error('a per-frame callback for watch time'); },
    MutationObserver: function () { throw new Error('a MutationObserver for watch time'); },
    ytInitialPlayerResponse: initial,
    chrome: { runtime: { sendMessage: (m) => { sent.push(JSON.parse(JSON.stringify(m))); return Promise.resolve(answer(m)); } } },
  };
  ctx.self = ctx;
  win.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('src/yt_auto.js'), ctx, { filename: 'yt_auto.js' });
  vm.runInContext(read('src/watch_log.js'), ctx, { filename: 'watch_log.js' });
  return {
    ctx, posted, sent, video, moviePlayer, location, timers, app, document, docListeners,
    run: (f) => vm.runInContext(read(f), ctx, { filename: f }),
    fire: (n, ev) => (docListeners[n] || []).forEach((f) => f(ev || {})),
    winFire: (n, ev) => (listeners[n] || []).forEach((f) => f(ev || {})),
    // the video's own event at `t` seconds (the page's clock), the video's own clock moved to `ct`
    media: (n, t, ct) => { now = t * 1000; if (ct !== undefined) video.currentTime = ct; (docListeners[n] || []).forEach((f) => f({ type: n, target: video })); },
    at: (t) => { now = t * 1000; },
    goTo: (h) => { location.href = h; },
    message: (data, source) => (listeners.message || []).forEach((f) => f({ source: source || win, data })),
  };
}

test('the page script: the player\'s own data for this video, told once; the last video\'s data waited out', async () => {
  let pr = response({ id: 'zzzzzzzzzzz', title: '前の動画' }); // the player still holds the last video's data
  const p = page(W, { player: () => pr });
  p.run('src/sites/youtube_page.js');
  assert.strictEqual(p.ctx.UkaiYtAuto, undefined, 'Ukai\'s functions are not left on YouTube\'s page');
  p.fire('yt-navigate-finish');
  assert.deepStrictEqual(p.posted, [], 'not this video\'s data yet');
  pr = YUKKURI;
  p.timers.shift()(); // its next try, half a second later
  assert.deepStrictEqual(p.posted, [{ data: { ukai: 'yt-page', video: V, audio: 'ja', length: null }, origin: 'https://www.youtube.com' }]);
  p.fire('yt-player-updated');
  assert.strictEqual(p.posted.length, 1, 'told once per video');
  // YouTube moves to the next video in the same page
  pr = DUBBED;
  p.goTo('https://www.youtube.com/watch?v=rilgdFUWzt8&t=3s');
  p.fire('yt-navigate-finish');
  assert.deepStrictEqual(p.posted.map((x) => x.data.video), [V, 'rilgdFUWzt8']);
});

test('the page script: the first page\'s own data before the player has it; a page with no video, or a player that throws, tells nothing', () => {
  const p = page(W, { player: null, initial: YUKKURI });
  p.run('src/sites/youtube_page.js');
  p.fire('DOMContentLoaded');
  assert.deepStrictEqual(p.posted.map((x) => x.data.audio), ['ja']);
  const home = page('https://www.youtube.com/', { initial: YUKKURI });
  home.run('src/sites/youtube_page.js');
  home.fire('yt-navigate-finish');
  assert.deepStrictEqual(home.posted, []);
  const broken = page(W, { player: () => { throw new Error('player not ready'); } });
  broken.run('src/sites/youtube_page.js');
  broken.fire('yt-navigate-finish');
  assert.deepStrictEqual(broken.posted, []);
});

const watched = (p) => p.sent.filter((m) => m.type === 'watched');

test('the watch script: a Japanese video only, from the page itself; its seconds from the video\'s own events (no ad, heard, playing); a word at a hidden tab and one when he leaves', async () => {
  const p = page(W, { noTimers: true });
  p.run('src/yt_watch.js');
  p.message({ ukai: 'yt-page', video: 'rilgdFUWzt8', audio: 'ja' }); // another video's (a late word): ignored
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' }, {}); // not from the page's own window: ignored
  p.message({ ukai: 'yt-page', video: V, audio: '<b>' }); // no signal: not Japanese
  assert.deepStrictEqual(p.sent, []);
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' });
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' }); // yt-player-updated again: told once
  assert.deepStrictEqual(p.sent, [{ type: 'ytOpened', video: V, audio: 'ja' }]);
  p.video.paused = false;
  p.media('playing', 0, 0);
  p.moviePlayer.className = 'html5-video-player ad-showing'; // an ad: its own source in the same element
  p.video.currentSrc = 'blob:https://www.youtube.com/ad';
  p.media('emptied', 10, 0);
  p.media('playing', 10, 0);
  p.moviePlayer.className = 'html5-video-player';
  p.video.currentSrc = 'blob:https://www.youtube.com/v1';
  p.media('emptied', 15, 10);
  p.media('playing', 15, 10);
  p.video.muted = true; // the sound off: not his watching
  p.media('volumechange', 20, 15);
  p.video.muted = false;
  p.media('volumechange', 30, 25);
  p.video.paused = true;
  p.media('pause', 35, 30);
  assert.deepStrictEqual(p.sent.length, 1, 'no word while he watches');
  p.document.visibilityState = 'hidden'; // another tab: what is owed so far goes (a page closing may not be heard)
  p.fire('visibilitychange');
  assert.deepStrictEqual(watched(p), [{ type: 'watched', site: 'youtube', video: V, language: 'ja', start: 0, seconds: 20, ended: false, done: false }]);
  p.document.visibilityState = 'visible';
  p.video.paused = false;
  p.media('playing', 45, 30);
  p.video.paused = true;
  p.video.ended = true;
  p.media('pause', 50, 35);
  p.media('ended', 50, 35);
  p.goTo('https://www.youtube.com/watch?v=rilgdFUWzt8'); // autoplay's next video in the same page
  p.at(52);
  p.fire('yt-navigate-finish');
  assert.deepStrictEqual(watched(p).at(-1), { type: 'watched', site: 'youtube', video: V, language: 'ja', start: 0, seconds: 5, ended: true, done: true });
  p.message({ ukai: 'yt-page', video: 'rilgdFUWzt8', audio: 'ja' });
  p.video.ended = false;
  p.winFire('pagehide');
  assert.deepStrictEqual(watched(p).at(-1), { type: 'watched', site: 'youtube', video: 'rilgdFUWzt8', language: 'ja', start: 52000, seconds: 0, ended: false, done: true },
    'never "ended" from the video before it');
  assert.strictEqual(watched(p).length, 3);
});

test('the watch script: a video not Japanese is never told (no ytOpened, no seconds)', () => {
  const p = page(W, { noTimers: true });
  p.run('src/yt_watch.js');
  p.message({ ukai: 'yt-page', video: V, audio: 'other' });
  p.video.paused = false;
  p.media('playing', 0, 0);
  p.video.paused = true;
  p.media('pause', 600, 600);
  p.winFire('pagehide');
  assert.deepStrictEqual(p.sent, []);
});

test('the watch script: a seek, buffering, a sleeping computer: only the time it played counts', () => {
  const p = page(W, { noTimers: true });
  p.run('src/yt_watch.js');
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' });
  p.video.paused = false;
  p.media('playing', 0, 0);
  p.video.seeking = true; // he jumps ahead a minute: the seconds before it count, the jump doesn't
  p.media('seeking', 10, 70);
  p.video.seeking = false;
  p.media('seeked', 11, 70);
  p.video.readyState = 2; // buffering
  p.media('waiting', 20, 79);
  p.video.readyState = 4;
  p.media('playing', 25, 79);
  // the computer slept an hour with the video "playing": its own clock moved 5 s
  p.video.paused = true;
  p.media('pause', 25 + 3600, 84);
  p.winFire('pagehide');
  assert.deepStrictEqual(watched(p).map((m) => m.seconds), [10 + 9 + 6]); // 10, 9 (11–20), then 5 s of video (+1)
});

test('the watch script: YouTube\'s miniplayer keeps the video on while he browses; closing it ends its session', () => {
  const p = page(W, { noTimers: true });
  p.run('src/yt_watch.js');
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' });
  p.video.paused = false;
  p.media('playing', 0, 0);
  p.app.mini = true;
  p.goTo('https://www.youtube.com/'); // Home, the video plays on in the corner
  p.at(3);
  p.fire('yt-navigate-finish');
  assert.deepStrictEqual(watched(p), [], 'still his video');
  p.video.paused = true;
  p.media('pause', 12, 12);
  p.app.mini = false; // he closed the miniplayer
  p.video.currentSrc = '';
  p.media('emptied', 13, 0);
  assert.deepStrictEqual(watched(p).map((m) => [m.seconds, m.done]), [[12, true]]);
});

test('the watch script never throws when the extension was reloaded under it', () => {
  const p = page(W, { noTimers: true });
  p.ctx.chrome.runtime.sendMessage = () => { throw new Error('Extension context invalidated.'); };
  p.run('src/yt_watch.js');
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' });
  p.video.paused = false;
  p.media('playing', 0, 0);
  p.document.visibilityState = 'hidden';
  p.fire('visibilitychange');
  p.winFire('pagehide');
});

test('watch time starts no timer, interval, per-frame callback or page observer (Sonic: no repeated pings)', () => {
  // the sources themselves: none of these in the watch-time code
  for (const f of ['src/yt_watch.js', 'src/watch_log.js']) {
    assert.doesNotMatch(read(f), /setInterval|setTimeout|requestAnimationFrame|MutationObserver|chrome\.alarms/, f);
  }
  // the Netflix / Disney+ content script's watch time: its section of content.js
  const c = read('src/content.js');
  const part = c.slice(c.indexOf('// Watch time'), c.indexOf("window.addEventListener('message'", c.indexOf('// Watch time')));
  assert.ok(part.length > 200);
  assert.doesNotMatch(part, /setInterval|setTimeout|requestAnimationFrame|MutationObserver/);
  // and at run time (page(): a timer throws)
  const p = page(W, { noTimers: true });
  p.run('src/yt_watch.js');
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' });
  for (const n of ['play', 'playing', 'pause', 'seeking', 'seeked', 'waiting', 'volumechange', 'emptied', 'ended']) p.media(n, 1, 1);
});

// ---- the calls ----
function net(routes) {
  const asked = [];
  const f = async (url, opts) => {
    asked.push({ url, body: opts && opts.body ? JSON.parse(opts.body) : undefined });
    const h = routes[url.replace(/^http:\/\/127\.0\.0\.1:\d+/, '')];
    if (!h) throw new TypeError('Failed to fetch');
    const [status, body] = h();
    return { ok: status === 200, status, json: async () => body };
  };
  f.asked = asked;
  return f;
}
const HELLO = () => [200, { app: 'surasura', contract: 5 }];

test('the automatic add carries "auto": true; a video in Removed answers removed', async () => {
  const D = require('../src/delivery.js');
  await D.keepPort(null);
  const f = net({ '/v1/hello': HELLO, '/v1/youtube': () => [200, { ok: true, queued: 0, removed: true }] });
  assert.deepStrictEqual(await D.postYoutube('T', [W], f, true), { status: 'ok', queued: 0, removed: true });
  assert.deepStrictEqual(f.asked.at(-1).body, { schema: 1, urls: [W], auto: true });
  await D.postYoutube('T', [W], f);
  assert.deepStrictEqual(f.asked.at(-1).body, { schema: 1, urls: [W] }, 'his own Send: as it was');
});

test('the watch report: taken, busy (503), an older Surasura (404), not running', async () => {
  const D = require('../src/delivery.js');
  const body = { schema: 1, video: V, seconds: 45, ended: false };
  for (const [answer, want] of [
    [() => [200, { ok: true, removed: true, why: null }], { status: 'ok', removed: true, put_back: false, why: null }],
    [() => [200, { ok: true, removed: false, why: 'watched long enough' }], { status: 'ok', removed: false, put_back: false, why: 'watched long enough' }],
    [() => [200, { ok: true, removed: false, put_back: true, why: null }], { status: 'ok', removed: false, put_back: true, why: null }],
    [() => [503, { ok: false, why: 'its transcript is still coming' }], { status: 'busy' }],
    [() => [404, { ok: false }], { status: 'rejected', why: 'HTTP 404' }],
    [() => [400, { ok: false, why: 'seconds must be the seconds watched' }], { status: 'rejected', why: 'seconds must be the seconds watched' }],
  ]) {
    await D.keepPort(null);
    const f = net({ '/v1/hello': HELLO, '/v1/youtube/watched': answer });
    assert.deepStrictEqual(await D.postWatched('T', body, f), want);
    assert.deepStrictEqual(f.asked.at(-1).body, body);
  }
  await D.keepPort(null);
  assert.deepStrictEqual(await D.postWatched('T', body, net({})), { status: 'offline' });
});

test('hello keeps Surasura\'s say on both options, each on its own', async () => {
  const D = require('../src/delivery.js');
  const local = {};
  globalThis.chrome = { storage: { local: { get: async (k) => (k in local ? { [k]: local[k] } : {}), set: async (v) => { Object.assign(local, v); } } } };
  try {
    for (const [sent, kept] of [[true, true], [false, false], [undefined, null], ['on', null]]) {
      await D.keepPort(null);
      const body = { app: 'surasura', contract: 5, auto_record: false };
      if (sent !== undefined) body.youtube_add = sent;
      await D.hello(net({ '/v1/hello': () => [200, body] }));
      assert.strictEqual(local.surasuraYoutube, kept, JSON.stringify(sent));
      assert.strictEqual(local.surasuraAuto, false);
    }
  } finally {
    delete globalThis.chrome;
  }
});

// ---- the wiring in src/background.js ----
function store(init) {
  const o = Object.assign({}, init);
  return { o, get: async (k) => (k == null ? Object.assign({}, o) : Object.fromEntries([].concat(k).filter((x) => x in o).map((x) => [x, o[x]]))),
    set: async (v) => { Object.assign(o, JSON.parse(JSON.stringify(v))); }, remove: async (k) => { [].concat(k).forEach((x) => delete o[x]); } };
}
// a chrome event as Chrome makes it: a filter argument throws
function event(on, name) {
  const fs_ = [];
  on[name] = (...a) => fs_.slice().map((f) => f(...a))[0];
  return { addListener: (f, ...rest) => { if (rest.length) throw new TypeError('This event does not support filters'); fs_.push(f); },
    removeListener: (f) => { const i = fs_.indexOf(f); if (i >= 0) fs_.splice(i, 1); } };
}
const body0 = (opts) => JSON.parse(opts.body);
function background({ local = { token: 'T', youtubeAdd: true }, tabs = [{ id: 7, url: W }], stats = { ok: true, in_library: false, language: 'ja' },
  add = () => [200, { ok: true, queued: 1 }], watched = () => [200, { ok: true, removed: true, why: null }], contract = 5 } = {}) {
  const on = {}, asked = [];
  const timers = [];
  const clock = { t: Date.now() };
  class FakeDate extends Date {}
  FakeDate.now = () => clock.t;
  const chrome = {
    storage: { local: store(local), session: store({}), onChanged: event(on, 'storage') },
    runtime: { getManifest: () => ({ version: '0.2.0', host_permissions: [], content_scripts: [] }), onMessage: event(on, 'message'),
      onStartup: event(on, 'startup'), getContexts: async () => [], sendMessage: async () => ({ ok: true }) },
    alarms: { create: () => {}, clear: async () => {}, onAlarm: event(on, 'alarm') },
    tabs: { query: async () => tabs.slice(), get: async (id) => { const t = tabs.find((x) => x.id === id); if (!t) throw new Error('No tab with id: ' + id); return Object.assign({}, t); },
      update: async () => {}, sendMessage: async () => ({}), onUpdated: event(on, 'updated'), onRemoved: event(on, 'tabRemoved') },
    windows: { create: async () => ({}), get: async () => { throw new Error('No window'); }, update: async () => {}, remove: async () => {}, onRemoved: event(on, 'removed') },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setBadgeTextColor: async () => {} },
  };
  const door = async (url, opts) => {
    if (!url.startsWith('http://127.0.0.1:27631/')) throw new Error('refused');
    const p = url.slice('http://127.0.0.1:27631'.length);
    if (p === '/v1/hello') return { ok: true, status: 200, json: async () => ({ app: 'surasura', contract }) };
    asked.push({ p, body: opts && opts.body ? JSON.parse(opts.body) : undefined });
    const [status, body] = p.startsWith('/v1/stats/') ? [200, stats] : p === '/v1/youtube' ? add() : p === '/v1/youtube/watched' ? watched()
      : p === '/v1/watch-log' ? [200, { ok: true, kept: body0(opts).sessions.length }] : [404, {}];
    return { ok: status === 200, status, json: async () => body };
  };
  const ctx = { chrome, console: { log() {} }, TextEncoder, URL, encodeURIComponent, JSON, Promise, Date: FakeDate, Object, Array, Set, Map, String, Number, Error, Math,
    setTimeout: (f, ms) => { if (ms === 1500) { timers.push(f); return timers.length; } return setTimeout(f, ms); }, clearTimeout, fetch: door, AbortController };
  ctx.self = ctx;
  ctx.importScripts = (...names) => names.forEach((n) => vm.runInContext(read('src/' + n), ctx, { filename: n }));
  vm.createContext(ctx);
  vm.runInContext(read('src/background.js'), ctx, { filename: 'background.js' });
  const send = (m, sender) => new Promise((resolve) => { if (!on.message(m, sender || {}, (r) => resolve(JSON.parse(JSON.stringify(r))))) resolve(undefined); });
  const fromTab = (id, url) => ({ tab: { id, url }, url, frameId: 0 });
  const later = async () => { await settle(); while (timers.length) timers.shift()(); await settle(); };
  return { chrome, on, asked, send, fromTab, later, tabs, advance: (ms) => { clock.t += ms; } };
}

test('background: a Japanese video opened in a YouTube tab is added as Ukai\'s own; a page elsewhere is never heard', async () => {
  const bg = background();
  const r = await bg.send({ type: 'ytOpened', video: V, audio: 'ja' }, bg.fromTab(7, W));
  assert.deepStrictEqual(r, { ok: true, did: 'added' });
  assert.deepStrictEqual(bg.asked.map((a) => a.p), ['/v1/stats/youtube/' + V, '/v1/youtube']);
  assert.deepStrictEqual(bg.asked[1].body, { schema: 1, urls: [W], auto: true });
  for (const sender of [bg.fromTab(8, 'https://evil.example/watch?v=' + V), {}, Object.assign(bg.fromTab(7, W), { frameId: 3 })]) {
    assert.deepStrictEqual(await bg.send({ type: 'ytOpened', video: 'rilgdFUWzt8', audio: 'ja' }, sender), { ok: false });
  }
  assert.strictEqual(bg.asked.length, 2);
});

test('background: the line\'s figures asked before the add are dropped once it is added, or its link already runs', async () => {
  // (the "not in" asked first would otherwise be kept five minutes: no % or badge once Surasura has counted it)
  for (const [add, did] of [[() => [200, { ok: true, queued: 1 }], 'added'], [() => [200, { ok: true, queued: 0, removed: false }], 'in']]) {
    const bg = background({ add });
    assert.deepStrictEqual(await bg.send({ type: 'ytOpened', video: V, audio: 'ja' }, bg.fromTab(7, W)), { ok: true, did });
    assert.deepStrictEqual((await bg.chrome.storage.session.get('stats')).stats || {}, {}, did);
  }
});

test('background: Surasura\'s say decides over Ukai\'s own box, both ways', async () => {
  const off = background({ local: { token: 'T', youtubeAdd: true, surasuraYoutube: false } });
  assert.deepStrictEqual(await off.send({ type: 'ytOpened', video: V, audio: 'ja' }, off.fromTab(7, W)), { ok: true, did: 'off' });
  const on = background({ local: { token: 'T', youtubeAdd: false, surasuraYoutube: true } });
  assert.deepStrictEqual(await on.send({ type: 'ytOpened', video: V, audio: 'ja' }, on.fromTab(7, W)), { ok: true, did: 'added' });
  const neither = background({ local: { token: 'T' } });
  assert.deepStrictEqual(await neither.send({ type: 'ytOpened', video: V, audio: 'ja' }, neither.fromTab(7, W)), { ok: true, did: 'off' });
});

test('background: an older Surasura (contract 4) gets no automatic add', async () => {
  const bg = background({ contract: 4 });
  assert.deepStrictEqual(await bg.send({ type: 'ytOpened', video: V, audio: 'ja' }, bg.fromTab(7, W)), { ok: true, did: 'old' });
  assert.deepStrictEqual(bg.asked, []);
});

const said = (o) => Object.assign({ type: 'watched', site: 'youtube', video: V, language: 'ja', start: 1765800000000, seconds: 0, ended: false, done: false }, o);

test('background: the tab closed -> one report with the seconds he played, a moment later; the watch-time log in the same moment', async () => {
  const bg = background();
  await bg.send({ type: 'ytOpened', video: V, audio: 'ja' }, bg.fromTab(7, W));
  await bg.send(said({ seconds: 5 }), bg.fromTab(7, W)); // the tab hid
  await bg.later();
  assert.ok(!bg.asked.some((a) => a.p === '/v1/youtube/watched' || a.p === '/v1/watch-log'), 'still open in a tab');
  await bg.send(said({ seconds: 25.5, done: true }), bg.fromTab(7, W)); // the page's pagehide
  bg.tabs.length = 0;
  bg.on.tabRemoved(7);
  await bg.later();
  assert.deepStrictEqual(bg.asked.filter((a) => a.p === '/v1/youtube/watched').map((a) => a.body), [{ schema: 1, video: V, seconds: 30.5, ended: false }]);
  assert.deepStrictEqual(bg.asked.filter((a) => a.p === '/v1/watch-log').map((a) => a.body),
    [{ schema: 1, sessions: [{ site: 'youtube', video: V, language: 'ja', start: 1765800000000, seconds: 30.5 }] }]);
  assert.deepStrictEqual(bg.chrome.storage.local.o.ytAuto, {});
  assert.deepStrictEqual(bg.chrome.storage.local.o.watchLog.done, []);
});

test('background: watch time from Netflix and Disney+ pages, never from a tab a run uses, a frame, or another site', async () => {
  const NF = 'https://www.netflix.com/watch/81234567';
  const bg = background({ local: { token: 'T' }, tabs: [{ id: 7, url: NF }, { id: 9, url: NF }] });
  await bg.chrome.storage.session.set({ lent: { tabId: 9 } }); // Record now in tab 9: the walk plays lines, not him
  const nf = { site: 'netflix', video: '81234567', start: 1765800000000, seconds: 1500, done: true };
  assert.deepStrictEqual(await bg.send(said(nf), bg.fromTab(9, NF)), { ok: false });
  assert.deepStrictEqual(await bg.send(said(nf), Object.assign(bg.fromTab(7, NF), { frameId: 2 })), { ok: false });
  assert.deepStrictEqual(await bg.send(said(nf), bg.fromTab(7, 'https://www.disneyplus.com/play/x')), { ok: false });
  assert.deepStrictEqual(await bg.send(said(nf), bg.fromTab(7, NF)), { ok: true });
  await bg.later();
  assert.deepStrictEqual(bg.asked.filter((a) => a.p === '/v1/watch-log').map((a) => a.body.sessions.map((x) => x.seconds)), [[1500]]);
  assert.ok(!bg.asked.some((a) => a.p === '/v1/youtube/watched'));
});

test('background: watch time adds no wake-up of its own: the only alarms are the ones Ukai already had', () => {
  const made = [...read('src/background.js').matchAll(/chrome\.alarms\.create\(\s*'([^']+)'/g)].map((m) => m[1]);
  assert.deepStrictEqual([...new Set(made)].sort(), ['flush', 'pair']);
});

test('background: Surasura busy at the leave -> the minute\'s look sends it', async () => {
  let busy = true;
  const bg = background({ watched: () => (busy ? [503, { ok: false }] : [200, { ok: true, removed: false, why: 'watched long enough' }]) });
  await bg.send({ type: 'ytOpened', video: V, audio: 'ja' }, bg.fromTab(7, W));
  bg.tabs.length = 0;
  await bg.send(said({ done: true }), bg.fromTab(7, W));
  await bg.later();
  assert.ok(bg.chrome.storage.local.o.ytAuto[V], 'kept');
  bg.on.updated(9, { url: 'https://www.youtube.com/results?search_query=料理' }); // his browsing: never a retry each move
  await bg.later();
  assert.strictEqual(bg.asked.filter((a) => a.p === '/v1/youtube/watched').length, 1);
  busy = false;
  bg.advance(Y.RETRY_MS);
  bg.on.alarm({ name: 'flush' });
  await settle();
  await settle();
  assert.strictEqual(bg.asked.filter((a) => a.p === '/v1/youtube/watched').length, 2);
  assert.deepStrictEqual(bg.chrome.storage.local.o.ytAuto, {});
});

// ---- the ⚙ page's box ----
function options(local) {
  const { makeDom, loadHint } = require('./fakedom.js');
  const dom = makeDom();
  const changed = [];
  const chrome = {
    storage: { local: { get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in local).map((x) => [x, local[x]])),
      set: async (v) => { Object.assign(local, v); changed.push(v); }, remove: async () => {} },
      session: { get: async () => ({}), remove: async () => {} }, onChanged: { addListener: () => {} } },
    runtime: { getManifest: () => ({ version: '0.2.0' }) },
  };
  const ctx = { chrome, document: dom.document, console: { log() {} }, Promise, Object, JSON, Date, String, Array, Number, setTimeout, clearTimeout,
    navigator: {}, fetch: async () => { throw new Error('no network'); }, AbortController };
  ctx.self = ctx;
  vm.createContext(ctx);
  loadHint(ctx);
  for (const f of ['src/delivery.js', 'src/stats.js', 'popup/pair.js', 'options/options.js']) vm.runInContext(read(f), ctx, { filename: f });
  return { els: dom.els, changed };
}
const words = (el) => el.children.filter((c) => c.nodeType === 3).map((c) => c.textContent).join('');

test('⚙: ▶ Add YouTube videos I open is off by default, his own tick when Surasura leaves it to Ukai', async () => {
  const o = options({});
  await settle();
  assert.strictEqual(o.els.youtubeAdd.checked, false);
  assert.strictEqual(o.els.youtubeAdd.disabled, false);
  assert.strictEqual(words(o.els.youtubeLabel), '▶ Add YouTube videos I open');
  assert.ok(!o.els.youtubeLabel.children.some((c) => c.className === 'tag'));
  o.els.youtubeAdd.checked = true;
  await o.els.youtubeAdd.onchange();
  // (since v6 with its change time beside it: UKAI-SYNC-2WAY, test/sync.test.js)
  assert.deepStrictEqual(o.changed.map((x) => Object.keys(x)), [['youtubeAdd', 'youtubeAddAt']]);
  assert.strictEqual(o.changed[0].youtubeAdd, true);
  assert.ok(Number.isInteger(o.changed[0].youtubeAddAt));
});

test('⚙: Surasura\'s say shows in the box, can\'t be changed here, and says where to change it', async () => {
  for (const say of [true, false]) {
    const o = options({ youtubeAdd: !say, surasuraYoutube: say, surasuraAuto: null });
    await settle();
    assert.strictEqual(o.els.youtubeAdd.checked, say);
    assert.strictEqual(o.els.youtubeAdd.disabled, true);
    const tag = o.els.youtubeLabel.children.find((c) => c.className === 'tag');
    assert.strictEqual(tag.textContent, 'set in Surasura');
    assert.strictEqual(o.els.autoRecord.disabled, false, 'Record by itself keeps its own say');
  }
});

// ---- UKAI-YT-AUTO-3b: the review's fixes ----
test('YouTube: the next video already playing when its address comes counts from then (autoplay), not from its next event', () => {
  const B = 'rilgdFUWzt8';
  const p = page(W);
  p.run('src/yt_watch.js');
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' });
  p.video.paused = false;
  p.media('playing', 0, 0);
  p.video.currentSrc = 'blob:https://www.youtube.com/v2';
  p.media('playing', 600, 0); // the next video's own event, the address still the last one's
  p.at(601); p.video.currentTime = 1;
  p.goTo('https://www.youtube.com/watch?v=' + B);
  p.fire('yt-navigate-finish');
  p.message({ ukai: 'yt-page', video: B, audio: 'ja' });
  p.at(900); p.video.currentTime = 300; // played on to here with no event of its own
  p.winFire('pagehide');
  const left = p.sent.filter((m) => m.type === 'watched' && m.done).map((m) => [m.video, m.seconds]);
  assert.deepStrictEqual(left, [[V, 601], [B, 299]]);
});

test('YouTube: seconds played before the page said Japanese wait for it, never thrown away at a hide', () => {
  const p = page(W);
  p.run('src/yt_watch.js');
  p.video.paused = false;
  p.media('playing', 0, 0); // playing before the page's data came
  p.at(100); p.video.currentTime = 100;
  p.document.visibilityState = 'hidden';
  p.fire('visibilitychange');
  assert.deepStrictEqual(p.sent.filter((m) => m.type === 'watched'), [], 'not known Japanese: nothing told yet');
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' });
  p.at(200); p.video.currentTime = 200;
  p.winFire('pagehide');
  assert.deepStrictEqual(p.sent.filter((m) => m.type === 'watched').map((m) => m.seconds), [200]);
});

test('YouTube: a volume slider\'s drag is one look, not one per step', () => {
  const p = page(W);
  p.run('src/yt_watch.js');
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' });
  p.video.paused = false;
  p.media('playing', 0, 0);
  let looks = 0;
  const q = p.document.querySelector;
  p.document.querySelector = (s) => { looks++; return q(s); };
  for (let i = 1; i <= 20; i++) { p.video.volume = 1 - i / 40; p.media('volumechange', i / 10); }
  assert.strictEqual(looks, 0, 'still heard: nothing to do');
  p.video.muted = true;
  p.media('volumechange', 3);
  assert.ok(looks > 0, 'muted: the span closes');
});

test('Chrome started afresh: every video Ukai follows is left, so its report goes', async () => {
  const local = { ytAuto: { [V]: { at: 1, seconds: 400, state: 'removed', left: false, tab: 7 }, abcdefghijk: { at: 1, seconds: 3, state: 'added', left: true } } };
  let chain = Promise.resolve();
  const env = { now: () => 2, get: async (k) => JSON.parse(JSON.stringify(local[k] || null)), set: async (k, v) => { local[k] = v; },
    locked: (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; } };
  assert.strictEqual(await Y.restarted(env), true);
  assert.strictEqual(local.ytAuto[V].left, true);
  assert.strictEqual(await Y.restarted(env), false, 'nothing open: nothing written');
});

test('the risk OK given in Ukai forgets the day-long skip: the refused videos are asked again at their next open', async () => {
  const bg = background({ local: { token: 'T', youtubeAdd: true, ytSkip: { [V]: Date.now() } } });
  assert.deepStrictEqual(await bg.send({ type: 'riskTicked' }), { ok: true });
  assert.deepStrictEqual(bg.chrome.storage.local.o.ytSkip, {});
});

// ---- UKAI-CAPTIONS (CONTRACT.md v11): the automatic add carries the page's own captions ----
const CAP_LINES = [[0.5, 3.2, '文化祭の準備、どこまで進んだ？'], [3.4, 6.1, 'まだ半分くらいかな。'], [6.3, 9.0, '明日までに終わらせよう。']];
const CAP_PAGE = { video: V, live: false, audio: 'ja', tracks: [{ lang: 'ja', asr: false }], title: '文化祭の準備　第3回',
  channel: 'ゆる日本語ラジオ', published: '2026-12-01', seconds: 146 };

test('background: a Surasura at contract 11 gets the tab\'s own captions beside the link; an older one the link alone, its tab never asked', async () => {
  for (const contract of [11, 10]) {
    const bg = background({ contract });
    const toTab = [];
    bg.chrome.tabs.sendMessage = async (id, m) => {
      toTab.push([id, m.type]);
      return m.type === 'ytPage' ? { page: CAP_PAGE } : m.type === 'ytHeard' ? { heard: { lang: 'ja', asr: false, cues: CAP_LINES, script: 'ja' } } : {};
    };
    assert.deepStrictEqual(await bg.send({ type: 'ytOpened', video: V, audio: 'ja' }, bg.fromTab(7, W)), { ok: true, did: 'added' });
    const body = bg.asked.find((a) => a.p === '/v1/youtube').body;
    if (contract === 11) {
      assert.deepStrictEqual([body.auto, body.urls, body.captions.video, body.captions.language, body.captions.asr, body.captions.cues.length],
        [true, [W], V, 'ja', false, 3]);
      assert.ok(toTab.every(([id]) => id === 7), 'only the tab that opened it');
    } else {
      assert.deepStrictEqual(body, { schema: 1, urls: [W], auto: true });
      assert.deepStrictEqual(toTab, []);
    }
  }
});

test('the watch script: a video opened during an ad is told once the ad ends, on the video\'s own events; left during the ad, never', () => {
  const p = page(W, { noTimers: true });
  p.run('src/yt_watch.js');
  p.moviePlayer.className = 'html5-video-player ad-showing';
  p.message({ ukai: 'yt-page', video: V, audio: 'ja' });
  assert.deepStrictEqual(p.sent.filter((m) => m.type === 'ytOpened'), [], 'the player is on the ad: its captions aren\'t the video\'s');
  p.media('playing', 5, 0);
  assert.deepStrictEqual(p.sent.filter((m) => m.type === 'ytOpened'), [], 'still the ad');
  p.moviePlayer.className = 'html5-video-player';
  p.media('playing', 20, 0);
  p.media('timeupdate', 21, 1);
  assert.deepStrictEqual(p.sent.filter((m) => m.type === 'ytOpened'), [{ type: 'ytOpened', video: V, audio: 'ja' }], 'once, after the ad');
  // another tab: he leaves the video while its ad still plays
  const q = page(W, { noTimers: true });
  q.run('src/yt_watch.js');
  q.moviePlayer.className = 'html5-video-player ad-showing';
  q.message({ ukai: 'yt-page', video: V, audio: 'ja' });
  q.goTo('https://www.youtube.com/watch?v=rilgdFUWzt8');
  q.message({ ukai: 'yt-page', video: 'rilgdFUWzt8', audio: 'en' });
  q.moviePlayer.className = 'html5-video-player';
  q.media('playing', 30, 0);
  assert.deepStrictEqual(q.sent.filter((m) => m.type === 'ytOpened'), []);
});
