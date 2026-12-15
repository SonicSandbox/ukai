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

// `tabs`: his tabs ({id, url, windowId}); Surasura on 27631 answers hello and lists `jobs`; `slowCreate`: a promise
// the new window waits for
// `slowJobs`: a promise GET /v1/jobs waits for (Surasura busy making cards)
// A chrome event as Chrome makes it: none of the events background.js uses takes a filter, and Chrome throws on one
// ("This event does not support filters") -- at the top of the service worker that stops the whole worker loading,
// so every message from the popup (Send, Record now, the jobs' status) goes unanswered.
function event(on, name) {
  return {
    addListener: (f, ...rest) => {
      if (rest.length) throw new TypeError('Error in invocation of ' + name + '.addListener: This event does not support filters');
      on[name] = f;
    },
    removeListener: () => {},
  };
}

// `hung`: Chrome calls that never answer (by name, e.g. 'windows.get'); `fastLock`: the lock's turn gives up at once
// `playerReady`: the page's player answers ready to the quiet-until-ready wait
function loadBackground({ local = {}, tabs = [], jobs = [JOB], slowCreate = null, slowJobs = null, fastLock = false, playerReady = false } = {}) {
  const on = {};
  const hung = new Set();
  const did = [];
  const calls = [];
  const windows = new Set();
  const offscreen = { state: 'idle' };
  const chrome = {
    storage: { local: store(local), session: store({}), onChanged: event(on, 'storage') },
    runtime: {
      getManifest: () => ({ version: '0.2.0', host_permissions: ['*://*.netflix.com/*', '*://*.disneyplus.com/*'], content_scripts: [] }),
      onMessage: event(on, 'message'),
      onStartup: event(on, 'startup'),
      getContexts: async () => [{}],
      sendMessage: async (m) => {
        did.push(['runtime.sendMessage', m.type]);
        if (m.to === 'offscreen' && m.type === 'status') return offscreen;
        if (m.to === 'offscreen' && m.type === 'start') { offscreen.state = 'running'; return { ok: true }; }
        return { ok: true };
      },
    },
    alarms: { create: () => {}, clear: async () => {}, onAlarm: event(on, 'alarm') },
    tabs: {
      // as Chrome: a url filter (only the site patterns Ukai has host permissions for) or a window
      query: async (q) => {
        if (q.url) {
          assert.deepStrictEqual(plain(q.url), ['*://*.netflix.com/*', '*://*.disneyplus.com/*']);
          return tabs.filter((t) => /^https:\/\/[^/]*(netflix|disneyplus)\.com\//.test(t.url));
        }
        return tabs.filter((t) => t.windowId === q.windowId);
      },
      get: async (id) => { const t = tabs.find((x) => x.id === id); if (!t) throw new Error('No tab'); return t; },
      remove: async (id) => { did.push(['tabs.remove', id]); tabs.splice(tabs.findIndex((t) => t.id === id), 1); },
      update: async (id, v) => { did.push(['tabs.update', id, v]); },
      // the page's player answers ready (Record now's quiet-until-ready wait pauses it once)
      sendMessage: async (id, m) => { did.push(['tabs.sendMessage', id, plain(m)]); return m.op === 'state' ? { result: { ok: true, apiReady: !!playerReady } } : { ok: true }; },
      onUpdated: event(on, 'updated'),
    },
    windows: {
      create: async (o) => {
        did.push(['windows.create', plain(o)]);
        if (slowCreate) await slowCreate;
        const id = 90 + windows.size;
        windows.add(id);
        tabs.push({ id: id - 40, url: o.url, windowId: id }); // Ukai's own tab: a watch page too
        return { id, tabs: [{ id: id - 40 }] };
      },
      remove: async (id) => {
        did.push(['windows.remove', id]);
        windows.delete(id);
        for (let i = tabs.length - 1; i >= 0; i--) if (tabs[i].windowId === id) tabs.splice(i, 1);
      },
      get: async (id) => {
        if (hung.has('windows.get')) return new Promise(() => {});
        if (!windows.has(id)) throw new Error('No window');
        return { id };
      },
      update: async () => {},
      onRemoved: event(on, 'removed'),
    },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    commands: { getAll: async () => [{ name: '_execute_action', shortcut: 'Alt+Shift+S' }] },
  };
  const door = (url) => {
    calls.push(url);
    if (!url.startsWith('http://127.0.0.1:27631/')) return Promise.reject(new Error('refused'));
    const body = url.endsWith('/v1/hello') ? { app: 'surasura', contract: 2 } : { jobs };
    if (url.endsWith('/v1/online-subtitle')) return new Promise(() => {}); // Surasura slow to take a queued subtitle
    const answer = { ok: true, status: 200, json: async () => body };
    return url.endsWith('/v1/jobs') && slowJobs ? slowJobs.then(() => answer) : Promise.resolve(answer);
  };
  const ctx = {
    chrome, console: { log() {} }, TextEncoder, URL, encodeURIComponent, JSON, Promise, Date, Object, Array, Set, Map, String, Number, Error,
    // the notice's once-a-second retry and the quiet-until-ready wait, without the second
    setTimeout: (f, ms) => (ms === 1000 ? setImmediate(f) : setTimeout(f, fastLock && ms === 20000 ? 30 : ms)), clearTimeout,
    fetch: async (url, opts) => door(url, opts), AbortController,
  };
  ctx.self = ctx;
  ctx.importScripts = (...names) => names.forEach((n) => vm.runInContext(read('src/' + n), ctx, { filename: n }));
  vm.createContext(ctx);
  vm.runInContext(read('src/background.js'), ctx, { filename: 'background.js' });
  const send = (m) => new Promise((resolve) => { if (!on.message(m, {}, (r) => resolve(plain(r)))) resolve(undefined); });
  return { chrome, on, did, calls, windows, offscreen, send, tabs, hung };
}

test('the worker loads as in Chrome: every listener is there (a filter on one would stop the whole worker)', () => {
  // Chrome throws "This event does not support filters" for tabs.onUpdated's second argument; at the top of the service
  // worker that left Ukai with no background at all: Send stayed pressed, the mining box never came
  const bg = loadBackground();
  for (const k of ['message', 'alarm', 'updated', 'removed', 'startup']) assert.strictEqual(typeof bg.on[k], 'function', k);
});

test('an address change on any other site wakes no look', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true } });
  bg.on.updated(7, { url: 'https://example.org/watch/123' });
  bg.on.updated(7, { status: 'complete' });
  await settle();
  assert.deepStrictEqual(bg.calls, []);
  assert.ok(!bg.did.some((d) => d[0] === 'windows.create'));
});

