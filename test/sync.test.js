// UKAI-SYNC-2WAY (CONTRACT.md v6 § Both ways): % on the icon, Record by itself and Add YouTube videos I open are the
// same in Ukai and in Surasura's Settings, the newer change winning. Compared at each hello Ukai already makes; Ukai's
// own newer change goes in one POST /v1/settings. No timer, no request of its own.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
// each test its own copy of delivery.js: its in-memory state (the post in flight, the quiet minute) starts empty
const D = new Proxy({}, { get: (_t, k) => mod()[k] });
let current = null;
function mod() { return current || (current = fresh()); }
function fresh() { delete require.cache[require.resolve('../src/delivery.js')]; return require('../src/delivery.js'); }
test.beforeEach(() => { current = null; });

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const settle = () => new Promise((r) => setImmediate(r));

// chrome.storage over plain objects, throwing where Chrome throws (a key that is not a string, a list of strings, an
// object or null; a set of something that is not an object, or of a value Chrome can't store)
function storageArea(o) {
  const keysOf = (k) => {
    if (k == null) return Object.keys(o);
    if (typeof k === 'string') return [k];
    if (Array.isArray(k) && k.every((x) => typeof x === 'string')) return k;
    if (typeof k === 'object') return Object.keys(k);
    throw new TypeError('Error in invocation of storage.get');
  };
  return {
    o,
    get: async (k) => Object.fromEntries(keysOf(k).filter((x) => x in o).map((x) => [x, JSON.parse(JSON.stringify(o[x]))])),
    set: async (v) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new TypeError('Error in invocation of storage.set');
      for (const [k, x] of Object.entries(v)) {
        if (typeof x === 'function' || typeof x === 'bigint') throw new TypeError('Error in invocation of storage.set');
        o[k] = x === undefined ? undefined : JSON.parse(JSON.stringify(x));
      }
    },
    remove: async (k) => { for (const x of [].concat(k)) delete o[x]; },
  };
}
function freshChrome(local) {
  globalThis.chrome = { storage: { session: storageArea({}), local: storageArea(local) } };
  return globalThis.chrome;
}

const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });
const T0 = 1_765_000_000_000; // a change time (ms since 1970)
const none = { value: null, at: 0 };
const SAID = (o) => Object.assign({ badge: none, auto_record: none, youtube_add: none }, o);

// A Surasura of contract 6 on 27631, keeping its three options as its route does (modules/ukai/say.py): a post's
// newer change kept, its answer the options as kept. `down`: refusing the connection.
function surasura(held = {}, { contract = 6, down = false, status = 200 } = {}) {
  const s = { held: SAID(held), calls: [], posts: [], down, status };
  s.fetch = async (url, opts) => {
    s.calls.push(url);
    if (s.down || !url.startsWith('http://127.0.0.1:27631/')) throw new TypeError('Failed to fetch');
    if (url.endsWith('/v1/hello')) {
      const b = { app: 'surasura', contract };
      if (contract >= 6) b.settings = JSON.parse(JSON.stringify(s.held));
      b.auto_record = s.held.auto_record.value; b.youtube_add = s.held.youtube_add.value;
      return answer(200, b);
    }
    if (url.endsWith('/v1/settings')) {
      if (contract < 6) return answer(404, { ok: false });
      const body = JSON.parse(opts.body);
      s.posts.push({ token: opts.headers['X-Surasura-Token'], body });
      if (s.status !== 200) return answer(s.status, { ok: false, why: 'no' });
      for (const [f, v] of Object.entries(body.settings)) if (v.at > s.held[f].at) s.held[f] = { value: v.value, at: v.at };
      return answer(200, { ok: true, settings: s.held });
    }
    return answer(404, {});
  };
  return s;
}

test('Surasura\'s newer change reaches Ukai\'s boxes at its next hello, and nothing is sent back', async () => {
  const local = { token: 'T', badge: true, autoRecord: false };
  freshChrome(local);
  const s = surasura({ badge: { value: false, at: T0 }, auto_record: { value: true, at: T0 + 1 } });
  await D.hello(s.fetch);
  assert.deepStrictEqual([local.badge, local.badgeAt, local.autoRecord, local.autoRecordAt], [false, T0, true, T0 + 1]);
  assert.strictEqual(local.youtubeAdd, undefined, 'null with no change: the box is left as it is');
  assert.deepStrictEqual(s.posts, []);
  await D.hello(s.fetch); // the same again: one hello, nothing else
  assert.deepStrictEqual(s.calls.map((u) => u.split('/v1/')[1]), ['hello', 'hello']);
});

