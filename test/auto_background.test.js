// Record by itself, wired in src/background.js: the minute's look opens Ukai's window (not focused), the press in it
// marks the run started, closing it backs off, and a tab of his becoming a player closes the waiting window.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const plain = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
const JOB = {
  job: 2, rev: 1, site: 'netflix', video_id: '81000002', url: 'https://www.netflix.com/watch/81000002', title: 'Show E02',
  pad_before: 1, pad_after: 1, lines: [{ n: 0, start: 705.29, end: 708.84 }, { n: 1, start: 912, end: 915.5 }],
};

function store(init) {
  const o = Object.assign({}, init);
  return {
    o,
    get: async (k) => (k == null ? Object.assign({}, o) : Object.fromEntries([].concat(k).filter((x) => x in o).map((x) => [x, o[x]]))),
    set: async (v) => { Object.assign(o, v); },
    remove: async (k) => { [].concat(k).forEach((x) => delete o[x]); },
  };
}

// `tabs`: his tabs ({id, url}); Surasura on 27631 answers hello and lists `jobs`
function loadBackground({ local = {}, tabs = [], jobs = [JOB] } = {}) {
  const on = {};
  const did = [];
  const calls = [];
  const windows = new Set();
  const offscreen = { state: 'idle' };
  const chrome = {
    storage: { local: store(local), session: store({}) },
    runtime: {
      getManifest: () => ({ version: '0.2.0', host_permissions: ['*://*.netflix.com/*', '*://*.disneyplus.com/*'], content_scripts: [] }),
      onMessage: { addListener: (f) => { on.message = f; } },
      onStartup: { addListener: () => {} },
      getContexts: async () => [{}],
      sendMessage: async (m) => {
        did.push(['runtime.sendMessage', m.type]);
        if (m.to === 'offscreen' && m.type === 'status') return offscreen;
        if (m.to === 'offscreen' && m.type === 'start') return { ok: true };
        return { ok: true };
      },
    },
    alarms: { create: () => {}, clear: async () => {}, onAlarm: { addListener: (f) => { on.alarm = f; } } },
    tabs: {
      query: async () => tabs.slice(),
      get: async (id) => { if (!tabs.some((t) => t.id === id) && id !== 50) throw new Error('No tab'); return { id }; },
      update: async (id, v) => { did.push(['tabs.update', id, v]); },
      sendMessage: async (id, m) => { did.push(['tabs.sendMessage', id, plain(m)]); return { ok: true }; },
      onUpdated: { addListener: (f) => { on.updated = f; }, removeListener: () => {} },
    },
    windows: {
      create: async (o) => { did.push(['windows.create', plain(o)]); windows.add(90); return { id: 90, tabs: [{ id: 50 }] }; },
      remove: async (id) => { did.push(['windows.remove', id]); windows.delete(id); },
      get: async (id) => { if (!windows.has(id)) throw new Error('No window'); return { id }; },
      update: async () => {},
      onRemoved: { addListener: (f) => { on.removed = f; } },
    },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    commands: { getAll: async () => [{ name: '_execute_action', shortcut: 'Alt+Shift+S' }] },
  };
  const door = (url) => {
    calls.push(url);
    if (!url.startsWith('http://127.0.0.1:27631/')) return Promise.reject(new Error('refused'));
    const body = url.endsWith('/v1/hello') ? { app: 'surasura', contract: 2 } : { jobs };
    return Promise.resolve({ ok: true, status: 200, json: async () => body });
  };
  const ctx = {
    chrome, console: { log() {} }, TextEncoder, URL, encodeURIComponent, JSON, Promise, Date, Object, Array, Set, Map, String, Number, Error,
    // the notice's once-a-second retry and the quiet-until-ready wait, without the second
    setTimeout: (f, ms) => (ms === 1000 ? setImmediate(f) : setTimeout(f, ms)), clearTimeout,
    fetch: async (url, opts) => door(url, opts), AbortController,
  };
  ctx.self = ctx;
  ctx.importScripts = (...names) => names.forEach((n) => vm.runInContext(read('src/' + n), ctx, { filename: n }));
  vm.createContext(ctx);
  vm.runInContext(read('src/background.js'), ctx, { filename: 'background.js' });
  const send = (m) => new Promise((resolve) => { if (!on.message(m, {}, (r) => resolve(plain(r)))) resolve(undefined); });
  return { chrome, on, did, calls, windows, offscreen, send };
}