test('a Chrome call that never answers under the lock: the press and Record now still get their answer', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true }, fastLock: true });
  bg.on.alarm({ name: 'flush' });
  await settle(); // the window waits for the press
  bg.hung.add('windows.get');
  bg.on.alarm({ name: 'flush' }); // this look now holds the lock and never gets its answer
  await settle();
  const within = (p) => Promise.race([p, new Promise((res) => setTimeout(() => res('hung'), 2000))]);
  assert.deepStrictEqual(await within(bg.send({ type: 'startBatch', tabId: 50, streamId: 's', token: 'T', jobs: [JOB], windowId: 90 })), { ok: true });
  const r = await within(bg.send({ type: 'openOwn', url: JOB.url }));
  assert.notStrictEqual(r, 'hung', 'Record now waited on the lock for good');
});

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
  assert.ok(notice && notice[1] === 50 && /Click the Ukai icon in this window's toolbar/.test(notice[2].text), JSON.stringify(notice));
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
  await settle(); // marked right after the answer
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

test('one of his tabs becomes a player while the window waits: Ukai closes its window at once, and it is no miss', async () => {
  const tabs = [{ id: 7, url: 'https://www.netflix.com/browse', windowId: 1 }];
  const bg = loadBackground({ local: { token: 'T', autoRecord: true }, tabs });
  bg.on.alarm({ name: 'flush' });
  await settle();
  tabs[0].url = 'https://www.netflix.com/watch/80000001';
  bg.on.updated(7, { url: tabs[0].url });
  await settle();
  assert.ok(bg.did.some((d) => d[0] === 'windows.remove' && d[1] === 90));
  await bg.on.removed(90);
  assert.strictEqual(bg.chrome.storage.local.o.autoBackoff, undefined);
});

test('his tab becomes a player while the window is being opened: the look runs again and closes it', async () => {
  let go;
  const tabs = [{ id: 7, url: 'https://www.netflix.com/browse', windowId: 1 }];
  const bg = loadBackground({ local: { token: 'T', autoRecord: true }, tabs, slowCreate: new Promise((r) => { go = r; }) });
  bg.on.alarm({ name: 'flush' });
  await settle(); // the look waits on the window, past both players checks
  tabs[0].url = 'https://www.netflix.com/watch/80000001';
  bg.on.updated(7, { url: tabs[0].url }); // dropped before: a look was running
  go();
  await settle();
  assert.ok(bg.did.some((d) => d[0] === 'windows.remove' && d[1] === 90), JSON.stringify(bg.did));
});

test('Record now while the window waits for the press: that window gives way (no miss) and Record now\'s opens', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  const r = await bg.send({ type: 'openOwn', url: JOB.url });
  assert.ok(r.ok);
  assert.ok(bg.did.some((d) => d[0] === 'windows.remove' && d[1] === 90));
  assert.strictEqual(bg.chrome.storage.session.o.auto, undefined);
  await bg.on.removed(90);
  assert.strictEqual(bg.chrome.storage.local.o.autoBackoff, undefined);
  assert.strictEqual(bg.did.filter((d) => d[0] === 'windows.create').length, 2);
});

