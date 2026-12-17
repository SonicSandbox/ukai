// Record by itself, wired in src/background.js: the minute's look opens Ukai's window (not focused), the press in it
// marks the run started, closing it backs off, and a tab of his becoming a player closes the waiting window.
// Record now and the season walk, wired there too: the run uses the tab he pressed in (`lent`) and gives it back.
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

// his tab, on Netflix's browse page, and Record now pressed in it
const HIS = (extra) => Object.assign({ id: 7, windowId: 1, url: 'https://www.netflix.com/browse' }, extra);
// an address as Chrome shows it to Ukai (no `tabs` permission): only on its host permissions' sites
const seen = (url) => (/^https:\/\/[^/]*(netflix|disneyplus|youtube)\.com\//.test(url || '') ? url : undefined);
const RECORD_NOW = { type: 'startHere', kind: 'record', tabId: 7, streamId: 'sid', token: 'T', jobs: [JOB] };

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
// Several listeners each, as Chrome (a wait for a page's load listens beside the background's own): `on[name](...)`
// calls them all and hands back the first one's answer.
function event(on, name) {
  const fs = [];
  on[name] = (...a) => fs.slice().map((f) => f(...a))[0];
  return {
    addListener: (f, ...rest) => {
      if (rest.length) throw new TypeError('Error in invocation of ' + name + '.addListener: This event does not support filters');
      fs.push(f);
    },
    removeListener: (f) => { const i = fs.indexOf(f); if (i >= 0) fs.splice(i, 1); },
  };
}

// `hung`: Chrome calls that never answer (by name, e.g. 'windows.get'); `fastLock`: the lock's turn gives up at once
// `playerReady`: the page's player answers ready to the quiet-until-ready wait; `slowStart`: a promise the recorder's
// start waits for
function loadBackground({ local = {}, tabs = [], jobs = [JOB], slowCreate = null, slowJobs = null, fastLock = false, playerReady = false, slowStart = null } = {}) {
  const on = {};
  const hung = new Set();
  const did = [];
  const calls = [];
  const windows = new Set();
  const hand = { ago: null }; // his last click or key in a tab, as its content script answers (ms ago, or null)
  const offscreen = { state: 'idle' };
  Object.defineProperty(offscreen, 'got', { value: [], enumerable: false }); // what the recorder was sent
  const chrome = {
    storage: { local: store(local), session: store({}), onChanged: event(on, 'storage') },
    runtime: {
      getManifest: () => ({ version: '0.2.0', host_permissions: ['*://*.netflix.com/*', '*://*.disneyplus.com/*'], content_scripts: [] }),
      onMessage: event(on, 'message'),
      onStartup: event(on, 'startup'),
      getContexts: async () => [{}],
      sendMessage: async (m) => {
        did.push(['runtime.sendMessage', m.type]);
        if (m.to === 'offscreen') offscreen.got.push(plain(m));
        if (m.to === 'offscreen' && m.type === 'status') return offscreen;
        if (m.to === 'offscreen' && (m.type === 'start' || m.type === 'startSeason')) {
          if (slowStart) await slowStart;
          offscreen.state = 'running';
          return { ok: true };
        }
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
      // as Chrome without the `tabs` permission: a tab's address only on a site Ukai has host permission for
      get: async (id) => { const t = tabs.find((x) => x.id === id); if (!t) throw new Error('No tab'); return Object.assign({ mutedInfo: { muted: false } }, t, { url: seen(t.url) }); },
      remove: async (id) => { did.push(['tabs.remove', id]); tabs.splice(tabs.findIndex((t) => t.id === id), 1); },
      // a new address: the tab has it, and Chrome says so (the address, then the load complete)
      update: async (id, v) => {
        did.push(['tabs.update', id, plain(v)]);
        const t = tabs.find((x) => x.id === id);
        if (t && v.url) {
          t.url = v.url;
          setImmediate(() => { on.updated(id, Object.assign({ status: 'loading' }, seen(v.url) ? { url: v.url } : {})); setImmediate(() => on.updated(id, { status: 'complete' })); });
        }
      },
      // the page's player answers ready (Record now's quiet-until-ready wait pauses it once)
      sendMessage: async (id, m) => {
        did.push(['tabs.sendMessage', id, plain(m)]);
        if (m.type === 'lastInput') return { ago: hand.ago };
        return m.op === 'state' ? { result: { ok: true, apiReady: !!playerReady } } : { ok: true };
      },
      onUpdated: event(on, 'updated'),
      onRemoved: event(on, 'tabRemoved'),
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
    // the notice's once-a-second retry and the quiet-until-ready wait, without the second; the run log's gathering (400 ms)
    setTimeout: (f, ms) => (ms === 1000 || ms === 400 ? setImmediate(f) : setTimeout(f, fastLock && ms === 20000 ? 30 : ms)), clearTimeout,
    fetch: async (url, opts) => door(url, opts), AbortController,
  };
  ctx.self = ctx;
  ctx.importScripts = (...names) => names.forEach((n) => vm.runInContext(read('src/' + n), ctx, { filename: n }));
  vm.createContext(ctx);
  vm.runInContext(read('src/background.js'), ctx, { filename: 'background.js' });
  const send = (m) => new Promise((resolve) => { if (!on.message(m, {}, (r) => resolve(plain(r)))) resolve(undefined); });
  return { chrome, on, did, calls, windows, offscreen, send, tabs, hung, hand };
}

test('the worker loads as in Chrome: every listener is there (a filter on one would stop the whole worker)', () => {
  // Chrome throws "This event does not support filters" for tabs.onUpdated's second argument; at the top of the service
  // worker that left Ukai with no background at all: Send stayed pressed, the mining box never came
  const bg = loadBackground();
  for (const k of ['message', 'alarm', 'updated', 'removed', 'tabRemoved', 'startup']) assert.strictEqual(typeof bg.on[k], 'function', k);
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
  bg.offscreen.state = 'idle';
  bg.tabs.push(HIS());
  const r = await within(bg.send(RECORD_NOW));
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

test('Record now while Record by itself\'s window waits for the press: that window gives way (no miss), the run starts in his tab', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true }, tabs: [HIS()] });
  bg.on.alarm({ name: 'flush' });
  await settle();
  const r = await bg.send(RECORD_NOW);
  assert.ok(r.ok);
  assert.ok(bg.did.some((d) => d[0] === 'windows.remove' && d[1] === 90));
  assert.strictEqual(bg.chrome.storage.session.o.auto, undefined);
  await bg.on.removed(90);
  assert.strictEqual(bg.chrome.storage.local.o.autoBackoff, undefined);
  assert.strictEqual(bg.did.filter((d) => d[0] === 'windows.create').length, 1, 'no window for Record now');
});

test('he put a tab of his own into Ukai\'s waiting window: only Ukai\'s tab goes', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  bg.tabs.push({ id: 61, url: 'https://example.org/', windowId: 90 }, HIS());
  await bg.send(RECORD_NOW);
  assert.ok(bg.did.some((d) => d[0] === 'tabs.remove' && d[1] === 50));
  assert.ok(!bg.did.some((d) => d[0] === 'windows.remove' && d[1] === 90));
});

