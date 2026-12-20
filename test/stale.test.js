// UKAI-STALE (2026-12-19, Sonic's laptop on Surasura 3.0.28.1): Chrome ran the Ukai worker from before the install —
// the files on disk were new, the manifest still said 0.2.0 — and that old worker sent a YouTube video with no
// captions in YouTube's wait, so Surasura kept it (⏳ on its way) and nothing ever sent it again. Two halves here:
// (1) src/build.js, a worker older than its folder reloads itself once a build, and the wiring in src/background.js,
// popup/popup.js and src/delivery.js (hello's `ukai_build`); (2) src/yt_auto.js heldCaptions, a video Surasura holds
// takes its page's captions, and the wiring through statsFor and the popup's line.
//
// What a wrong answer would cost a learner: an Ukai stuck on old code until he thinks to press Reload (he never
// would); a reload loop that keeps killing his tabs' Ukai; a reload in the middle of a clip run; a video stuck on
// ⏳ for the hour of YouTube's wait while its captions are on his screen; the same captions posted every minute.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const B = require('../src/build.js');
const Y = require('../src/yt_auto.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const settle = async () => { for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r)); };

// ---- src/build.js: the compare ----
test('a version is one to four whole parts of at most 65535; anything else is none', () => {
  assert.deepStrictEqual(B.parse('0.2.0.431'), [0, 2, 0, 431]);
  assert.deepStrictEqual(B.parse('1'), [1, 0, 0, 0]);
  for (const bad of [null, undefined, '', '0.2.0.431.1', '0.2.x', ' 0.2', '0.2.', '65536', '1.70000', 7, {}, ['0', '2'], '0.2.0\n']) {
    assert.strictEqual(B.parse(bad), null, JSON.stringify(bad));
  }
});

test('newer: part by part, a missing part is 0; garbage on either side is never newer', () => {
  assert.ok(B.newer('0.2.0.431', '0.2.0'));
  assert.ok(B.newer('0.2.0.431', '0.2.0.430'));
  assert.ok(B.newer('0.10.0', '0.9.99.999'));
  assert.ok(!B.newer('0.2.0', '0.2.0.0'));
  assert.ok(!B.newer('0.2.0.430', '0.2.0.431'));
  for (const [a, b] of [['garbage', '0.2.0'], ['0.2.0.431', 'garbage'], [null, '0.2.0'], ['0.2.0.431', undefined]]) {
    assert.ok(!B.newer(a, b), `${a} vs ${b}`);
  }
});

test('the folder\'s manifest decides; Surasura\'s word only when the folder can\'t be read', () => {
  assert.strictEqual(B.target('0.2.0', '0.2.0.431', null), '0.2.0.431');
  assert.strictEqual(B.target('0.2.0', '0.2.0', '0.2.0.431'), null, 'another folder loaded: a reload brings nothing');
  assert.strictEqual(B.target('0.2.0', null, '0.2.0.431'), '0.2.0.431');
  assert.strictEqual(B.target('0.2.0', 'garbage', '0.2.0.431'), '0.2.0.431');
  assert.strictEqual(B.target('0.2.0.431', '0.2.0.431', '0.2.0.431'), null);
  assert.strictEqual(B.target('0.2.0.500', '0.2.0.431', '0.2.0.431'), null, 'a newer one running (a dev checkout): left');
  assert.strictEqual(B.target('garbage', '0.2.0.431', '0.2.0.431'), null);
});

function buildEnv({ loaded = '0.2.0', disk = '0.2.0.431', said = '0.2.0.431', unpacked = true, busy = false } = {}) {
  const local = {};
  const e = {
    local, reloads: 0, busyNow: busy, loadedNow: loaded, diskNow: disk,
    loaded: () => e.loadedNow,
    disk: async () => { if (e.diskNow instanceof Error) throw e.diskNow; return e.diskNow; },
    said: async () => said,
    unpacked: async () => unpacked,
    busy: async () => e.busyNow,
    get: async (k) => local[k],
    set: async (k, v) => { local[k] = JSON.parse(JSON.stringify(v)); },
    reload: async () => { e.reloads++; },
    now: () => 5000,
  };
  return e;
}

test('an older build reloads once; the same build after it never reloads again (no loop)', async () => {
  const e = buildEnv();
  assert.strictEqual(await B.check(e), 'reloaded');
  assert.deepStrictEqual([e.reloads, e.local.ukaiReload], [1, { to: '0.2.0.431', from: '0.2.0', at: 5000 }]);
  // the reload brought nothing (a folder Chrome reads from elsewhere): asked again, never reloaded again
  assert.strictEqual(await B.check(e), 'tried');
  assert.strictEqual(await B.check(e), 'tried');
  assert.strictEqual(e.reloads, 1);
  // it did come: the same build running, nothing to do
  e.loadedNow = '0.2.0.431';
  assert.strictEqual(await B.check(e), 'same');
  // the next vendoring: once more, once
  e.diskNow = '0.2.0.440';
  assert.strictEqual(await B.check(e), 'reloaded');
  assert.strictEqual(await B.check(e), 'tried');
  assert.strictEqual(e.reloads, 2);
});

test('the same build never reloads; garbage or missing values never reload', async () => {
  for (const o of [{ loaded: '0.2.0.431' }, { loaded: '0.2.0.431', disk: null, said: null },
    { loaded: 'garbage' }, { disk: 'garbage', said: 'garbage' }, { disk: null, said: null }, { disk: null, said: 7 },
    { disk: new Error('fetch failed'), said: '0.2.0' }]) {
    const e = buildEnv(o);
    assert.strictEqual(await B.check(e), 'same', JSON.stringify(o));
    assert.strictEqual(e.reloads, 0);
  }
  const e = buildEnv({ disk: new Error('fetch failed') }); // the folder unreadable: Surasura's word stands
  assert.strictEqual(await B.check(e), 'reloaded');
});

test('Surasura\'s build newer but the folder not: said, never reloaded (Ukai loaded from another folder)', async () => {
  const e = buildEnv({ disk: '0.2.0' });
  assert.strictEqual(await B.check(e), 'elsewhere');
  assert.strictEqual(e.reloads, 0);
});

test('never under a run; once it ends, reloaded; never a store-installed Ukai', async () => {
  const e = buildEnv({ busy: true });
  assert.strictEqual(await B.check(e), 'busy');
  assert.deepStrictEqual([e.reloads, e.local.ukaiReload], [0, undefined], 'a busy look marks nothing');
  e.busyNow = false;
  assert.strictEqual(await B.check(e), 'reloaded');
  const packed = buildEnv({ unpacked: false });
  assert.strictEqual(await B.check(packed), 'packed');
  assert.strictEqual(packed.reloads, 0);
});

// ---- the worker: src/background.js ----
function store(init) {
  const o = Object.assign({}, init);
  return { o, get: async (k) => (k == null ? Object.assign({}, o) : Object.fromEntries([].concat(k).filter((x) => x in o).map((x) => [x, o[x]]))),
    set: async (v) => { Object.assign(o, JSON.parse(JSON.stringify(v))); }, remove: async (k) => { [].concat(k).forEach((x) => delete o[x]); } };
}
function event(on, name) {
  const fs_ = [];
  on[name] = (...a) => fs_.slice().map((f) => f(...a))[0];
  return { addListener: (f, ...rest) => { if (rest.length) throw new TypeError('This event does not support filters'); fs_.push(f); },
    removeListener: (f) => { const i = fs_.indexOf(f); if (i >= 0) fs_.splice(i, 1); } };
}
const YT_VIDEO = 'FqByBF5CgE0'; // (the laptop's video)
const YT_URL = 'https://www.youtube.com/watch?v=' + YT_VIDEO;
const CUES = [[4.1, 7.3, '今日は駅前の喫茶店で友達と待ち合わせです'], [10.6, 13.2, 'ホットコーヒーを二つください'], [15.0, 18.4, '窓際の席が空いていますか']];
const HELD = { ok: true, in_library: true, language: 'ja', pending: 'held', pct: null, fresh: true, why: null };
const IN = { ok: true, in_library: true, language: 'ja', pct: 88, band: 'ok', score: 'words', new: 6, new_words: ['喫茶店'], new_more: 5,
  young_words: [], young_more: 0, cards: 0, fresh: true, why: null };

// `loaded` the version running, `disk` the folder's manifest; `door(path, body)` Surasura's answers
function load({ loaded = '0.2.0.431', disk = '0.2.0.431', local = { token: 'T' }, session = {}, installType = 'development',
  tabs = [{ id: 7, url: YT_URL }], page = {}, door = () => [200, IN] } = {}) {
  const on = {}, posts = [], asked = [], tabMsgs = [];
  let reloads = 0;
  const tabOf = (id) => { const t = tabs.find((x) => x.id === id); if (!t) throw new Error('No tab with id: ' + id); return t; };
  const P = Object.assign({ page: { video: YT_VIDEO, live: false, tracks: [{ lang: 'ja', asr: false }], title: '駅前の喫茶店', channel: 'ゆる日本語ラジオ', seconds: 600 },
    heard: { lang: 'ja', asr: false, script: 'ja', cues: CUES } }, page);
  const chrome = {
    storage: { local: store(local), session: store(session), onChanged: event(on, 'storage') },
    runtime: { getManifest: () => ({ version: loaded, host_permissions: [], content_scripts: [] }), onMessage: event(on, 'message'),
      onStartup: event(on, 'startup'), getContexts: async () => [], sendMessage: async () => ({ ok: true }),
      getURL: (p) => 'chrome-extension://kbmfpngjjgdllneeigpgjifpgocmfgmb/' + p, reload: () => { reloads++; } },
    management: { getSelf: async () => ({ installType }) },
    alarms: { create: () => {}, clear: async () => {}, onAlarm: event(on, 'alarm') },
    tabs: { query: async () => tabs.slice(), get: async (id) => Object.assign({}, tabOf(id)), update: async () => {},
      sendMessage: async (id, m) => { tabMsgs.push([id, m.type]); return m.type === 'ytPage' ? { page: P.page } : m.type === 'ytHeard' ? { heard: P.heard } : {}; },
      onUpdated: event(on, 'updated'), onRemoved: event(on, 'tabRemoved') },
    windows: { create: async () => ({}), get: async () => { throw new Error('No window'); }, update: async () => {}, remove: async () => {}, onRemoved: event(on, 'removed') },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setBadgeTextColor: async () => {} },
    commands: { getAll: async () => [] },
  };
  const fetchFn = async (url, opts = {}) => {
    if (url === chrome.runtime.getURL('manifest.json')) {
      if (disk instanceof Error) throw disk;
      return { ok: true, status: 200, json: async () => ({ manifest_version: 3, version: disk }) };
    }
    if (!url.startsWith('http://127.0.0.1:27631/')) throw new Error('refused');
    const p = url.replace('http://127.0.0.1:27631', '');
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    if (p === '/v1/youtube') posts.push(body); else asked.push(p);
    const [status, b] = p === '/v1/hello' ? [200, { app: 'surasura', contract: 12, ukai_build: disk }] : await door(p, body);
    return { ok: status === 200, status, json: async () => b };
  };
  const ctx = { chrome, console: { log() {} }, TextEncoder, URL, encodeURIComponent, JSON, Promise, Date, Object, Array, Set, Map, String, Number, Error,
    setTimeout, clearTimeout, fetch: fetchFn, AbortController };
  ctx.self = ctx;
  ctx.importScripts = (...names) => names.forEach((n) => vm.runInContext(read('src/' + n), ctx, { filename: n }));
  vm.createContext(ctx);
  vm.runInContext(read('src/background.js'), ctx, { filename: 'background.js' });
  const send = (m, sender = {}) => new Promise((resolve) => { if (!on.message(m, sender, (r) => resolve(JSON.parse(JSON.stringify(r))))) resolve(undefined); });
  return { chrome, on, posts, asked, tabMsgs, send, reloads: () => reloads, ctx };
}

