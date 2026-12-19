// UKAI-SCORE (CONTRACT.md v10), YouTube's captions for the score, rung by rung: (1) what the page's player already
// loaded, heard by the hook — no ask; (2) at the popup's open, the player on that tab asked for its track in the
// library's language, his caption state put back after — once per video a day, never a live stream, never without the
// popup open, nothing from a player without the API; (3) Surasura's downloader, only for a video whose page says its
// audio is Japanese. A translated track never counts.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../src/yt_captions.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const fx = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const V = 'dQw4w9WgXcQ';
const TT = (q) => `https://www.youtube.com/api/timedtext?v=${V}&${q}&fmt=json3`;
const CUES = [[4.1, 7.3, '今日は駅前の喫茶店で友達と待ち合わせです'], [10.6, 13.2, 'ホットコーヒーを二つください']];
const DAY = 24 * 60 * 60 * 1000;

test('a caption answer\'s address: its video, language, automatic or not, translated or not; anything else is none', () => {
  assert.deepStrictEqual(C.trackOf(TT('lang=ja')), { video: V, lang: 'ja', asr: false, tlang: null });
  assert.deepStrictEqual(C.trackOf(TT('lang=ja&kind=asr')), { video: V, lang: 'ja', asr: true, tlang: null });
  assert.strictEqual(C.trackOf(TT('lang=ja&kind=asr&tlang=en')).tlang, 'en');
  assert.strictEqual(C.trackOf(`https://www.youtube.com/youtubei/v1/player?v=${V}&lang=ja`), null);
  assert.strictEqual(C.trackOf(`https://evil.example/api/timedtext?v=${V}&lang=ja`), null);
  assert.strictEqual(C.trackOf('https://www.youtube.com/api/timedtext?v=short&lang=ja'), null);
  assert.strictEqual(C.trackOf('not a url'), null);
});

test('the track kept for a language: a manual one before the automatic one; a translated one never; zh-Hans is zh', () => {
  const asr = { lang: 'ja', asr: true, cues: CUES.concat(CUES) };
  const manual = { lang: 'ja', asr: false, cues: CUES };
  assert.deepStrictEqual(C.best([asr, manual], 'ja'), { lang: 'ja', asr: false, cues: CUES });
  assert.strictEqual(C.best([asr], 'ja').asr, true);
  assert.strictEqual(C.best([Object.assign({}, manual, { tlang: 'ja' })], 'ja'), null);
  assert.strictEqual(C.best([manual], 'zh'), null);
  assert.strictEqual(C.best([{ lang: 'zh-Hans', asr: false, cues: [[0, 1, '你好']] }], 'zh').lang, 'zh-Hans');
  assert.deepStrictEqual(C.pick([{ languageCode: 'ja', kind: 'asr' }, { languageCode: 'en' }, { languageCode: 'ja-JP' }], 'ja'), { languageCode: 'ja-JP' });
  assert.deepStrictEqual(C.pick([{ languageCode: 'ja', kind: 'asr' }], 'ja'), { languageCode: 'ja', kind: 'asr' });
  assert.strictEqual(C.pick([{ languageCode: 'en' }], 'ja'), null);
});

// ---- the ladder, over a fake page ----
const PAGE = { video: V, live: false, audio: 'ja', tracks: [{ lang: 'ja', asr: true }] };
function env({ page = PAGE, heard = [null, null], ask = { asked: true, heard: { lang: 'ja', asr: true, cues: CUES }, restored: true }, open = true, store = {}, now = 1e12 } = {}) {
  const asks = [];
  let h = 0;
  return {
    asks, store,
    page: async () => page,
    heard: async () => heard[Math.min(h++, heard.length - 1)],
    ask: async (lang) => { asks.push(lang); return ask; },
    open: () => open,
    get: async (k) => store[k],
    set: async (k, v) => { store[k] = v; },
    now: () => now,
  };
}

