// U-1: the pairing wait lives in the background, a 401 forgets the token, and the Connect box's words.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// chrome.storage's areas over plain objects; `data` outlives a context, as storage outlives a sleeping service worker
function fakeStorage(data = { local: {}, session: {} }) {
  const listeners = [];
  const area = (name) => ({
    get: async (k) => {
      const o = data[name];
      if (k == null) return Object.assign({}, o);
      const keys = Array.isArray(k) ? k : [k];
      const r = {};
      for (const key of keys) if (key in o) r[key] = o[key];
      return r;
    },
    set: async (v) => {
      const ch = {};
      for (const [k, x] of Object.entries(v)) { ch[k] = { oldValue: data[name][k], newValue: x }; data[name][k] = x; }
      listeners.forEach((f) => f(ch, name));
    },
    remove: async (k) => {
      const ch = {};
      for (const key of Array.isArray(k) ? k : [k]) if (key in data[name]) { ch[key] = { oldValue: data[name][key] }; delete data[name][key]; }
      if (Object.keys(ch).length) listeners.forEach((f) => f(ch, name));
    },
  });
  return { data, local: area('local'), session: area('session'), onChanged: { addListener: (f) => listeners.push(f) } };
}

const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });

// src/background.js in a context of its own, with a fake chrome and a fake Surasura (`door(url, opts)`)
function loadBackground(storage, door) {
  const on = { message: null, alarm: null };
  const alarms = new Map();
  const calls = [];
  const chrome = {
    storage,
    runtime: {
      getManifest: () => ({ version: '0.2.0', host_permissions: [], content_scripts: [] }),
      onMessage: { addListener: (f) => { on.message = f; } },
      onStartup: { addListener: () => {} },
      sendMessage: async () => null,
    },
    tabs: { onUpdated: { addListener: () => {} }, onRemoved: { addListener: () => {} } }, // Record by itself and Record now listen; these tests never fire them
    windows: { onRemoved: { addListener: () => {} } },
    alarms: {
      create: (name, info) => { alarms.set(name, info); },
      clear: async (name) => alarms.delete(name),
      onAlarm: { addListener: (f) => { on.alarm = f; } },
    },
  };
  const ctx = {
    chrome, console: { log() {} }, TextEncoder, encodeURIComponent, JSON, Promise, Date, Object, Array, Set, Map, String, Number, Error,
    // the once-a-second wait, without the second; any other timer (hello's per-port limit) as it is
    // (and W11's every-2-s ask while Surasura starts)
    setTimeout: (f, ms) => (ms === 1000 || ms === 2000 ? setImmediate(f) : setTimeout(f, ms)), clearTimeout,
    fetch: async (url, opts) => { calls.push(url); return door(url, opts); },
  };
  ctx.self = ctx;
  ctx.importScripts = (...names) => names.forEach((n) => vm.runInContext(read('src/' + n), ctx, { filename: n }));
  vm.createContext(ctx);
  vm.runInContext(read('src/background.js'), ctx, { filename: 'background.js' });
  const send = (m) => new Promise((resolve) => { if (!on.message(m, {}, resolve)) resolve(undefined); });
  const fire = (name) => on.alarm({ name });
  return { send, fire, alarms, calls };
}

// a few turns of the event loop: the background's wait runs on its own
const settle = async (until) => { for (let i = 0; i < 200 && !until(); i++) await new Promise((r) => setImmediate(r)); };

// Surasura's pairing door: the learner presses Allow when `allow()` is called
function pairingDoor() {
  let allowed = false;
  const door = (url) => {
    if (url.endsWith('/v1/pair')) return answer(200, { pair: 'p1', wait_s: 600 }); // contract 7: no code
    if (url.endsWith('/v1/pair/p1')) return answer(200, allowed ? { state: 'allowed', token: 'T1' } : { state: 'waiting' });
    if (url.endsWith('/v1/hello')) return answer(200, { app: 'surasura', contract: 3 });
    return answer(404, {});
  };
  return { door, allow: () => { allowed = true; } };
}

test('(a) Connect, then the popup closes: the background keeps asking and keeps the token when Allow comes', async () => {
  const storage = fakeStorage();
  const s = pairingDoor();
  const bg = loadBackground(storage, s.door);
  const r = await bg.send({ type: 'pair' });
  assert.strictEqual(r.status, 'asked');
  assert.deepStrictEqual(Object.keys(storage.data.session.pending).sort(), ['pair', 'until'], 'no code kept: there is none to show');
  await settle(() => bg.calls.filter((u) => u.endsWith('/v1/pair/p1')).length >= 2);
  assert.ok(!storage.data.local.token);
  s.allow(); // pressed in Surasura's window; no popup code runs here
  await settle(() => storage.data.local.token);
  assert.strictEqual(storage.data.local.token, 'T1');
  assert.ok(!storage.data.session.pending, 'the question is answered');
  assert.ok(!bg.alarms.has('pair'), 'the wait stops');
});