test('the worker\'s start: an older build than its folder reloads itself once, and the next start never again', async () => {
  const bg = load({ loaded: '0.2.0', disk: '0.2.0.431' });
  await settle();
  assert.strictEqual(bg.reloads(), 1);
  assert.strictEqual(bg.chrome.storage.local.o.ukaiReload.to, '0.2.0.431');
  // the same folder, the reload brought nothing new (a stale copy elsewhere): the next start, the minute's look — none
  const again = load({ loaded: '0.2.0', disk: '0.2.0.431', local: { token: 'T', ukaiReload: bg.chrome.storage.local.o.ukaiReload } });
  again.on.alarm({ name: 'flush' });
  await settle();
  assert.strictEqual(again.reloads(), 0);
});

test('the worker: the same build never reloads; a store Ukai never; never under a clip run', async () => {
  for (const o of [{ loaded: '0.2.0.431', disk: '0.2.0.431' }, { loaded: '0.2.0', disk: '0.2.0.431', installType: 'normal' },
    { loaded: '0.2.0', disk: '0.2.0.431', session: { own: { 9: 90 } }, tabs: [{ id: 7, url: YT_URL }, { id: 9, url: 'https://www.netflix.com/watch/81947283' }] }]) {
    const bg = load(o);
    bg.on.alarm({ name: 'flush' });
    await settle();
    assert.strictEqual(bg.reloads(), 0, JSON.stringify(o));
  }
});