test('he put a tab of his own into Ukai\'s waiting window: only Ukai\'s tab goes', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  bg.tabs.push({ id: 61, url: 'https://example.org/', windowId: 90 });
  await bg.send({ type: 'openOwn', url: JOB.url });
  assert.ok(bg.did.some((d) => d[0] === 'tabs.remove' && d[1] === 50));
  assert.ok(!bg.did.some((d) => d[0] === 'windows.remove' && d[1] === 90));
});

test('the start of the recording takes the notice away (never in a clip)', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  await bg.send({ type: 'ownReady', tabId: 50, windowId: 90 });
  assert.ok(bg.did.some((d) => d[0] === 'tabs.sendMessage' && d[1] === 50 && d[2].type === 'notice' && d[2].text === null));
});

test('Surasura slow to list its jobs: Record now does not wait for it, and the look then opens no second window', async () => {
  let answer;
  const bg = loadBackground({ local: { token: 'T', autoRecord: true }, slowJobs: new Promise((r) => { answer = r; }) });
  bg.on.alarm({ name: 'flush' });
  await settle(); // the look is waiting on GET /v1/jobs
  assert.ok(bg.calls.some((u) => u.endsWith('/v1/jobs')));
  const r = await Promise.race([bg.send({ type: 'openOwn', url: JOB.url }), new Promise((res) => setTimeout(() => res('hung'), 500))]);
  assert.notStrictEqual(r, 'hung', 'Record now waited on Surasura');
  assert.ok(r.ok);
  answer();
  await settle();
  assert.strictEqual(bg.did.filter((d) => d[0] === 'windows.create').length, 1, 'a second window of Ukai\'s');
  assert.strictEqual(bg.chrome.storage.session.o.auto, undefined);
});

test('Surasura answers while Record now\'s window is still being made: the look reads busy and opens none', async () => {
  let answer, made;
  const bg = loadBackground({
    local: { token: 'T', autoRecord: true },
    slowJobs: new Promise((r) => { answer = r; }),
    slowCreate: new Promise((r) => { made = r; }),
  });
  bg.on.alarm({ name: 'flush' });
  await settle(); // the look waits on GET /v1/jobs
  const pending = bg.send({ type: 'openOwn', url: JOB.url }); // Record now: its window is being made
  await settle();
  answer(); // Surasura answers now: no window of Ukai's exists yet
  await settle();
  made();
  assert.ok((await pending).ok);
  await settle();
  assert.strictEqual(bg.did.filter((d) => d[0] === 'windows.create').length, 1, 'a second window of Ukai\'s');
});

test('the popup\'s status is answered while a queued subtitle\'s post hangs (never read as a dead background)', async () => {
  const queued = { schema: 1, site: 'netflix', video_id: '81000001', language: 'ja', title: 'Show E01', cues: [[0, 1, 'ぐぐっと']] };
  const bg = loadBackground({ local: { token: 'T', queue: [queued] } });
  const within = (p) => Promise.race([p, new Promise((res) => setTimeout(() => res('hung'), 2000))]);
  const r = await within(bg.send({ type: 'status' }));
  assert.notStrictEqual(r, 'hung', 'status waited on the queue\'s post');
  assert.strictEqual(r.queued, 1);
  // asked again while that post still hangs: no second flush beside it
  await within(bg.send({ type: 'status' }));
  assert.strictEqual(bg.calls.filter((u) => u.endsWith('/v1/online-subtitle')).length, 1);
});

// ---- Record now's one click (UKAI-AUTO-2) ----

test('Record now: its window waits for the one click (armed, on the job pressed for) and its page says only what to click', async () => {
  const bg = loadBackground({ local: { token: 'T' } });
  const r = await bg.send({ type: 'openOwn', url: JOB.url, job: 2 });
  assert.ok(r.ok);
  assert.deepStrictEqual(plain(bg.chrome.storage.session.o.armed), { tabId: r.tabId, windowId: r.windowId, job: 2 });
  const made = bg.did.find((d) => d[0] === 'windows.create');
  assert.notStrictEqual(made[1].focused, false, 'his press: the window comes to the front for the click');
  await settle();
  const notice = bg.did.find((d) => d[0] === 'tabs.sendMessage' && d[2].type === 'notice');
  assert.ok(notice && notice[1] === r.tabId && /Click the Ukai icon/.test(notice[2].text), JSON.stringify(notice));
});