test('the start of the recording takes the notice away (never in a clip)', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  await bg.send({ type: 'captureLive', tabId: 50, windowId: 90 });
  assert.ok(bg.did.some((d) => d[0] === 'tabs.sendMessage' && d[1] === 50 && d[2].type === 'notice' && d[2].text === null));
});

test('Surasura slow to list its jobs: Record now does not wait for it, and the look then opens no second window', async () => {
  let answer;
  const bg = loadBackground({ local: { token: 'T', autoRecord: true }, tabs: [HIS()], slowJobs: new Promise((r) => { answer = r; }) });
  bg.on.alarm({ name: 'flush' });
  await settle(); // the look is waiting on GET /v1/jobs
  assert.ok(bg.calls.some((u) => u.endsWith('/v1/jobs')));
  const r = await Promise.race([bg.send(RECORD_NOW), new Promise((res) => setTimeout(() => res('hung'), 500))]);
  assert.notStrictEqual(r, 'hung', 'Record now waited on Surasura');
  assert.ok(r.ok);
  answer();
  await settle();
  assert.strictEqual(bg.did.filter((d) => d[0] === 'windows.create').length, 0, 'a window of Ukai\'s beside Record now\'s run');
  assert.strictEqual(bg.chrome.storage.session.o.auto, undefined);
});