test('hello keeps Surasura\'s word of its build (only a version), and a new word is looked at at once', async () => {
  const bg = load({ loaded: '0.2.0.431', disk: new Error('the folder can\'t be read') });
  await settle();
  assert.strictEqual(bg.reloads(), 0);
  const D = bg.ctx.SurasuraDelivery;
  const hi = async (said) => D.hello(async () => ({ ok: true, status: 200, json: async () => ({ app: 'surasura', contract: 12, ukai_build: said }) }));
  await hi('0.2.0.431');
  assert.strictEqual(bg.chrome.storage.local.o.surasuraBuild, '0.2.0.431');
  for (const bad of [7, null, 'x'.repeat(40)]) {
    await hi(bad);
    assert.ok(!('surasuraBuild' in bg.chrome.storage.local.o), JSON.stringify(bad));
  }
  await hi('0.2.0.440'); // a newer Surasura vendoring: the worker (its storage event) reloads for it
  bg.on.storage({ surasuraBuild: { newValue: '0.2.0.440' } }, 'local');
  await settle();
  assert.strictEqual(bg.reloads(), 1);
});

test('the worker: Record by itself\'s window closed (its entry left in own) is no run: the reload goes ahead', async () => {
  // review (UKAI-STALE s2): 'own' is never pruned, so counting its entries held every reload back after one run's window
  const bg = load({ loaded: '0.2.0', disk: '0.2.0.431', session: { own: { 9: 90 } } });
  await settle();
  assert.strictEqual(bg.reloads(), 1);
});