test('a tick in Ukai reaches Surasura: one post with its time, then both sides hold the same and nothing more is sent', async () => {
  const local = { token: 'T', youtubeAdd: true, youtubeAddAt: T0 + 50 };
  freshChrome(local);
  const s = surasura({ youtube_add: { value: false, at: T0 } });
  await D.hello(s.fetch);
  assert.deepStrictEqual(s.posts, [{ token: 'T', body: { schema: 1, settings: { youtube_add: { value: true, at: T0 + 50 } } } }]);
  assert.deepStrictEqual(s.held.youtube_add, { value: true, at: T0 + 50 });
  await D.hello(s.fetch);
  assert.strictEqual(s.posts.length, 1, 'the next hello finds both the same');
});

test('two changes race: the newer wins on either side', async () => {
  // Ukai's older change (made while Surasura was closed) meets Surasura's newer one: Surasura's is taken, none sent
  const a = { token: 'T', autoRecord: true, autoRecordAt: T0 };
  freshChrome(a);
  const s1 = surasura({ auto_record: { value: false, at: T0 + 10 } });
  await D.hello(s1.fetch);
  assert.deepStrictEqual([a.autoRecord, a.autoRecordAt, s1.posts.length], [false, T0 + 10, 0]);
  // Ukai's newer one: sent, and kept there
  const b = { token: 'T', autoRecord: true, autoRecordAt: T0 + 20 };
  freshChrome(b);
  const s2 = surasura({ auto_record: { value: false, at: T0 + 10 } });
  await D.hello(s2.fetch);
  assert.deepStrictEqual(s2.held.auto_record, { value: true, at: T0 + 20 });
  // Surasura changed again between the hello and the post: its answer wins, and Ukai takes it
  const c = { token: 'T', badge: true, badgeAt: T0 + 20 };
  freshChrome(c);
  const s3 = surasura({ badge: { value: false, at: T0 + 10 } });
  const f = s3.fetch;
  s3.fetch = async (url, opts) => {
    if (url.endsWith('/v1/settings')) s3.held.badge = { value: false, at: T0 + 30 }; // his change there, a moment ago
    return f(url, opts);
  };
  await D.hello(s3.fetch);
  assert.deepStrictEqual([c.badge, c.badgeAt], [false, T0 + 30]);
});

test('Surasura offline: Ukai keeps its own change and sends it at the next hello', async () => {
  const local = { token: 'T' };
  freshChrome(local);
  const s = surasura({}, { down: true });
  local.badge = false; local.badgeAt = T0; // the ⚙ page's tick
  assert.strictEqual(await D.hello(s.fetch), null);
  assert.deepStrictEqual([local.badge, local.badgeAt, s.posts.length], [false, T0, 0]);
  s.down = false;
  await D.hello(s.fetch);
  assert.deepStrictEqual(s.posts.map((p) => p.body.settings), [{ badge: { value: false, at: T0 } }]);
  assert.deepStrictEqual(s.held.badge, { value: false, at: T0 });
});

test('a busy Surasura (503) keeps the change: no post again for a minute (the popup\'s hello every 2 s), then sent; unpaired, nothing is sent', async () => {
  const local = { token: 'T', badge: false, badgeAt: T0 };
  freshChrome(local);
  const s = surasura({}, { status: 503 });
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    await D.hello(s.fetch);
    assert.deepStrictEqual([s.posts.length, local.badgeAt], [1, T0]);
    s.status = 200;
    for (let i = 0; i < 29; i++) { now += 2000; await D.hello(s.fetch); }
    assert.strictEqual(s.posts.length, 1, 'quiet for a minute');
    now += 2000;
    await D.hello(s.fetch);
  } finally { Date.now = realNow; }
  assert.strictEqual(s.posts.length, 2);
  assert.deepStrictEqual(s.held.badge, { value: false, at: T0 });
  const u = { badge: false, badgeAt: T0 + 5 }; // no token
  freshChrome(u);
  const s2 = surasura();
  await D.hello(s2.fetch);
  assert.deepStrictEqual([s2.posts.length, u.badgeAt], [0, T0 + 5]);
});