test('(a) the service worker sleeps during the wait: the alarm wakes a new one, which claims the token', async () => {
  // the live bug: Allow at 3 s, nobody asking for 70 s, then the claim was 404 gone
  const data = { local: {}, session: {} };
  const s = pairingDoor();
  const first = loadBackground(fakeStorage(data), (url) => (url.endsWith('/v1/pair/p1') ? new Promise(() => {}) : s.door(url)));
  assert.strictEqual((await first.send({ type: 'pair' })).status, 'asked');
  assert.ok(first.alarms.has('pair'), 'an alarm keeps the wait alive');
  s.allow();
  const woken = loadBackground(fakeStorage(data), s.door); // the worker was stopped: same storage, nothing in memory
  woken.fire('pair');
  await settle(() => data.local.token);
  assert.strictEqual(data.local.token, 'T1');
  assert.ok(!data.session.pending);
});

test('(a) the card\'s 10 minutes run out: the wait stops by itself and says so', async () => {
  const data = { local: {}, session: { pending: { pair: 'p1', until: Date.now() - 1 } } };
  const bg = loadBackground(fakeStorage(data), pairingDoor().door);
  bg.fire('pair');
  await settle(() => !data.session.pending);
  assert.ok(!data.session.pending);
  assert.strictEqual(data.session.pairResult.status, 'gone');
  assert.ok(!bg.calls.some((u) => u.includes('/v1/pair/')), 'no claim after the card has gone');
});

test('(a) Not now in Surasura: the background keeps the answer for the popup', async () => {
  const data = { local: {}, session: {} };
  const bg = loadBackground(fakeStorage(data), (url) => (url.endsWith('/v1/hello') ? answer(200, { app: 'surasura' }) : url.endsWith('/v1/pair') ? answer(200, { pair: 'p1', wait_s: 600 }) : answer(200, { state: 'denied' })));
  await bg.send({ type: 'pair' });
  await settle(() => data.session.pairResult);
  assert.strictEqual(data.session.pairResult.status, 'denied');
  assert.ok(!data.session.pending && !data.local.token);
});

// ---- (b) a 401 forgets the token, wherever it is read ----
const D = require('../src/delivery.js');
// Surasura answers hello (U-2: nothing else goes to a port before hello) and `status` to everything else
const fake = (status) => async (url) => (url.endsWith('/v1/hello') ? answer(200, { app: 'surasura' }) : answer(status, {}));

function withChrome(t, chrome) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'chrome');
  const old = globalThis.chrome;
  globalThis.chrome = chrome;
  t.after(() => { if (had) globalThis.chrome = old; else delete globalThis.chrome; });
}

test('(b) a 401 from getJobs removes the token, and marks it lost', async (t) => {
  const storage = fakeStorage({ local: { token: 'old' }, session: {} });
  withChrome(t, { storage });
  assert.strictEqual((await D.getJobs('old', fake(401))).status, 'badtoken');
  assert.deepStrictEqual(await storage.local.get('token'), {});
  assert.strictEqual(storage.data.local.lostToken, true);
});

test('(b) a 401 from post, postYoutube, postClip and postDone removes the token too', async (t) => {
  const sleep = async () => {};
  const cases = {
    post: () => D.post({}, 'old', fake(401)),
    postYoutube: () => D.postYoutube('old', ['https://www.youtube.com/watch?v=abcDEF12345'], fake(401)),
    postClip: () => D.postClip('old', 7, 0, new Blob(['x']), 1, 2, fake(401), sleep),
    postDone: () => D.postDone('old', 7, [], fake(401), sleep),
  };
  const chrome = {};
  withChrome(t, chrome); // once: t.after puts back what was there before this test
  for (const [name, call] of Object.entries(cases)) {
    const storage = fakeStorage({ local: { token: 'old' }, session: {} });
    chrome.storage = storage;
    await call();
    assert.ok(!storage.data.local.token, name + ' kept a token Surasura refused');
  }
});

test('(b) a 401 for an older token leaves a token paired since then', async (t) => {
  const storage = fakeStorage({ local: { token: 'new' }, session: {} });
  withChrome(t, { storage });
  await D.getJobs('old', fake(401));
  assert.strictEqual(storage.data.local.token, 'new');
  assert.ok(!storage.data.local.lostToken);
});