test('running: a lent tab, a pairing, Ukai\'s own window still open or the recorder running; never a closed window\'s entry', async () => {
  const fake = ({ session = {}, alive = [], recorder = { ok: true } } = {}) => ({
    storage: { session: store(session) },
    tabs: { get: async (id) => { if (!alive.includes(id)) throw new Error('No tab with id: ' + id); return { id }; } },
    runtime: { sendMessage: async () => { if (recorder instanceof Error) throw recorder; return recorder; } },
  });
  for (const [o, want] of [
    [{}, false],
    [{ session: { own: { 9: 90 } } }, false],                                  // (its window closed: the entry stays)
    [{ session: { own: { 9: 90, 12: 91 } }, alive: [12] }, true],
    [{ session: { lent: { tabId: 3, left: false } } }, true],
    [{ session: { lent: { tabId: 3, left: true } } }, false],
    [{ session: { pending: { pair: 'p1' } } }, true],
    [{ recorder: { state: 'running' } }, true],                              // (a lent tab left, its capture still going)
    [{ recorder: { state: 'finished' } }, false],
    [{ recorder: new Error('Could not establish connection. Receiving end does not exist.') }, false],
  ]) {
    assert.strictEqual(await B.running(fake(o)), want, JSON.stringify(o));
  }
});