test('Surasura answers while Record now\'s run is still starting: the look reads busy and opens no window', async () => {
  let answer, started;
  const bg = loadBackground({
    local: { token: 'T', autoRecord: true },
    tabs: [HIS()],
    slowJobs: new Promise((r) => { answer = r; }),
    slowStart: new Promise((r) => { started = r; }),
  });
  bg.on.alarm({ name: 'flush' });
  await settle(); // the look waits on GET /v1/jobs
  const pending = bg.send(RECORD_NOW); // Record now: the recorder is starting
  await settle();
  answer(); // Surasura answers now: the recorder does not say running yet
  await settle();
  started();
  assert.ok((await pending).ok);
  await settle();
  assert.strictEqual(bg.did.filter((d) => d[0] === 'windows.create').length, 0, 'a window of Ukai\'s beside Record now\'s run');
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

test('once the capture is live the quiet-until-ready wait never pauses (a pause after the walk\'s play: "play did not start")', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true }, playerReady: true });
  // the one click lands as Record by itself's window is marked, before its quiet wait first asks the page
  bg.chrome.action.setBadgeText = async (v) => { if (v.text) bg.send({ type: 'captureLive', tabId: 50, windowId: 90 }); };
  bg.on.alarm({ name: 'flush' });
  await settle();
  assert.ok(!bg.did.some((d) => d[0] === 'tabs.sendMessage' && d[2].op === 'pause'), JSON.stringify(bg.did.filter((d) => d[0] === 'tabs.sendMessage')));

  // before any capture it still quiets Netflix's autoplay
  const bg2 = loadBackground({ local: { token: 'T', autoRecord: true }, playerReady: true });
  bg2.on.alarm({ name: 'flush' });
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
  bg2.on.storage({ autoRecord: { oldValue: true, newValue: false } }, 'local');
  await settle();
  assert.ok(bg2.chrome.storage.local.o.autoBackoff);
  // v6 (UKAI-SYNC-2WAY): Surasura's change lands in the box itself: turned on, the back-off starts afresh too
  const bg3 = loadBackground({ local: { token: 'T', autoBackoff: { misses: 3, nextAt: Date.now() + 3600000 } } });
  bg3.on.storage({ autoRecord: { oldValue: false, newValue: true } }, 'local');
  await settle();
  assert.strictEqual(bg3.chrome.storage.local.o.autoBackoff, undefined);
  // v5's say handed over to the box (on before, on after): the back-off stays
  const bg4 = loadBackground({ local: { token: 'T', autoBackoff: { misses: 3, nextAt: 1 } } });
  bg4.on.storage({ surasuraAuto: { oldValue: true, newValue: null }, autoRecord: { oldValue: false, newValue: true } }, 'local');
  await settle();
  assert.ok(bg4.chrome.storage.local.o.autoBackoff);
});

test('Surasura says off: the minute\'s look opens nothing though Ukai\'s box is ticked', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true, surasuraAuto: false } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  assert.ok(!bg.did.some((d) => d[0] === 'windows.create'));
  assert.ok(!bg.calls.some((u) => u.endsWith('/v1/jobs')));
});

test('the capture goes live while the quiet wait asks the page for its state: no pause follows', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true }, playerReady: true });
  const real = bg.chrome.tabs.sendMessage;
  bg.chrome.tabs.sendMessage = async (id, m) => {
    // the one click lands while the page answers the state question
    if (m.op === 'state') await bg.send({ type: 'captureLive', tabId: 50, windowId: 90 });
    return real(id, m);
  };
  bg.on.alarm({ name: 'flush' });
  await settle();
  assert.ok(!bg.did.some((d) => d[0] === 'tabs.sendMessage' && d[2].op === 'pause'));
});

// ---- Record now and the season walk in the tab he pressed in (UKAI-AUTO-3) ----

const lent = (bg) => plain(bg.chrome.storage.session.o.lent);
const stops = (bg) => bg.offscreen.got.filter((m) => m.type === 'stop');
// the run opens its first episode in his tab, as the walk does: navigate, then the opening is over
async function opensEpisode(bg) {
  assert.deepStrictEqual(await bg.send({ type: 'navigate', tabId: 7, url: JOB.url }), { ok: true });
  await settle();
  assert.deepStrictEqual(await bg.send({ type: 'settled', tabId: 7, ok: true }), { ok: true });
}