test('Record now: the click starts the run and the window is no longer armed; closing an armed window forgets it', async () => {
  const bg = loadBackground({ local: { token: 'T' } });
  const r = await bg.send({ type: 'openOwn', url: JOB.url, job: 2 });
  const s = await bg.send({ type: 'startBatch', tabId: r.tabId, streamId: 's', token: 'T', jobs: [JOB], windowId: r.windowId });
  assert.deepStrictEqual(s, { ok: true });
  await settle();
  assert.strictEqual(bg.chrome.storage.session.o.armed, undefined);

  const bg2 = loadBackground({ local: { token: 'T' } });
  const r2 = await bg2.send({ type: 'openOwn', url: JOB.url, job: 2 });
  await bg2.on.removed(r2.windowId);
  await settle();
  assert.strictEqual(bg2.chrome.storage.session.o.armed, undefined);
});

test('another window closing leaves Record now\'s armed window alone', async () => {
  const bg = loadBackground({ local: { token: 'T' } });
  const r = await bg.send({ type: 'openOwn', url: JOB.url, job: 2 });
  await bg.on.removed(r.windowId + 7);
  await settle();
  assert.ok(bg.chrome.storage.session.o.armed);
});

test('once the capture is live the quiet-until-ready wait never pauses (a pause after the walk\'s play: "play did not start")', async () => {
  const bg = loadBackground({ local: { token: 'T' }, playerReady: true });
  const r = await bg.send({ type: 'openOwn', url: JOB.url, job: 2 });
  await bg.send({ type: 'ownReady', tabId: r.tabId, windowId: r.windowId }); // the one click: the capture is live
  await settle();
  assert.ok(!bg.did.some((d) => d[0] === 'tabs.sendMessage' && d[2].op === 'pause'), JSON.stringify(bg.did.filter((d) => d[0] === 'tabs.sendMessage')));

  // before any capture it still quiets Netflix's autoplay
  const bg2 = loadBackground({ local: { token: 'T' }, playerReady: true });
  await bg2.send({ type: 'openOwn', url: JOB.url, job: 2 });
  await settle();
  assert.ok(bg2.did.some((d) => d[0] === 'tabs.sendMessage' && d[2].op === 'pause'));
});

test('Surasura\'s Settings turn Record by itself on: the back-off starts afresh, as ticking it in Ukai does', async () => {
  const bg = loadBackground({ local: { token: 'T', autoBackoff: { misses: 3, nextAt: Date.now() + 3600000 } } });
  bg.on.storage({ surasuraAuto: { oldValue: null, newValue: true } }, 'local');
  await settle();
  assert.strictEqual(bg.chrome.storage.local.o.autoBackoff, undefined);
  // false, or the same value again: the back-off stays
  const bg2 = loadBackground({ local: { token: 'T', autoBackoff: { misses: 3, nextAt: 1 } } });
  bg2.on.storage({ surasuraAuto: { oldValue: true, newValue: true } }, 'local');
  bg2.on.storage({ surasuraAuto: { oldValue: null, newValue: false } }, 'local');
  await settle();
  assert.ok(bg2.chrome.storage.local.o.autoBackoff);
});

test('Surasura says off: the minute\'s look opens nothing though Ukai\'s box is ticked', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true, surasuraAuto: false } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  assert.ok(!bg.did.some((d) => d[0] === 'windows.create'));
  assert.ok(!bg.calls.some((u) => u.endsWith('/v1/jobs')));
});

test('the capture goes live while the quiet wait asks the page for its state: no pause follows', async () => {
  const bg = loadBackground({ local: { token: 'T' }, playerReady: true });
  const real = bg.chrome.tabs.sendMessage;
  let tab = null;
  bg.chrome.tabs.sendMessage = async (id, m) => {
    // the one click lands while the page answers the state question
    if (m.op === 'state' && tab !== null) await bg.send({ type: 'ownReady', tabId: tab.tabId, windowId: tab.windowId });
    return real(id, m);
  };
  tab = await bg.send({ type: 'openOwn', url: JOB.url, job: 2 });
  await settle();
  assert.ok(!bg.did.some((d) => d[0] === 'tabs.sendMessage' && d[2].op === 'pause'));
});