test('the popup loads the build check before itself, and the store zip carries it', () => {
  const html = read('popup/popup.html');
  assert.ok(html.indexOf('../src/build.js') > 0 && html.indexOf('../src/build.js') < html.indexOf('popup.js"'));
  assert.ok(/importScripts\([^)]*'build\.js'/.test(read('src/background.js')));
  const { stage } = require('../tools/pack.js');
  assert.ok(stage(path.join(__dirname, '..')).has('src/build.js'));
});

// ---- src/yt_auto.js heldCaptions: a held video takes its page's captions ----
function heldEnv({ token = 'T', tab = 7, caps = { schema: 1, video: YT_VIDEO, language: 'ja', asr: false, cues: CUES }, followed = false,
  post = () => ({ status: 'ok', queued: 1, from: 'captions', added: 1, asr: false }) } = {}) {
  const session = {};
  let now = 1000000;
  const e = {
    session, did: { posts: [], looks: 0 },
    now: () => now, tick: (ms) => { now += ms; },
    get: async (k) => session[k], set: async (k, v) => { session[k] = JSON.parse(JSON.stringify(v)); },
    token: async () => token,
    tabOf: async () => tab,
    captions: async (t, video, lang) => { e.did.looks++; return typeof caps === 'function' ? caps(lang) : caps; },
    followed: async () => followed,
    post: async (tk, url, auto, c) => { e.did.posts.push({ tk, url, auto, c }); return post(); },
  };
  return e;
}

test('a held video with captions on its page: sent beside its link, at once, and not throttled after', async () => {
  const e = heldEnv();
  assert.strictEqual(await Y.heldCaptions(e, YT_VIDEO, 'ja'), 'sent');
  assert.deepStrictEqual(e.did.posts.map((p) => [p.url, p.auto, p.c.cues.length]), [['https://www.youtube.com/watch?v=' + YT_VIDEO, false, 3]]);
  assert.deepStrictEqual(e.session.ytHeldTried, {});
  const auto = heldEnv({ followed: true }); // Ukai's automatic add of it: sent as one (Surasura keeps how it was kept)
  await Y.heldCaptions(auto, YT_VIDEO, 'ja');
  assert.strictEqual(auto.did.posts[0].auto, true);
});

test('a Chinese library\'s held video asks its page for Chinese captions', async () => {
  const e = heldEnv({ caps: (lang) => ({ schema: 1, video: YT_VIDEO, language: lang, asr: false, cues: [[1, 2, '我们今天去夜市吃东西'], [3, 4, '这个多少钱'], [5, 6, '太好吃了']] }) });
  assert.strictEqual(await Y.heldCaptions(e, YT_VIDEO, 'zh'), 'sent');
  assert.strictEqual(e.did.posts[0].c.language, 'zh');
});

test('no captions on the page: nothing posted, and not looked at again for a minute', async () => {
  const e = heldEnv({ caps: null });
  assert.strictEqual(await Y.heldCaptions(e, YT_VIDEO, 'ja'), 'none');
  assert.deepStrictEqual([e.did.posts.length, e.did.looks], [0, 1]);
  assert.strictEqual(await Y.heldCaptions(e, YT_VIDEO, 'ja'), 'soon');
  assert.strictEqual(e.did.looks, 1);
  e.tick(Y.HELD_AGAIN_MS);
  assert.strictEqual(await Y.heldCaptions(e, YT_VIDEO, 'ja'), 'none');
  assert.strictEqual(e.did.looks, 2);
});

test('captions Surasura didn\'t take (kept again, refused, busy): not posted again for a minute; in already: done', async () => {
  for (const [answer, did] of [[{ status: 'ok', queued: 1, held: true }, 'failed'], [{ status: 'refused', why: 'off' }, 'failed'],
    [{ status: 'rejected', why: 'HTTP 400' }, 'failed'], [{ status: 'busy' }, 'later'], [{ status: 'offline' }, 'later'], [{ status: 'badtoken' }, 'later']]) {
    const e = heldEnv({ post: () => answer });
    assert.strictEqual(await Y.heldCaptions(e, YT_VIDEO, 'ja'), did, JSON.stringify(answer));
    assert.strictEqual(await Y.heldCaptions(e, YT_VIDEO, 'ja'), 'soon');
    assert.strictEqual(e.did.posts.length, 1);
  }
  const e = heldEnv({ post: () => ({ status: 'ok', queued: 0, added: 0, in: true }) });
  assert.strictEqual(await Y.heldCaptions(e, YT_VIDEO, 'ja'), 'in');
});