test('the option off: the minute\'s look asks Surasura nothing about jobs', async () => {
  const bg = loadBackground({ local: { token: 'T' } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  assert.ok(!bg.calls.some((u) => u.endsWith('/v1/jobs')));
  assert.ok(!bg.did.some((d) => d[0] === 'windows.create'));
});

test('on, an episode waits: Ukai\'s window opens without taking the focus, muted, and its page says what to press', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  const made = bg.did.find((d) => d[0] === 'windows.create');
  assert.ok(made, 'a window');
  assert.strictEqual(made[1].focused, false);
  assert.strictEqual(made[1].url, JOB.url);
  assert.ok(bg.did.some((d) => d[0] === 'tabs.update' && d[1] === 50 && d[2].muted === true), 'muted');
  assert.deepStrictEqual(Object.keys(bg.chrome.storage.session.o.own), ['50'], 'its tab is one of Ukai\'s own');
  assert.strictEqual(bg.chrome.storage.session.o.auto.started, false);
  const notice = bg.did.find((d) => d[0] === 'tabs.sendMessage' && d[2].type === 'notice');
  assert.ok(notice && notice[1] === 50 && /press Alt\+Shift\+S/.test(notice[2].text), JSON.stringify(notice));
});

test('a player in one of his tabs: no window', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true }, tabs: [{ id: 7, url: 'https://www.netflix.com/watch/80000001' }] });
  bg.on.alarm({ name: 'flush' });
  await settle();
  assert.ok(!bg.did.some((d) => d[0] === 'windows.create'));
});

test('the press in that window: the run is marked started and the page\'s words go', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  const r = await bg.send({ type: 'startBatch', tabId: 50, streamId: 's', token: 'T', jobs: [JOB], windowId: 90 });
  assert.deepStrictEqual(r, { ok: true });
  assert.strictEqual(bg.chrome.storage.session.o.auto.started, true);
  assert.ok(bg.did.some((d) => d[0] === 'tabs.sendMessage' && d[1] === 50 && d[2].type === 'notice' && d[2].text === null));
});

test('he closes the window unpressed: forgotten, and the next window waits 30 minutes', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  const t0 = Date.now();
  await bg.on.removed(90);
  assert.strictEqual(bg.chrome.storage.session.o.auto, undefined);
  const b = bg.chrome.storage.local.o.autoBackoff;
  assert.strictEqual(b.misses, 1);
  assert.ok(b.nextAt - t0 >= 30 * 60 * 1000 - 50 && b.nextAt - t0 <= 30 * 60 * 1000 + 5000);
});

test('the run finished every episode and closed its window: the back-off resets', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true, autoBackoff: { misses: 2, nextAt: 0 } } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  await bg.send({ type: 'startBatch', tabId: 50, streamId: 's', token: 'T', jobs: [JOB], windowId: 90 });
  Object.assign(bg.offscreen, { state: 'finished', result: { status: 'done', results: [] } });
  await bg.on.removed(90);
  assert.strictEqual(bg.chrome.storage.local.o.autoBackoff.misses, 0);
});

test('one of his tabs becomes a player while the window waits: Ukai closes its window at once', async () => {
  const tabs = [{ id: 7, url: 'https://www.netflix.com/browse' }];
  const bg = loadBackground({ local: { token: 'T', autoRecord: true }, tabs });
  bg.on.alarm({ name: 'flush' });
  await settle();
  tabs[0].url = 'https://www.netflix.com/watch/80000001';
  bg.on.updated(7, { url: tabs[0].url });
  await settle();
  assert.ok(bg.did.some((d) => d[0] === 'windows.remove' && d[1] === 90));
});