test('a refused post (400) is never sent again on each hello: Surasura\'s value stands', async () => {
  const local = { token: 'T', youtubeAdd: true, youtubeAddAt: T0 };
  freshChrome(local);
  const s = surasura({ youtube_add: { value: false, at: 3 } }, { status: 400 });
  await D.hello(s.fetch);
  await D.hello(s.fetch);
  assert.strictEqual(s.posts.length, 1);
  assert.deepStrictEqual([local.youtubeAdd, local.youtubeAddAt], [false, 3]);
});

test('a 401 forgets the token (Surasura no longer knows it)', async () => {
  const local = { token: 'T', badge: false, badgeAt: T0 };
  freshChrome(local);
  const s = surasura({}, { status: 401 });
  await D.hello(s.fetch);
  assert.strictEqual(local.token, undefined);
  assert.strictEqual(local.lostToken, true);
});

test('Surasura\'s newer "no say" (In Ukai) keeps Ukai\'s box and stops an older change of Ukai\'s from going back', async () => {
  const local = { token: 'T', autoRecord: true, autoRecordAt: T0 };
  freshChrome(local);
  const s = surasura({ auto_record: { value: null, at: T0 + 9 } });
  await D.hello(s.fetch);
  assert.deepStrictEqual([local.autoRecord, local.autoRecordAt, s.posts.length], [true, T0 + 9, 0]);
});

test('two hellos at once (the popup and the background) send one post', async () => {
  const local = { token: 'T', badge: false, badgeAt: T0 };
  freshChrome(local);
  const s = surasura();
  await Promise.all([D.hello(s.fetch), D.hello(s.fetch)]);
  assert.strictEqual(s.posts.length, 1);
});

// ---- the reviews' cases: a tick meanwhile is never written over ----
test('a tick while a post is in flight: the answer leaves it, and the next hello sends it', async () => {
  const local = { token: 'T', badge: false, badgeAt: T0 + 200 };
  freshChrome(local);
  const s = surasura();
  let release, entered = false;
  const gate = new Promise((r) => { release = r; });
  const f = s.fetch;
  s.fetch = async (url, opts) => { if (url.endsWith('/v1/settings') && !entered) { entered = true; await gate; } return f(url, opts); };
  const first = D.hello(s.fetch);
  while (!entered) await settle(); // the post is out, held there
  local.badge = true; local.badgeAt = T0 + 300; // his tick on the ⚙ page, the post still out
  const second = D.hello(s.fetch); // the ⚙ page's hello: waits for the post, then compares
  for (let i = 0; i < 20; i++) await settle(); // (it reaches the post in flight while that is still out)
  release();
  await Promise.all([first, second]);
  assert.deepStrictEqual([local.badge, local.badgeAt], [true, T0 + 300]);
  assert.deepStrictEqual(s.held.badge, { value: true, at: T0 + 300 });
  assert.deepStrictEqual(s.posts.map((p) => p.body.settings.badge.at), [T0 + 200, T0 + 300]);
});

test('two of Ukai\'s pages (each its own copy): a hello\'s older answer never lands over a tick made after its read', async () => {
  const local = { token: 'T', autoRecord: false, autoRecordAt: T0 };
  const c = freshChrome(local);
  const s = surasura({ auto_record: { value: false, at: T0 + 10 } });
  const get = c.storage.local.get;
  let ticked = false;
  c.storage.local.get = async (k) => {
    const got = await get(k);
    if (!ticked && [].concat(k).includes('surasuraAuto')) { ticked = true; local.autoRecord = true; local.autoRecordAt = T0 + 20; } // the ⚙ page, in between
    return got;
  };
  await D.hello(s.fetch);
  assert.deepStrictEqual([local.autoRecord, local.autoRecordAt], [true, T0 + 20], 'his tick stands');
  await D.hello(s.fetch);
  assert.deepStrictEqual(s.held.auto_record, { value: true, at: T0 + 20 }, 'and goes at the next hello');
});