test('Record now: one message, no window; the run starts at once in the tab he pressed in, which is noted to bring him back', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  assert.deepStrictEqual(await bg.send(RECORD_NOW), { ok: true });
  assert.ok(!bg.did.some((d) => d[0] === 'windows.create'), 'a window opened');
  const start = bg.offscreen.got.find((m) => m.type === 'start');
  assert.deepStrictEqual([start.tabId, start.streamId, start.here, start.jobs.map((j) => j.job)], [7, 'sid', true, [2]]);
  assert.deepStrictEqual(lent(bg), { tabId: 7, home: 'https://www.netflix.com/browse', muted: false, ids: ['81000002'] });
  assert.ok(!bg.did.some((d) => d[0] === 'tabs.update'), 'his tab was changed before the recorder took it');
});

test('Record now on a tab that is not Netflix or Disney+ (his mail, say): refused, nothing started, the tab untouched', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS({ url: 'https://mail.example.org/inbox' })] });
  const r = await bg.send(RECORD_NOW);
  assert.strictEqual(r.ok, false);
  assert.match(r.why, /Netflix or Disney\+ tab/);
  assert.strictEqual(bg.offscreen.got.filter((m) => m.type === 'start').length, 0);
  assert.strictEqual(lent(bg), undefined);
});

test('Record now while a run is on, or the recorder says no: refused, and his tab is not kept', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  bg.offscreen.state = 'running';
  assert.match((await bg.send(RECORD_NOW)).why, /already recording/);
  assert.strictEqual(lent(bg), undefined);
  const bg2 = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  bg2.chrome.runtime.sendMessage = async (m) => (m.type === 'start' ? { ok: false, why: 'already running' } : { ok: true });
  assert.deepStrictEqual(await bg2.send(RECORD_NOW), { ok: false, why: 'already running' });
  assert.strictEqual(lent(bg2), undefined);
});

test('the run ends: his tab goes back to the address he pressed on, and only then gets its sound back as he had it', async () => {
  for (const muted of [false, true]) {
    const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS({ mutedInfo: { muted } })] });
    await bg.send(RECORD_NOW);
    await opensEpisode(bg);
    assert.strictEqual(bg.tabs[0].url, JOB.url);
    bg.did.length = 0;
    assert.deepStrictEqual(await bg.send({ type: 'runEnded', tabId: 7 }), { ok: true });
    const ups = bg.did.filter((d) => d[0] === 'tabs.update').map((d) => d[2]);
    assert.deepStrictEqual(ups, [{ url: 'https://www.netflix.com/browse' }, { muted }]);
    assert.strictEqual(lent(bg), undefined);
    assert.strictEqual(stops(bg).length, 0, 'his own address change? no: Ukai\'s');
  }
});

test('pressed on an episode page: back on it, its player paused before its sound comes back', async () => {
  const home = 'https://www.netflix.com/watch/80000001?trackId=1';
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS({ url: home })], playerReady: true });
  await bg.send(Object.assign({}, RECORD_NOW));
  await opensEpisode(bg);
  bg.did.length = 0;
  await bg.send({ type: 'runEnded', tabId: 7 });
  const order = bg.did.filter((d) => d[0] === 'tabs.update' || (d[0] === 'tabs.sendMessage' && d[2].op === 'pause'));
  assert.deepStrictEqual(order.map((d) => (d[0] === 'tabs.update' ? Object.keys(d[2])[0] : 'pause')), ['url', 'pause', 'muted']);
});

test('he goes elsewhere in that tab: the run stops with plain words, and he is never pulled back', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  await opensEpisode(bg);
  bg.hand.ago = 400; // his click on a title (a page of the site's, the same page changing its address)
  bg.tabs[0].url = 'https://www.netflix.com/title/80000009';
  bg.on.updated(7, { url: bg.tabs[0].url });
  await settle();
  assert.deepStrictEqual(stops(bg).map((m) => m.why), ['stopped (you left the tab)']);
  assert.strictEqual(lent(bg).left, true);
  // the walk can no longer drive it
  assert.strictEqual((await bg.send({ type: 'page', tabId: 7, op: 'play' })).ok, false);
  bg.did.length = 0;
  await bg.send({ type: 'runEnded', tabId: 7 });
  assert.deepStrictEqual(bg.did.filter((d) => d[0] === 'tabs.update').map((d) => d[2]), [{ muted: false }], 'pulled back to where he pressed');
});