test('(b) in the offscreen document (no chrome.storage) a 401 asks the background to forget the token', async (t) => {
  const sent = [];
  withChrome(t, { runtime: { sendMessage: async (m) => { sent.push(m); } } });
  await D.postClip('old', 7, 0, new Blob(['x']), 1, 2, fake(401), async () => {});
  assert.deepStrictEqual(sent, [{ type: 'forgetToken', token: 'old' }]);
  // and the background forgets it only if it is still the stored one
  const data = { local: { token: 'old' }, session: {} };
  const bg = loadBackground(fakeStorage(data), fake(404));
  await bg.send({ type: 'forgetToken', token: 'other' });
  assert.strictEqual(data.local.token, 'old');
  await bg.send({ type: 'forgetToken', token: 'old' });
  assert.ok(!data.local.token);
});

// W11 (FRICTION-UKAI): Connect pressed while Surasura isn't running keeps asking by itself until it starts — one press
test('W11: Connect with Surasura not running waits for it to start, then asks and claims: no second press', async () => {
  const storage = fakeStorage();
  const s = pairingDoor();
  let up = false;
  const bg = loadBackground(storage, (url, o) => { if (!up) throw new TypeError('Failed to fetch'); return s.door(url, o); });
  const r = await bg.send({ type: 'pair' });
  assert.strictEqual(r.status, 'starting', 'not "start Surasura, then press Connect"');
  assert.strictEqual(storage.data.session.pending.pair, null, 'waiting for Surasura, no question yet');
  assert.ok(storage.data.session.pending.until > Date.now(), 'as long as a question keeps: 10 min');
  assert.ok(bg.alarms.has('pair'), 'a sleeping worker is woken to go on asking');
  up = true; // Surasura started
  await settle(() => storage.data.session.pending && storage.data.session.pending.pair === 'p1');
  assert.strictEqual(storage.data.session.pending.pair, 'p1');
  s.allow();
  await settle(() => storage.data.local.token);
  assert.strictEqual(storage.data.local.token, 'T1');
  assert.ok(!storage.data.session.pending && !bg.alarms.has('pair'));
});

test('W11: Cancel stops the wait for Surasura; its 10 minutes running out says so; a closed window is said at once', async () => {
  const data = { local: {}, session: {} };
  const bg = loadBackground(fakeStorage(data), () => { throw new TypeError('Failed to fetch'); });
  await bg.send({ type: 'pair' });
  delete data.session.pending; // Cancel in the popup
  await settle(() => !bg.alarms.has('pair'));
  assert.ok(!bg.alarms.has('pair'), 'cancelled: nothing asks again');
  const late = { local: {}, session: { pending: { pair: null, until: Date.now() - 1 } } };
  loadBackground(fakeStorage(late), () => { throw new TypeError('Failed to fetch'); }).fire('pair');
  await settle(() => !late.session.pending);
  assert.strictEqual(late.session.pairResult.status, 'offline', 'Surasura never came: said, never a silent stop');
  const shut = { local: {}, session: { pending: { pair: null, until: Date.now() + 60000 } } };
  loadBackground(fakeStorage(shut), (url) => (url.endsWith('/v1/hello') ? answer(200, { app: 'surasura', contract: 7 }) : answer(503, { why: 'window closed', kind: 'closed' }))).fire('pair');
  await settle(() => !shut.session.pending);
  assert.ok(!shut.session.pending, 'an answer that is not "not running": the wait ends with it');
  assert.strictEqual(shut.session.pairResult.status, 'closed');
});

// ---- (c) the Connect box: the lost-token line only after a 401 removed a token ----
const { makeDom, loadHint, words, hintOf } = require('./fakedom.js');

async function openPopup(storage, sent = [], reply = { status: 'asked' }) {
  const { document, els } = makeDom();
  const box = document.getElementById('pair');
  const chrome = {
    storage,
    runtime: { getManifest: () => ({ version: '0.2.0' }), sendMessage: async (m) => { sent.push(m); return reply; } },
  };
  const ctx = { chrome, document, console, Promise, Object, setTimeout, fetch: async () => { throw new Error('the popup asks nothing itself'); } };
  ctx.self = ctx;
  ctx.self.SurasuraDelivery = D;
  vm.createContext(ctx);
  loadHint(ctx);
  vm.runInContext(read('popup/pair.js') + '\nself.pair = initPair();', ctx, { filename: 'pair.js' });
  await settle(() => false);
  return { box, pair: ctx.pair, sent };
}
const lines = (box) => box.children.filter((c) => c.tagName === 'p');