test('a refused post (400) with a newer tick meanwhile: the tick keeps its time and goes next', async () => {
  const local = { token: 'T', youtubeAdd: true, youtubeAddAt: T0 };
  freshChrome(local);
  const s = surasura({}, { status: 400 });
  const f = s.fetch;
  s.fetch = async (url, opts) => {
    if (url.endsWith('/v1/settings') && s.posts.length === 0) { local.youtubeAdd = false; local.youtubeAddAt = T0 + 7; }
    return f(url, opts);
  };
  await D.hello(s.fetch);
  assert.deepStrictEqual([local.youtubeAdd, local.youtubeAddAt], [false, T0 + 7]);
  s.status = 200;
  await D.hello(s.fetch);
  assert.deepStrictEqual(s.held.youtube_add, { value: false, at: T0 + 7 });
});

test('the answers Ukai asks for anyway (jobs, a video\'s figures) bring Surasura\'s change: no request of their own', async () => {
  const local = { token: 'T', autoRecord: true, autoRecordAt: T0 };
  freshChrome(local).storage.session.o.port = 27631; // Surasura found earlier: no hello before the jobs
  const s = surasura({ auto_record: { value: false, at: T0 + 5 } });
  const f = s.fetch;
  s.fetch = async (url, opts) => {
    if (url.endsWith('/v1/jobs')) { s.calls.push(url); return answer(200, { jobs: [], settings: s.held }); }
    if (url.includes('/v1/stats/')) { s.calls.push(url); return answer(200, { ok: true, in_library: false, language: 'ja', settings: s.held }); }
    return f(url, opts);
  };
  assert.strictEqual((await D.getJobs('T', s.fetch)).status, 'ok');
  assert.deepStrictEqual([local.autoRecord, local.autoRecordAt], [false, T0 + 5], 'Surasura\'s Off, heard on the minute\'s jobs');
  s.held.badge = { value: false, at: T0 + 6 };
  assert.strictEqual((await D.getStats('T', 'youtube', 'k3GuCkTa3V4', s.fetch)).status, 'ok');
  assert.deepStrictEqual([local.badge, local.badgeAt], [false, T0 + 6]);
  assert.deepStrictEqual(s.calls.map((u) => u.split('/v1/')[1]), ['jobs', 'stats/youtube/k3GuCkTa3V4'], 'nothing more');
  // an older Surasura's answers carry none: the boxes and v5's say are left alone
  const old = { token: 'T', surasuraAuto: true, autoRecord: false };
  freshChrome(old);
  const g = async (url) => (url.endsWith('/v1/hello') ? answer(200, { app: 'surasura', contract: 5, auto_record: true }) : answer(200, { jobs: [] }));
  await D.getJobs('T', g);
  assert.deepStrictEqual([old.surasuraAuto, old.autoRecord], [true, false]);
});

// ---- older counterparts ----
test('an older Surasura (contract 5, no settings): its say still decides as before and Ukai sends nothing', async () => {
  const local = { token: 'T', autoRecord: false, autoRecordAt: T0, badge: false, badgeAt: T0 };
  freshChrome(local);
  const s = surasura({ auto_record: { value: true, at: 0 } }, { contract: 5 });
  await D.hello(s.fetch);
  assert.deepStrictEqual([local.surasuraAuto, local.surasuraYoutube, local.autoRecord], [true, null, false]);
  assert.deepStrictEqual(s.posts, []);
  assert.ok(s.calls.every((u) => u.endsWith('/v1/hello')));
});

test('from an older Surasura\'s say to a v6 one: the box takes the value it showed, the say no longer overrides it', async () => {
  // v5 had said on (the box disabled, Ukai's own tick off underneath); the same say, now v6's: from before v6 (at 1)
  const local = { token: 'T', autoRecord: false, surasuraAuto: true, youtubeAdd: true, surasuraYoutube: null };
  freshChrome(local);
  const s = surasura({ auto_record: { value: true, at: 1 } });
  await D.hello(s.fetch);
  assert.deepStrictEqual([local.autoRecord, local.autoRecordAt, local.surasuraAuto], [true, 1, null]);
  assert.deepStrictEqual([local.youtubeAdd, local.youtubeAddAt], [true, undefined], 'his own box from before: kept, never sent (0)');
  assert.deepStrictEqual(s.posts, []);
  const A = require('../src/auto.js');
  assert.strictEqual(A.on(local.autoRecord, local.surasuraAuto), true, 'Record by itself still on, read the background\'s way');
});