test('his tab moving between the run\'s own episodes, or the site redirecting while one opens, is not his', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()], jobs: [JOB] });
  await bg.send(RECORD_NOW);
  // opening: Ukai's navigation, and a redirect of the site's before the walk says the opening is over
  await bg.send({ type: 'navigate', tabId: 7, url: JOB.url });
  await settle();
  bg.on.updated(7, { url: 'https://www.netflix.com/browse?redirected=1' });
  await settle();
  assert.strictEqual(stops(bg).length, 0, 'a redirect while opening read as his');
  await bg.send({ type: 'settled', tabId: 7, ok: true });
  bg.on.updated(7, { url: JOB.url + '?trackId=155' }); // the site adds to the episode's address
  await settle();
  assert.strictEqual(stops(bg).length, 0);
});

test('an episode that did not open and his tab is off Netflix now: his move, the run stops; still on Netflix: the walk goes on', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  await bg.send({ type: 'navigate', tabId: 7, url: JOB.url });
  bg.tabs[0].url = 'https://www.netflix.com/browse'; // a page that would not open (removed, another region)
  await bg.send({ type: 'settled', tabId: 7, ok: false });
  await settle();
  assert.strictEqual(stops(bg).length, 0);
  await bg.send({ type: 'navigate', tabId: 7, url: JOB.url });
  bg.tabs[0].url = 'https://news.example.org/'; // he went elsewhere while it opened
  await bg.send({ type: 'settled', tabId: 7, ok: false });
  await settle();
  assert.deepStrictEqual(stops(bg).map((m) => m.why), ['stopped (you left the tab)']);
});

test('he goes to a site Ukai can\'t see (Chrome gives no address): his move, the run stops, and he is never navigated back', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  await opensEpisode(bg);
  bg.tabs[0].url = 'https://mail.example.org/inbox';
  bg.on.updated(7, { status: 'loading' }); // as Chrome: no url in the change for a site without host permission
  await settle();
  assert.deepStrictEqual(stops(bg).map((m) => m.why), ['stopped (you left the tab)']);
  // the walk's next episode is refused, not opened in his tab
  assert.strictEqual((await bg.send({ type: 'navigate', tabId: 7, url: JOB.url })).ok, false);
  bg.did.length = 0;
  await bg.send({ type: 'runEnded', tabId: 7 });
  assert.ok(!bg.did.some((d) => d[0] === 'tabs.update' && d[2].url), 'navigated back: ' + JSON.stringify(bg.did));
});

test('he goes to his mail while an episode opens: his move at once (the site\'s own redirects stay on the site)', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  await bg.send({ type: 'navigate', tabId: 7, url: JOB.url });
  await settle();
  bg.tabs[0].url = 'https://mail.example.org/';
  bg.on.updated(7, { status: 'loading' });
  await settle();
  assert.deepStrictEqual(stops(bg).map((m) => m.why), ['stopped (you left the tab)']);
});

test('the walk asks to open an episode while his tab is off the sites (a move not heard): refused, his leave', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  bg.tabs[0].url = 'https://mail.example.org/';
  assert.strictEqual((await bg.send({ type: 'navigate', tabId: 7, url: JOB.url })).ok, false);
  assert.strictEqual(bg.tabs[0].url, 'https://mail.example.org/');
  assert.deepStrictEqual(stops(bg).map((m) => m.why), ['stopped (you left the tab)']);
});

test('Record now pressed in two windows at once: the second is refused and the first run keeps its tab', async () => {
  let started;
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS(), HIS({ id: 9, windowId: 3 })], slowStart: new Promise((r) => { started = r; }) });
  const a = bg.send(RECORD_NOW);
  await settle();
  const b = await bg.send(Object.assign({}, RECORD_NOW, { tabId: 9 }));
  assert.strictEqual(b.ok, false);
  started();
  assert.deepStrictEqual(await a, { ok: true });
  assert.strictEqual(lent(bg).tabId, 7);
});

test('a reload of his tab (a load with no new address) on Netflix is no move; YouTube while an episode opens is', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  bg.on.updated(7, { status: 'loading' }); // the browse page he pressed on, loading again
  await settle();
  assert.strictEqual(stops(bg).length, 0);
  await bg.send({ type: 'navigate', tabId: 7, url: JOB.url });
  await settle();
  bg.tabs[0].url = 'https://www.youtube.com/watch?v=abc'; // Ukai sees YouTube addresses, but no run goes there
  bg.on.updated(7, { status: 'loading', url: bg.tabs[0].url });
  await settle();
  assert.deepStrictEqual(stops(bg).map((m) => m.why), ['stopped (you left the tab)']);
});