test('rung 1: the page already loaded its Japanese captions (CC on): those, and the player is never asked', async () => {
  const e = env({ heard: [{ lang: 'ja', asr: false, cues: CUES }] });
  const r = await C.ladder(e, V, 'ja');
  assert.deepStrictEqual(plain([r.rung, r.source, r.asr, r.cues]), [1, 'page', false, CUES]);
  assert.deepStrictEqual(e.asks, []);
  assert.deepStrictEqual(e.store, {}, 'no ask spent');
});

test('rung 2: nothing heard, the player is asked once; a second popup the same day asks no more (rung 3 then)', async () => {
  const store = {};
  const e = env({ store });
  const r = await C.ladder(e, V, 'ja');
  assert.deepStrictEqual(plain([r.rung, r.source, r.asr, r.cues]), [2, 'player', true, CUES]);
  assert.deepStrictEqual(e.asks, ['ja']);
  assert.strictEqual(store.ytScore[V], 1e12);
  const again = env({ store, now: 1e12 + DAY - 1 });
  const r2 = await C.ladder(again, V, 'ja');
  assert.deepStrictEqual(again.asks, [], 'never twice a day for one video');
  assert.strictEqual(r2.rung, 3, 'its audio is Japanese: Surasura\'s downloader');
  assert.ok(r2.log.includes('player: asked already today'));
  const other = env({ store, page: Object.assign({}, PAGE, { video: 'k3GuCkTa3V4' }) });
  await C.ladder(other, 'k3GuCkTa3V4', 'ja');
  assert.deepStrictEqual(other.asks, ['ja'], 'another video is its own');
  const tomorrow = env({ store, now: 1e12 + DAY });
  await C.ladder(tomorrow, V, 'ja');
  assert.deepStrictEqual(tomorrow.asks, ['ja'], 'a day later: asked again');
});

test('rung 2 heard nothing in time, but the hook heard it a moment later: still the player\'s', async () => {
  const e = env({ heard: [null, { lang: 'ja', asr: false, cues: CUES }], ask: { asked: true, heard: null, restored: true } });
  const r = await C.ladder(e, V, 'ja');
  assert.deepStrictEqual([r.rung, r.source], [2, 'player']);
});

test('a player without the API (YouTube renamed it) gives nothing: rung 3 takes over, and the day\'s ask is not spent', async () => {
  const store = {};
  const e = env({ store, ask: { asked: false, why: 'no player API' } });
  const r = await C.ladder(e, V, 'ja');
  assert.strictEqual(r.rung, 3);
  assert.ok(r.log.some((l) => /not asked \(no player API\)/.test(l)), 'the run log says which rung answered');
  assert.deepStrictEqual(store.ytScore, {});
});

test('nothing from the page or the player and audio YouTube doesn\'t call Japanese: no download, "turn on captions"', async () => {
  const e = env({ page: Object.assign({}, PAGE, { audio: 'other', tracks: [{ lang: 'ja', asr: false }] }), ask: { asked: true, heard: null, restored: true } });
  assert.strictEqual((await C.ladder(e, V, 'ja')).none, 'captions');
  const zh = env({ page: { video: V, live: false, audio: null, tracks: [{ lang: 'zh-Hans', asr: false }] }, ask: { asked: true, heard: null, restored: true } });
  assert.strictEqual((await C.ladder(zh, V, 'zh')).none, 'captions', 'the downloader is for Japanese audio only');
});