test('(c) first run: /v1/jobs answers 401 to no token, and the box is the plain Connect box', async (t) => {
  const storage = fakeStorage();
  withChrome(t, { storage });
  const j = await D.getJobs(undefined, fake(401)); // the mining box asks with no token
  assert.strictEqual(j.status, 'badtoken');
  const p = await openPopup(storage);
  p.pair.need(); // what the mining box does on badtoken
  await settle(() => false);
  assert.strictEqual(p.box.hidden, false);
  assert.ok(!lines(p.box).some((l) => /bad/.test(l.className)), 'no "went wrong" line before any pairing: ' + JSON.stringify(lines(p.box).map((l) => l.textContent)));
  // short words, the how behind the ?
  const first = lines(p.box)[0];
  assert.strictEqual(words(first), '🔗 Connect to Surasura');
  assert.match(hintOf(first), /Allow in Surasura/);
  assert.ok(p.box.children.some((c) => c.tagName === 'button' && c.textContent === 'Connect'));
});

test('(c) a token Surasura refused: the box says so, and comes up by itself', async (t) => {
  const storage = fakeStorage({ local: { token: 'old' }, session: {} });
  withChrome(t, { storage });
  const p = await openPopup(storage);
  assert.strictEqual(p.box.hidden, true);
  await D.getJobs('old', fake(401));
  await settle(() => !p.box.hidden);
  assert.ok(lines(p.box).some((l) => /bad/.test(l.className) && words(l) === '🔗 Surasura doesn\'t know Ukai any more: connect again'));
});

test('(a) the popup only says to press Allow, no code: it starts the wait in the background and draws what storage holds', async (t) => {
  const storage = fakeStorage();
  withChrome(t, { storage });
  const p = await openPopup(storage);
  p.box.children.find((c) => c.textContent === 'Connect').onclick();
  await settle(() => p.sent.length);
  assert.strictEqual(JSON.stringify(p.sent), JSON.stringify([{ type: 'pair' }])); // made in the popup's own realm
  await storage.session.set({ pending: { pair: 'p1', until: Date.now() + 600000 } }); // the background's
  await settle(() => lines(p.box).some((l) => words(l) === '🔗 Press Allow in Surasura'));
  assert.deepStrictEqual(lines(p.box).map(words), ['🔗 Press Allow in Surasura'], 'one line, no code to match');
  assert.match(hintOf(lines(p.box)[0]), /Allow 鵜 Ukai\?/);
  assert.ok(p.box.children.some((c) => c.tagName === 'button' && c.textContent === 'Cancel'));
});

test('(e) a Surasura that does not know this extension\'s id: the popup shows its no and its words', async (t) => {
  // an older Ukai (no manifest key: its id comes from its folder) meets a contract-7 Surasura
  const storage = fakeStorage();
  withChrome(t, { storage });
  const why = 'This extension isn\'t Ukai: only Ukai can pair with Surasura.';
  const p = await openPopup(storage, [], { status: 'rejected', why }); // the background's pairAsk got 403 refused
  p.box.children.find((c) => c.textContent === 'Connect').onclick();
  await settle(() => lines(p.box).some((l) => /bad/.test(l.className)));
  const no = lines(p.box).find((l) => /bad/.test(l.className));
  assert.strictEqual(words(no), '✗ Surasura said no');
  assert.strictEqual(hintOf(no), why);
  assert.ok(!storage.data.session.pending, 'nothing waits: no card was opened');
});

test('(e) Surasura\'s window is closed: the popup says to open it', async (t) => {
  const storage = fakeStorage();
  withChrome(t, { storage });
  const p = await openPopup(storage, [], { status: 'closed' }); // the background's pairAsk got 503 closed
  p.box.children.find((c) => c.textContent === 'Connect').onclick();
  await settle(() => lines(p.box).some((l) => /bad/.test(l.className)));
  assert.ok(lines(p.box).some((l) => /bad/.test(l.className) && words(l) === 'Open Surasura\'s window, then press Connect'),
    JSON.stringify(lines(p.box).map((l) => l.textContent)));
});

test('W11: the popup, Surasura not running: "Start Surasura: Ukai connects by itself" with Cancel, no "press Connect" note', async (t) => {
  const storage = fakeStorage();
  withChrome(t, { storage });
  const p = await openPopup(storage, [], { status: 'starting' });
  p.box.children.find((c) => c.textContent === 'Connect').onclick();
  await settle(() => p.sent.length);
  await storage.session.set({ pending: { pair: null, until: Date.now() + 600000 } }); // the background's wait for Surasura
  await settle(() => lines(p.box).some((l) => words(l).startsWith('⏳ Start Surasura')));
  assert.deepStrictEqual(lines(p.box).map(words), ['⏳ Start Surasura: Ukai connects by itself'], 'one line: nothing to press again');
  const cancel = p.box.children.find((c) => c.tagName === 'button' && c.textContent === 'Cancel');
  assert.ok(cancel);
  cancel.onclick();
  await settle(() => !storage.data.session.pending);
  assert.ok(!storage.data.session.pending, 'Cancel ends the wait (the background stops asking)');
});