test('two presses landing together: the second is refused before anything is awaited', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS(), HIS({ id: 9, windowId: 3 })] });
  const [a, b] = await Promise.all([bg.send(RECORD_NOW), bg.send(Object.assign({}, RECORD_NOW, { tabId: 9 }))]);
  assert.deepStrictEqual([a.ok, b.ok], [true, false]);
  assert.strictEqual(lent(bg).tabId, 7);
});

test('he closes that tab: the run stops ("the tab was closed"); another tab closing changes nothing', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS(), { id: 8, windowId: 1, url: 'https://example.org/' }] });
  await bg.send(RECORD_NOW);
  bg.on.tabRemoved(8, {});
  await settle();
  assert.strictEqual(stops(bg).length, 0);
  bg.tabs.splice(0, 1);
  bg.on.tabRemoved(7, { isWindowClosing: false });
  await settle();
  assert.deepStrictEqual(stops(bg).map((m) => m.why), ['stopped (the tab was closed)']);
  await bg.send({ type: 'runEnded', tabId: 7 });
  assert.strictEqual(lent(bg), undefined);
});

test('the season walk: one message, it starts at once in his tab with its episodes, and the same way back', async () => {
  const eps = [{ id: 81000011, seq: 1, title: 'E1' }, { id: 81000012, seq: 2, title: 'E2' }];
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS({ url: 'https://www.netflix.com/watch/81000011' })] });
  const r = await bg.send({ type: 'startHere', kind: 'season', tabId: 7, streamId: 'sid', token: 'T', episodes: eps, language: 'ja' });
  assert.deepStrictEqual(r, { ok: true });
  const start = bg.offscreen.got.find((m) => m.type === 'startSeason');
  assert.deepStrictEqual([start.tabId, start.streamId, start.language, start.episodes.length], [7, 'sid', 'ja', 2]);
  assert.deepStrictEqual(lent(bg).ids, ['81000011', '81000012']);
  assert.ok(!bg.did.some((d) => d[0] === 'windows.create'));
  // a walk's own episode is not his move; the browse page is
  bg.on.updated(7, { url: 'https://www.netflix.com/watch/81000012' });
  await settle();
  assert.strictEqual(stops(bg).length, 0);
  bg.hand.ago = 120; // Netflix's logo, clicked
  bg.on.updated(7, { url: 'https://www.netflix.com/browse' });
  await settle();
  assert.strictEqual(stops(bg).length, 1);
});

test('an episode that will not open is counted across runs, by job; a good open forgets it', async () => {
  const bg = loadBackground({ local: { token: 'T' } });
  assert.deepStrictEqual(await bg.send({ type: 'openFailed', job: 2 }), { count: 1 });
  assert.deepStrictEqual(await bg.send({ type: 'openFailed', job: 3 }), { count: 1 });
  assert.deepStrictEqual(await bg.send({ type: 'openFailed', job: 2 }), { count: 2 });
  await bg.send({ type: 'openOk', job: 2 });
  assert.deepStrictEqual(plain(bg.chrome.storage.local.o.openFails), { 3: 1 });
});

test('Record by itself\'s run ends: its own window closes (one recorder end for both)', async () => {
  const bg = loadBackground({ local: { token: 'T', autoRecord: true } });
  bg.on.alarm({ name: 'flush' });
  await settle();
  await bg.send({ type: 'runEnded', tabId: 50 });
  assert.ok(bg.did.some((d) => d[0] === 'windows.remove' && d[1] === 90));
});

test('the run ends while his tab is on a site Ukai can\'t see (the move never heard): it stays there', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  await opensEpisode(bg);
  bg.tabs[0].url = 'https://mail.example.org/'; // no event reached the worker (it was asleep)
  bg.did.length = 0;
  await bg.send({ type: 'runEnded', tabId: 7 });
  assert.ok(!bg.did.some((d) => d[0] === 'tabs.update' && d[2].url), JSON.stringify(bg.did));
  assert.strictEqual(bg.tabs[0].url, 'https://mail.example.org/');
});