test('never for a live stream, never for a video with no captions in the language, never once the popup has closed', async () => {
  const live = env({ page: Object.assign({}, PAGE, { live: true }) });
  assert.strictEqual((await C.ladder(live, V, 'ja')).none, 'live');
  const none = env({ page: Object.assign({}, PAGE, { tracks: [{ lang: 'en', asr: true }] }) });
  assert.strictEqual((await C.ladder(none, V, 'ja')).none, 'no-captions');
  const closed = env({ open: false });
  assert.strictEqual((await C.ladder(closed, V, 'ja')).none, 'closed');
  for (const e of [live, none, closed]) assert.deepStrictEqual(e.asks, []);
  const gone = env({ page: null });
  assert.strictEqual((await C.ladder(gone, V, 'ja')).none, 'no-page');
  const stale = env({ page: Object.assign({}, PAGE, { video: 'k3GuCkTa3V4' }) }); // the page's data still the last video's
  assert.strictEqual((await C.ladder(stale, V, 'ja')).none, 'no-page');
});

test('the day\'s record keeps the last 200 videos and forgets a day-old ask', async () => {
  const store = { ytScore: { old: 1e12 - DAY - 1 } };
  for (let i = 0; i < 205; i++) await C.claim({ get: async (k) => store[k], set: async (k, v) => { store[k] = v; }, now: () => 1e12 + i }, 'v' + i);
  const keys = Object.keys(store.ytScore);
  assert.strictEqual(keys.length, 200);
  assert.ok(!keys.includes('old') && !keys.includes('v0') && keys.includes('v204'));
});

// ---- rung 2 in the page: src/sites/youtube_page.js `captions` over a fake player ----
// `had`: the caption track he has on (null: off); `api`: false for a player without setOption; `answers`: the player
// loads the track (the hook then hears its answer)
function youtubePage({ had = null, api = true, live = false, tracks = [{ languageCode: 'ja', kind: 'asr' }, { languageCode: 'en' }], answers = true, ad = false, saved = {} } = {}) {
  const store = Object.assign({}, saved);
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const calls = [];
  const listeners = [];
  const styles = [];
  const state = {}; // `state.now`: what the player shows once the ask is over (a late answer; a tab moved on)
  const win = {
    postMessage(m) { setImmediate(() => listeners.slice().forEach((l) => l({ source: win, data: m }))); },
    addEventListener(t, l) { if (t === 'message') listeners.push(l); },
    removeEventListener(t, l) { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); },
  };
  const pr = { videoDetails: { videoId: V, isLive: live, title: '文化祭の準備　第3回', author: 'ゆる日本語ラジオ', lengthSeconds: '146' },
    microformat: { playerMicroformatRenderer: { publishDate: '2026-12-01T05:00:00-08:00' } },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } } };
  const player = {
    getPlayerResponse: () => pr,
    getOption: (m, k) => { calls.push(['getOption', m, k]); return 'now' in state ? state.now : had || {}; },
    loadModule: (m) => { calls.push(['loadModule', m]); store['yt-player-caption-persistence'] = 'ON'; store['yt-player-caption-sticky-language'] = 'ja'; }, // (YouTube saves CC on, as the probe saw)
    classList: { contains: (c) => ad && c === 'ad-showing' },
    unloadModule: (m) => calls.push(['unloadModule', m]),
  };
  if (api) {
    player.setOption = (m, k, v) => {
      calls.push(['setOption', m, k, plain(v)]);
      // the player fetches the track (the hook, its answer); Ukai's own ask is the one with languageCode ja
      if (answers && v.languageCode === 'ja') {
        win.postMessage({ source: 'surasura-hook', kind: 'timedtext', url: TT('lang=ja' + (v.kind === 'asr' ? '&kind=asr' : '')), body: fx('sample.json3') });
      }
    };
  }
  const head = { appendChild: (s) => { styles.push(s); s.removed = false; s.remove = () => { s.removed = true; }; } };
  const document = {
    getElementById: (id) => (id === 'movie_player' ? player : null),
    createElement: () => ({}), head, documentElement: head, addEventListener: () => {},
  };
  const realSet = setTimeout;
  const ctx = {
    window: win, document, location: { href: 'https://www.youtube.com/watch?v=' + V, origin: 'https://www.youtube.com' },
    URL, Object, JSON, Promise, String, Array, localStorage,
    setTimeout: (f, ms) => realSet(f, Math.min(ms, 40)), clearTimeout,
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ['src/yt_auto.js', 'src/yt_captions.js', 'src/sites/youtube_page.js']) vm.runInContext(read(f), ctx, { filename: f });
  let seq = 0;
  const op = (name, args) => new Promise((resolve) => {
    const id = ++seq;
    const on = (ev) => { if (ev.data && ev.data.source === 'surasura-reply' && ev.data.id === id) { win.removeEventListener('message', on); resolve(plain(ev.data)); } };
    win.addEventListener('message', on);
    win.postMessage({ source: 'surasura-cmd', id, op: name, args });
  });
  return { op, calls, styles, ctx, store, state };
}