test('an older Ukai (v5) with a v6 Surasura: it reads hello\'s auto_record / youtube_add as before', async () => {
  // (Surasura's half: modules/ukai/tests/test_settings_sync.py; here, a v5 hello read with v5's own rule)
  const s = surasura({ auto_record: { value: false, at: T0 }, youtube_add: { value: true, at: T0 } });
  const j = await (await s.fetch('http://127.0.0.1:27631/v1/hello')).json();
  assert.deepStrictEqual([j.auto_record, j.youtube_add], [false, true]);
});

// ---- no timer ----
test('the sync adds no timer: no interval, no alarm, every timeout it set cleared; the manifest asks nothing new', async () => {
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout, realInterval = globalThis.setInterval;
  const open = new Set();
  globalThis.setTimeout = (fn, ms, ...a) => { const t = realSet(() => { open.delete(t); fn(...a); }, ms); open.add(t); return t; };
  globalThis.clearTimeout = (t) => { open.delete(t); realClear(t); };
  globalThis.setInterval = () => { throw new Error('an interval was started'); };
  try {
    const local = { token: 'T', badge: false, badgeAt: T0 };
    const c = freshChrome(local);
    c.alarms = { create: () => { throw new Error('an alarm was made'); } };
    const s = surasura({ auto_record: { value: true, at: T0 } });
    await D.hello(s.fetch);
    assert.strictEqual(s.posts.length, 1);
    assert.strictEqual(open.size, 0, 'a timer left running');
  } finally {
    globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; globalThis.setInterval = realInterval;
  }
  // the background's alarms are still only the minute's look and the pairing wait; no interval anywhere
  const bg = read('src/background.js');
  assert.deepStrictEqual(bg.match(/chrome\.alarms\.create\('(\w+)'/g), ["chrome.alarms.create('pair'", "chrome.alarms.create('flush'"]);
  for (const f of ['src/delivery.js', 'src/background.js', 'options/options.js']) assert.ok(!/setInterval\(/.test(read(f)), f);
  const m = JSON.parse(read('manifest.json'));
  assert.deepStrictEqual(m.host_permissions.filter((h) => !/^\*:\/\/\*\.(netflix|disneyplus|youtube)\.com\/\*$/.test(h)),
    D.PORTS.map((p) => 'http://127.0.0.1:' + p + '/*'), 'loopback, the door\'s ports only');
});

// ---- the ⚙ page ----
function options(local, fetchFn) {
  const { makeDom, loadHint } = require('./fakedom.js');
  const dom = makeDom();
  const area = storageArea(local);
  const chrome = { storage: { local: area, session: storageArea({}), onChanged: { addListener: () => {} } },
    runtime: { getManifest: () => ({ version: '0.2.0' }) } };
  const ctx = { chrome, document: dom.document, console: { log() {} }, Promise, Object, JSON, Date, String, Array, Number,
    setTimeout, clearTimeout, navigator: {}, fetch: fetchFn, AbortController };
  ctx.self = ctx;
  vm.createContext(ctx);
  loadHint(ctx);
  for (const f of ['src/delivery.js', 'src/stats.js', 'popup/pair.js', 'options/options.js']) vm.runInContext(read(f), ctx, { filename: f });
  return dom.els;
}

test('⚙: each box ticked keeps its time and goes to Surasura at once; with a v6 Surasura none is locked', async () => {
  const local = { token: 'T' };
  const s = surasura({ youtube_add: { value: true, at: T0 } });
  const els = options(local, s.fetch);
  await settle(); await settle(); await settle();
  assert.strictEqual(els.youtubeAdd.disabled, false, 'no "set in Surasura" lock: change it here or there');
  for (const [box, key, field] of [['badge', 'badge', 'badge'], ['autoRecord', 'autoRecord', 'auto_record'], ['youtubeAdd', 'youtubeAdd', 'youtube_add']]) {
    const before = Date.now();
    els[box].checked = !els[box].checked;
    await els[box].onchange();
    for (let i = 0; i < 6; i++) await settle();
    assert.strictEqual(local[key], els[box].checked);
    assert.ok(local[key + 'At'] >= before, key + ' keeps its time');
    assert.deepStrictEqual(s.held[field], { value: els[box].checked, at: local[key + 'At'] }, field + ' reached Surasura');
  }
  assert.strictEqual(s.posts.length, 3, 'one post per tick');
});