// ---- UKAI-AUTO-4: Sonic's live run stopped after one clip as "you left the tab" ----
// Chrome reports an address change of the page itself (Netflix's history.pushState / replaceState: the next episode
// at an episode's end) as tabs.onUpdated with the new `url`, and a `status` that is 'loading' only if the tab counts as
// loading at that moment (Chromium tabs_event_router.cc / extension_tab_util.cc): both forms are sent here.
const fromTab = (bg, m, tab, frameId = 0) => new Promise((resolve) => {
  if (!bg.on.message(m, { tab: { id: tab }, frameId, url: m.url }, (r) => resolve(plain(r)))) resolve(undefined);
});
const logOf = (bg) => plain(bg.chrome.storage.local.o.runLog || []);

test('Netflix plays the next episode by itself in his tab (only its address changes): no leave; the walk takes it back', async () => {
  for (const change of [{ url: 'https://www.netflix.com/watch/81000003?trackId=14170286' },
    { status: 'loading', url: 'https://www.netflix.com/watch/81000003' }]) {
    const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
    await bg.send(RECORD_NOW);
    await opensEpisode(bg);
    bg.tabs[0].url = change.url;
    bg.on.updated(7, change);
    bg.on.updated(7, { status: 'complete' });
    await settle();
    assert.strictEqual(stops(bg).length, 0, 'read as his leave: ' + JSON.stringify(change));
    assert.strictEqual(lent(bg).left, undefined);
    // the walk still drives it (to take it back to its episode)
    assert.deepStrictEqual(await bg.send({ type: 'navigate', tabId: 7, url: JOB.url }), { ok: true });
    const seen = logOf(bg).find((e) => e.ev === 'address' && e.verdict === 'site-moved-on');
    assert.strictEqual(seen.to, 'www.netflix.com/watch/81000003', 'the run log names it, path only');
  }
});

test('his click or key in that tab, then Netflix\'s logo, a title, search or an episode he picked (the page itself, no load): his leave', async () => {
  for (const url of ['https://www.netflix.com/browse', 'https://www.netflix.com/search?q=x', 'https://www.netflix.com/title/80000009',
    'https://www.netflix.com/watch/81000007']) {
    const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
    await bg.send(RECORD_NOW);
    await opensEpisode(bg);
    bg.hand.ago = 900;
    bg.tabs[0].url = url;
    bg.on.updated(7, { url });
    await settle();
    assert.deepStrictEqual(stops(bg).map((m) => m.why), ['stopped (you left the tab)'], url);
    assert.strictEqual(logOf(bg).filter((e) => e.ev === 'address').pop().input, '900 ms ago');
  }
});

test('the site going to another of its pages with no hand of his (none, or longer than 15 s ago): the site\'s own, no leave', async () => {
  for (const ago of [null, 15000, 600000]) {
    const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
    await bg.send(RECORD_NOW);
    await opensEpisode(bg);
    bg.hand.ago = ago;
    bg.tabs[0].url = 'https://www.netflix.com/browse'; // e.g. after a finale's end screen
    bg.on.updated(7, { url: bg.tabs[0].url });
    await settle();
    assert.strictEqual(stops(bg).length, 0, String(ago));
    assert.strictEqual(logOf(bg).filter((e) => e.ev === 'address').pop().verdict, 'site-moved-on');
  }
});

test('the back button bringing a page back whole (no new script run, only its pageshow): his leave unless it is the run\'s', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  await opensEpisode(bg);
  await fromTab(bg, { type: 'docStart', url: JOB.url, restored: true }, 7);
  await settle();
  assert.strictEqual(stops(bg).length, 0);
  await fromTab(bg, { type: 'docStart', url: 'https://www.netflix.com/browse', restored: true }, 7);
  await settle();
  assert.deepStrictEqual(stops(bg).map((m) => m.why), ['stopped (the tab loaded a page Ukai didn\'t open)']);
  assert.strictEqual(logOf(bg).filter((e) => e.ev === 'new-page').pop().restored, true);
});