test('rung 2, captions off: the player loads its Japanese track (automatic here), it is heard, and captions go off again', async () => {
  const p = youtubePage();
  const r = await p.op('captions', { lang: 'ja' });
  assert.deepStrictEqual(r.result, { asked: true, heard: true, restored: true, why: null });
  assert.deepStrictEqual(p.calls, [
    ['getOption', 'captions', 'track'],
    ['loadModule', 'captions'],
    ['setOption', 'captions', 'track', { languageCode: 'ja', kind: 'asr' }],
    ['unloadModule', 'captions'], // off again, as he had it
  ]);
  assert.strictEqual(p.styles.length, 1, 'the caption window hidden meanwhile (never the video)');
  assert.match(p.styles[0].textContent, /caption-window[^{]*\{ visibility: hidden !important; \}/);
  assert.doesNotMatch(p.styles[0].textContent, /video/);
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(p.styles[0].removed, true, 'and shown again after');
  assert.strictEqual('UkaiYtCaptions' in p.ctx, false, 'the page never sees Ukai\'s functions');
});

test('rung 2 with his own track on (English): the manual Japanese track is asked, then his English track put back', async () => {
  const had = { languageCode: 'en', languageName: 'English' };
  const p = youtubePage({ had, tracks: [{ languageCode: 'ja', kind: 'asr' }, { languageCode: 'ja' }, { languageCode: 'en' }] });
  const r = await p.op('captions', { lang: 'ja' });
  assert.strictEqual(r.result.restored, true);
  const sets = p.calls.filter((c) => c[0] === 'setOption').map((c) => c[3]);
  assert.deepStrictEqual(sets, [{ languageCode: 'ja' }, had], 'the manual track before the automatic one; then his own');
  assert.ok(!p.calls.some((c) => c[0] === 'unloadModule'));
});

test('rung 2: a player that loads nothing in time answers "not heard", and his state still goes back', async () => {
  const p = youtubePage({ answers: false });
  const r = await p.op('captions', { lang: 'ja' });
  assert.deepStrictEqual(r.result, { asked: true, heard: false, restored: true, why: null });
  assert.deepStrictEqual(p.calls.at(-1), ['unloadModule', 'captions']);
});

test('rung 2 is not tried: a player without setOption, a live stream, no track in the language', async () => {
  for (const [opts, why] of [[{ api: false }, 'no player API'], [{ live: true }, 'live'], [{ tracks: [{ languageCode: 'en' }] }, 'no track']]) {
    const p = youtubePage(opts);
    const r = await p.op('captions', { lang: 'ja' });
    assert.deepStrictEqual(r.result, { asked: false, why }, why);
    assert.ok(!p.calls.some((c) => ['loadModule', 'setOption', 'unloadModule'].includes(c[0])), why + ': the player untouched');
    assert.strictEqual(p.styles.length, 0);
  }
});

test('the page\'s facts for the ladder: live or not, the audio rule, the caption tracks by language', async () => {
  const p = youtubePage();
  const r = await p.op('page');
  assert.deepStrictEqual(r.result, { video: V, live: false, audio: 'ja', tracks: [{ lang: 'ja', asr: true }, { lang: 'en', asr: false }],
    title: '文化祭の準備　第3回', channel: 'ゆる日本語ラジオ', published: '2026-12-01', seconds: 146 }); // (UKAI-CAPTIONS: the header's facts)
  const live = await youtubePage({ live: true }).op('page');
  assert.strictEqual(live.result.audio, null, 'a stream live now: no audio rule, no transcript yet');
});

// ---- Ukai's world on the page: src/yt_score.js keeps what the hook heard, answers the popup only ----
function ukaiWorld() {
  const listeners = [];
  let onMsg = null;
  const win = {
    postMessage(m) { setImmediate(() => listeners.forEach((l) => l({ source: win, data: m }))); },
    addEventListener(t, l) { if (t === 'message') listeners.push(l); },
  };
  const ctx = {
    window: win, location: { href: 'https://www.youtube.com/watch?v=' + V, origin: 'https://www.youtube.com' }, URL, Object, JSON, Promise, String, Array, Map,
    setTimeout, clearTimeout, chrome: { runtime: { onMessage: { addListener: (f) => { onMsg = f; } } } },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ['src/parsers.js', 'src/yt_captions.js', 'src/yt_score.js']) vm.runInContext(read(f), ctx, { filename: f });
  const hook = async (url, body) => { win.postMessage({ source: 'surasura-hook', kind: 'timedtext', url, body }); await new Promise((r) => setTimeout(r, 10)); };
  const ask = (m, sender = {}) => new Promise((resolve) => { if (!onMsg(m, sender, (r) => resolve(plain(r)))) setImmediate(() => resolve(undefined)); });
  return { hook, ask };
}

test('what the hook heard reaches the popup as cues; a translated track is dropped; another page can\'t ask', async () => {
  const w = ukaiWorld();
  await w.hook(TT('lang=en&tlang=ja'), fx('sample.json3')); // English captions machine-translated to Japanese: never
  assert.deepStrictEqual(await w.ask({ type: 'ytHeard', lang: 'ja' }), { heard: null });
  await w.hook(TT('lang=ja&kind=asr'), fx('sample.srv3'));
  const r = await w.ask({ type: 'ytHeard', lang: 'ja' });
  assert.strictEqual(r.heard.asr, true);
  assert.strictEqual(r.heard.cues[1][2], '傘を持ってくればよかった');
  await w.hook(TT('lang=ja'), fx('sample.json3'));
  assert.strictEqual((await w.ask({ type: 'ytHeard', lang: 'ja' })).heard.asr, false, 'the manual track before the automatic');
  assert.strictEqual(await w.ask({ type: 'ytHeard', lang: 'ja' }, { tab: { id: 3 } }), undefined, 'a page\'s message is not the popup');
});

test('the watch-time script pauses its video for ▶ Study this now, on the popup\'s word only', () => {
  const src = read('src/yt_watch.js');
  assert.match(src, /m\.type !== 'ytPause' \|\| \(sender && sender\.tab\)/);
  assert.match(src, /if \(v\) v\.pause\(\);/);
});

test('none of the new YouTube code fetches anything itself (Ukai talks to 127.0.0.1 only)', () => {
  for (const f of ['src/yt_captions.js', 'src/yt_score.js', 'src/sites/youtube_page.js', 'popup/score.js']) {
    assert.doesNotMatch(read(f), /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|importScripts/, f);
  }
});

test('the put-back also puts YouTube\'s saved caption choice back: CC off stays off for the next video (the probe, 12-17)', async () => {
  const p = youtubePage({ saved: { 'yt-player-caption-persistence': 'OFF', 'yt-player-caption-sticky-language': 'en' } });
  const r = (await p.op('captions', { lang: 'ja' })).result;
  assert.ok(r.asked && r.restored);
  assert.deepStrictEqual(p.store, { 'yt-player-caption-persistence': 'OFF', 'yt-player-caption-sticky-language': 'en' });
  const q = youtubePage({}); // nothing saved before: nothing saved after
  await q.op('captions', { lang: 'ja' });
  assert.deepStrictEqual(q.store, {});
});

test('during an ad the player is never asked (it would load the ad\'s captions)', async () => {
  const p = youtubePage({ ad: true });
  const r = (await p.op('captions', { lang: 'ja' })).result;
  assert.deepStrictEqual([r.asked, r.why], [false, 'ad']);
  assert.ok(!p.calls.some((c) => ['loadModule', 'setOption'].includes(c[0])));
});

test('a learner\'s track with no top-level languageCode (a translation) is put back, never turned off', async () => {
  const had = { translationLanguage: { languageCode: 'en' }, vss_id: '.ja' };
  const p = youtubePage({ had });
  await p.op('captions', { lang: 'ja' });
  assert.deepStrictEqual(p.calls.at(-1), ['setOption', 'captions', 'track', had]);
  assert.ok(!p.calls.some((c) => c[0] === 'unloadModule'));
});

test('the ladder: an ad gives the day\'s ask back and downloads nothing; an ask that throws falls through, never escapes', async () => {
  const C = require('../src/yt_captions.js');
  const mem = {};
  const env = (ask) => ({ page: async () => ({ video: V, live: false, audio: 'ja', tracks: [{ lang: 'ja', asr: true }] }),
    heard: async () => null, ask, open: () => true, get: async (k) => mem[k], set: async (k, v) => { mem[k] = v; }, now: () => 1e12 });
  const r = await C.ladder(env(async () => ({ asked: false, why: 'ad' })), V, 'ja');
  assert.strictEqual(r.none, 'captions');
  assert.ok(!(V in (mem.ytScore || {})));
  const t = await C.ladder(env(async () => { throw new Error('the tab went'); }), V, 'ja');
  assert.strictEqual(t.rung, 3);
});

// UKAI-CAPTIONS: the automatic add asks the player while he watches, so his captions are looked at again once it settled
const afterSettle = () => new Promise((r) => setTimeout(r, 120)); // (the harness's timers run within 40 ms)
const since = (p, n) => p.calls.slice(n).filter((c) => c[0] !== 'getOption');

test('settled: a caption answer that came late and turned CC on, when he had it off, is turned off again', async () => {
  const p = youtubePage();
  await p.op('captions', { lang: 'ja' });
  const n = p.calls.length;
  p.state.now = { languageCode: 'ja', kind: 'asr' }; // the player put the track on after Ukai's put-back
  await afterSettle();
  assert.deepStrictEqual(since(p, n)[0], ['unloadModule', 'captions']);
});

test('settled: his own track is put back when the player shows another, or none; left alone when it shows his', async () => {
  const had = { languageCode: 'en', languageName: 'English' };
  for (const now of [{ languageCode: 'ja' }, {}]) {
    const p = youtubePage({ had, tracks: [{ languageCode: 'ja' }, { languageCode: 'en' }] });
    await p.op('captions', { lang: 'ja' });
    const n = p.calls.length;
    p.state.now = now;
    await afterSettle();
    assert.deepStrictEqual(since(p, n)[0], ['setOption', 'captions', 'track', had], JSON.stringify(now));
  }
  const p = youtubePage({ had, tracks: [{ languageCode: 'ja' }, { languageCode: 'en' }] });
  await p.op('captions', { lang: 'ja' });
  const n = p.calls.length;
  await afterSettle();
  assert.deepStrictEqual(since(p, n), [], 'his own track showing: nothing done');
});

test('settled: a tab that moved on to another video is never touched', async () => {
  const p = youtubePage();
  await p.op('captions', { lang: 'ja' });
  const n = p.calls.length;
  p.ctx.location.href = 'https://www.youtube.com/watch?v=rilgdFUWzt8';
  p.state.now = { languageCode: 'ja', kind: 'asr' };
  await afterSettle();
  assert.deepStrictEqual(p.calls.slice(n), []);
});