test('no tab showing it, not paired, a bad id or language: nothing asked; one ask a video at a time', async () => {
  assert.strictEqual(await Y.heldCaptions(heldEnv({ tab: null }), YT_VIDEO, 'ja'), 'no-tab');
  assert.strictEqual(await Y.heldCaptions(heldEnv({ token: null }), YT_VIDEO, 'ja'), 'unpaired');
  for (const [v, l] of [['short', 'ja'], [YT_VIDEO, 'en'], [YT_VIDEO, undefined], [null, 'ja']]) {
    const e = heldEnv();
    assert.strictEqual(await Y.heldCaptions(e, v, l), 'failed');
    assert.strictEqual(e.did.looks, 0);
  }
  let release;
  const e = heldEnv({ caps: () => new Promise((r) => { release = r; }) });
  const first = Y.heldCaptions(e, YT_VIDEO, 'ja');
  await settle();
  assert.strictEqual(await Y.heldCaptions(e, YT_VIDEO, 'ja'), 'asking');
  release({ schema: 1, video: YT_VIDEO, language: 'ja', asr: false, cues: CUES });
  assert.strictEqual(await first, 'sent');
  assert.strictEqual(e.did.posts.length, 1);
});

test('the worker: a held line sends the page\'s captions, and the popup\'s line goes from ⏳ straight to what came', async () => {
  let state = 'held';
  const bg = load({ door: (p, body) => {
    if (p.startsWith('/v1/stats/youtube/')) return [200, state === 'held' ? HELD : IN];
    if (p === '/v1/youtube') { state = 'in'; return [200, { ok: true, queued: 1, added: 1, from: 'captions', asr: false }]; }
    return [404, {}];
  } });
  await settle();
  const r = await bg.send({ type: 'stats', tabId: 7, url: YT_URL, fresh: true });
  assert.strictEqual(bg.posts.length, 1);
  assert.deepStrictEqual([bg.posts[0].urls, bg.posts[0].captions.video, bg.posts[0].captions.cues.length, bg.posts[0].auto],
    [[YT_URL], YT_VIDEO, 3, undefined]);
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.stats.pending, undefined, 'the line as it is after the captions, never the ⏳ before');
  assert.strictEqual(r.stats.pct, 88);
});

test('the worker: a held video Ukai added by itself sends as its automatic add; a line not held sends nothing', async () => {
  const bg = load({ local: { token: 'T', ytAuto: { [YT_VIDEO]: { at: 1, seconds: 0, ended: false, state: 'added' } } },
    door: (p) => (p.startsWith('/v1/stats/') ? [200, HELD] : [200, { ok: true, queued: 1, added: 1, from: 'captions', asr: false }]) });
  await bg.send({ type: 'stats', tabId: 7, url: YT_URL, fresh: true });
  assert.strictEqual(bg.posts.length, 1);
  assert.strictEqual(bg.posts[0].auto, true);
  const plain = load({ door: (p) => (p.startsWith('/v1/stats/') ? [200, IN] : [404, {}]) });
  await plain.send({ type: 'stats', tabId: 7, url: YT_URL, fresh: true });
  plain.on.updated(7, { url: YT_URL });
  await settle();
  assert.strictEqual(plain.posts.length, 0);
});

test('the worker: an open of a video Ukai follows looks at its line, so a held one takes its captions', async () => {
  const bg = load({ local: { token: 'T', youtubeAdd: true, ytAuto: { [YT_VIDEO]: { at: 1, seconds: 0, ended: false, state: 'added' } } },
    door: (p) => (p.startsWith('/v1/stats/') ? [200, HELD] : [200, { ok: true, queued: 1, added: 1, from: 'captions', asr: false }]) });
  const r = await bg.send({ type: 'ytOpened', video: YT_VIDEO, audio: 'ja' }, { tab: { id: 7, url: YT_URL }, url: YT_URL, frameId: 0 });
  assert.strictEqual(r.did, 'followed');
  await settle();
  assert.strictEqual(bg.posts.length, 1);
});