test('a new page loaded in that tab that the walk did not open: his leave, even another episode; the walk\'s own loads and a reload of its episode are not', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  // the walk's own opening: its page starts while `opening`
  await bg.send({ type: 'navigate', tabId: 7, url: JOB.url });
  await fromTab(bg, { type: 'docStart', url: JOB.url }, 7);
  await fromTab(bg, { type: 'docStart', url: 'https://www.netflix.com/browse?redirected=1' }, 7); // the site's redirect meanwhile
  await bg.send({ type: 'settled', tabId: 7, ok: true });
  // the run's episode loaded again, a frame inside the page, another tab's page: none of them his move in this tab
  await fromTab(bg, { type: 'docStart', url: JOB.url + '?trackId=3' }, 7);
  await fromTab(bg, { type: 'docStart', url: 'https://www.netflix.com/watch/81000099' }, 7, 3);
  await fromTab(bg, { type: 'docStart', url: 'https://www.netflix.com/watch/81000099' }, 8);
  await settle();
  assert.strictEqual(stops(bg).length, 0);
  // he typed or picked another episode's address (a load Ukai did not make): his
  await fromTab(bg, { type: 'docStart', url: 'https://www.netflix.com/watch/81000099' }, 7);
  await settle();
  assert.deepStrictEqual(stops(bg).map((m) => m.why), ['stopped (the tab loaded a page Ukai didn\'t open)']);
  assert.ok(logOf(bg).some((e) => e.ev === 'new-page' && e.verdict === 'his'));
});

test('a page starting with no run on: nothing stopped, nothing logged (the worker only wakes)', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  assert.deepStrictEqual(await fromTab(bg, { type: 'docStart', url: 'https://www.netflix.com/browse' }, 7), { ok: true });
  await settle();
  assert.strictEqual(stops(bg).length, 0);
  assert.deepStrictEqual(logOf(bg), []);
});

test('the run log: the run\'s start, every address change with its verdict, the recorder\'s lines, the end; never his other sites', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  await opensEpisode(bg);
  await bg.send({ to: 'background', type: 'runLog', src: 'rec', ev: 'clip', data: { job: 2, n: 0, tracks: 'audio:live video:live' } });
  bg.tabs[0].url = 'https://mail.example.org/inbox?secret=1';
  bg.on.updated(7, { status: 'loading' });
  await settle();
  await bg.send({ type: 'runEnded', tabId: 7 });
  await settle();
  const log = logOf(bg);
  const evs = log.map((e) => e.src + ':' + e.ev);
  for (const ev of ['bg:lent', 'bg:navigate', 'bg:settled', 'rec:clip', 'bg:address', 'bg:left', 'bg:run-ended']) assert.ok(evs.includes(ev), ev + ' missing: ' + evs);
  assert.ok(evs.indexOf('bg:lent') < evs.indexOf('rec:clip') && evs.indexOf('rec:clip') < evs.indexOf('bg:left'), 'in order: ' + evs);
  assert.ok(log.every((e) => typeof e.t === 'number'));
  assert.ok(!JSON.stringify(log).includes('mail.example.org'), 'his other site in the log');
  assert.deepStrictEqual(log.filter((e) => e.ev === 'address').map((e) => e.verdict), ['opening', 'his']); // the walk's load, then his move
});

test('the run log keeps the last 3000 entries, oldest dropped first; the recorder\'s entries keep their own time', async () => {
  const bg = loadBackground({ local: { token: 'T', runLog: Array.from({ length: 3000 }, (_, i) => ({ t: i, src: 'rec', ev: 'old' + i })) } });
  await bg.send({ to: 'background', type: 'runLog', src: 'rec', ev: 'new', data: {}, t: 1765788000123 });
  await bg.send({ to: 'background', type: 'runLog', src: 'rec', ev: 'newer', data: {} });
  await settle();
  const log = logOf(bg);
  assert.strictEqual(log.length, 3000);
  assert.strictEqual(log[0].ev, 'old2');
  assert.deepStrictEqual(log.slice(-2).map((e) => e.ev), ['new', 'newer']);
  assert.strictEqual(log[2998].t, 1765788000123);
});

test('the tab closed while its run was on: asked about it, the background says gone ("closed"), not "you left"', async () => {
  const bg = loadBackground({ local: { token: 'T' }, tabs: [HIS()] });
  await bg.send(RECORD_NOW);
  await opensEpisode(bg);
  bg.tabs.splice(0, 1);
  bg.on.tabRemoved(7, { isWindowClosing: false }); // marks it left, then its Stop goes
  await settle();
  assert.strictEqual(lent(bg).left, true);
  assert.deepStrictEqual(await bg.send({ type: 'tabAlive', tabId: 7 }), { alive: false });
});
