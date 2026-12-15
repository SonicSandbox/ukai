// U-4: only a tab Ukai opened itself (`own`) may be un-muted, muted, paged, navigated or captured.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
// answers come from another realm (vm): compare plain copies
const plain = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const NOT_OWN = 'This is not a tab Ukai opened. Ukai records only in its own window.';

// src/background.js with a fake chrome that records what it was asked to do; tab 5 (window 9) is Ukai's own
function loadBackground() {
  let onMessage = null;
  const did = [];
  const session = { own: { 5: 9 } };
  const chrome = {
    storage: {
      session: { get: async (k) => (k in session ? { [k]: session[k] } : {}), set: async (v) => Object.assign(session, v), remove: async () => {} },
      local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      onChanged: { addListener: () => {} },
    },
    runtime: {
      getManifest: () => ({ version: '0.2.0', host_permissions: ['*://*.netflix.com/*'], content_scripts: [] }),
      onMessage: { addListener: (f) => { onMessage = f; } },
      onStartup: { addListener: () => {} },
      getContexts: async () => [{}],
      sendMessage: async (m) => { did.push(['runtime.sendMessage', m.type]); return { ok: true }; },
    },
    alarms: { create: () => {}, clear: async () => {}, onAlarm: { addListener: () => {} } },
    tabs: {
      update: async (id, v) => { did.push(['tabs.update', id, v]); },
      sendMessage: async (id, m) => { did.push(['tabs.sendMessage', id, m.op]); return { result: { ok: true } }; },
      get: async (id) => { did.push(['tabs.get', id]); return { id }; },
      onUpdated: { addListener: (f) => setImmediate(() => f(5, { status: 'complete' })), removeListener: () => {} },
    },
    windows: { update: async (id, v) => { did.push(['windows.update', id, v]); }, onRemoved: { addListener: () => {} } },
    action: { setBadgeText: async (v) => { did.push(['action.setBadgeText', v.tabId]); } },
  };
  const ctx = {
    chrome, console: { log() {} }, TextEncoder, URL, encodeURIComponent, JSON, Promise, Date, Object, Array, Set, Map, String, Number, Error,
    setTimeout, clearTimeout, fetch: async () => { throw new Error('no network'); },
  };
  ctx.self = ctx;
  ctx.importScripts = (...names) => names.forEach((n) => vm.runInContext(read('src/' + n), ctx, { filename: n }));
  vm.createContext(ctx);
  vm.runInContext(read('src/background.js'), ctx, { filename: 'background.js' });
  const send = (m) => new Promise((resolve) => { if (!onMessage(m, {}, (r) => resolve(plain(r)))) resolve(undefined); });
  return { send, did };
}

const notOwn = {
  ownReady: { type: 'ownReady', tabId: 7, windowId: 3 },
  muteTab: { type: 'muteTab', tabId: 7, on: false },
  page: { type: 'page', tabId: 7, op: 'play' },
  navigate: { type: 'navigate', tabId: 7, url: 'https://www.netflix.com/watch/81234567' },
  tabAlive: { type: 'tabAlive', tabId: 7 },
};
for (const [type, m] of Object.entries(notOwn)) {
  test(`${type} for a tab Ukai did not open: refused, and nothing is done to it`, async () => {
    const bg = loadBackground();
    const r = await bg.send(m);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.why, NOT_OWN);
    assert.deepStrictEqual(bg.did, [], type + ' touched a tab or window: ' + JSON.stringify(bg.did));
  });
}

test('tabAlive refused reads as not alive (the season walk stops)', async () => {
  assert.strictEqual((await loadBackground().send(notOwn.tabAlive)).alive, false);
});

test('Ukai\'s own tab: each still does its work', async () => {
  const bg = loadBackground();
  assert.deepStrictEqual(await bg.send({ type: 'ownReady', tabId: 5, windowId: 9 }), { ok: true });
  assert.ok(bg.did.some((d) => d[0] === 'tabs.update' && d[1] === 5 && d[2].muted === false), 'un-muted');
  assert.deepStrictEqual(await bg.send({ type: 'muteTab', tabId: 5, on: true }), { ok: true });
  assert.deepStrictEqual((await bg.send({ type: 'page', tabId: 5, op: 'play' })).result, { ok: true });
  assert.deepStrictEqual(await bg.send({ type: 'tabAlive', tabId: 5 }), { alive: true });
  assert.deepStrictEqual(await bg.send({ type: 'navigate', tabId: 5, url: 'https://www.netflix.com/watch/81234567' }), { ok: true });
});

test('the background\'s sender-less startSeason is gone (the popup sends startSeasonOwn)', async () => {
  const bg = loadBackground();
  assert.strictEqual(await bg.send({ type: 'startSeason', tabId: 5, episodes: [] }), undefined);
  assert.deepStrictEqual(bg.did, []);
});

// offscreen/offscreen.js: a {to: 'offscreen', type: 'start'} skips the background, so it asks before it captures
function loadOffscreen(alive) {
  let onMessage = null;
  const asked = [];
  const captured = [];
  const chrome = {
    runtime: {
      onMessage: { addListener: (f) => { onMessage = f; } },
      sendMessage: async (m) => { asked.push(m); return m.type === 'tabAlive' ? alive(m.tabId) : { ok: true }; },
    },
  };
  const ctx = {
    chrome, console: { log() {} }, Promise, Object, JSON, Date, Error, String, setTimeout, clearTimeout,
    navigator: { mediaDevices: { getUserMedia: async (c) => { captured.push(c); throw new Error('no capture here'); } } },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('offscreen/offscreen.js'), ctx, { filename: 'offscreen.js' });
  const send = (m) => new Promise((resolve) => { if (!onMessage(m, {}, (r) => resolve(plain(r)))) setImmediate(() => resolve(undefined)); });
  return { send, asked, captured };
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

test('offscreen start for a tab Ukai did not open: refused before any capture', async () => {
  const o = loadOffscreen(() => ({ ok: false, why: NOT_OWN, alive: false }));
  const r = await o.send({ to: 'offscreen', type: 'start', tabId: 7, windowId: 3, streamId: 's', jobs: [] });
  await settle();
  assert.deepStrictEqual(r, { ok: false, why: NOT_OWN });
  assert.deepStrictEqual(o.captured, [], 'it captured a tab that is not Ukai\'s');
  assert.ok(o.asked.some((m) => m.type === 'tabAlive' && m.tabId === 7 && m.to === 'background'));
  assert.deepStrictEqual(await o.send({ to: 'offscreen', type: 'status' }), { state: 'idle' });
});

test('offscreen start for Ukai\'s own tab: it asks, then captures', async () => {
  const o = loadOffscreen(() => ({ alive: true }));
  assert.deepStrictEqual(await o.send({ to: 'offscreen', type: 'start', tabId: 5, windowId: 9, streamId: 's', jobs: [] }), { ok: true });
  await settle();
  assert.strictEqual(o.captured.length, 1);
});

// Sonic's review of #21: the background's `content` case has the same own check; offscreen starts only on alive: true
test('content for a tab Ukai did not open: refused, and nothing is sent to it', async () => {
  const bg = loadBackground();
  const r = await bg.send({ type: 'content', tabId: 7, msg: { type: 'cues' } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.why, NOT_OWN);
  assert.deepStrictEqual(bg.did, [], 'content reached a tab: ' + JSON.stringify(bg.did));
});

test('content for Ukai\'s own tab still reaches it', async () => {
  const bg = loadBackground();
  assert.deepStrictEqual((await bg.send({ type: 'content', tabId: 5, msg: { type: 'cues' } })).result, { ok: true });
  assert.ok(bg.did.some((d) => d[0] === 'tabs.sendMessage' && d[1] === 5));
});

for (const [name, reply] of [['an error reply', { error: 'Could not establish connection' }], ['an empty reply', {}], ['no reply', undefined]]) {
  test(`offscreen start on ${name} (no alive: true): refused before any capture`, async () => {
    const o = loadOffscreen(() => reply);
    const r = await o.send({ to: 'offscreen', type: 'start', tabId: 5, windowId: 9, streamId: 's', jobs: [] });
    await settle();
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(o.captured, [], 'it captured without the background saying the tab is Ukai\'s');
    assert.deepStrictEqual(await o.send({ to: 'offscreen', type: 'status' }), { state: 'idle' });
  });
}
