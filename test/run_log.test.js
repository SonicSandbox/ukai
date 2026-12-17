// UKAI-AUTO-4: the recorder's capture ending by itself (offscreen/offscreen.js), and the run log's copy on the ⚙ page
// (options/options.js).
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { makeDom, loadHint } = require('./fakedom.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const plain = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

// A tab capture's track as Chrome makes one: 'live' until it ends. Chrome ends it by itself (the tab closed, the capture
// cut): readyState 'ended' and its `ended` event. A track the page stops itself (stop()) fires no `ended` (Media Capture
// and Streams spec, MediaStreamTrack.stop()).
function track(kind) {
  const t = { kind, readyState: 'live', muted: false, onended: null, onmute: null, onunmute: null };
  t.stop = () => { t.readyState = 'ended'; };
  t.endByChrome = () => { t.readyState = 'ended'; if (t.onended) t.onended(); };
  return t;
}

// the recorder with a fake capture; the walk replaced by one that waits until the test lets it look at its env
// `tab`: what the background answers when asked whether the tab is still there ({alive: true} while it is)
function loadRecorder(tab = () => ({ alive: true })) {
  let onMessage = null;
  const relayed = [];
  const tracks = [track('audio'), track('video')];
  const stream = { getTracks: () => tracks.slice(), getVideoTracks: () => tracks.filter((t) => t.kind === 'video') };
  const chrome = {
    runtime: {
      onMessage: { addListener: (f) => { onMessage = f; } },
      sendMessage: async (m) => { relayed.push(plain(m)); return m.type === 'tabAlive' ? (relayed.filter((x) => x.type === 'tabAlive').length === 1 ? { alive: true } : tab()) : { ok: true }; },
    },
  };
  const el = () => ({ play: async () => {}, getContext: () => ({ drawImage() {}, getImageData: () => ({ data: [] }) }), muted: false });
  const node = () => ({ connect() {}, gain: {}, getFloatTimeDomainData() {}, fftSize: 32 });
  let walkEnv = null, walkGo = null, walkFail = null;
  const ctx = {
    chrome, console: { log() {} }, Promise, Object, JSON, Date, Error, String, Array, Set, Map, Math, Number, URL, Float32Array,
    setTimeout, clearTimeout, setInterval, clearInterval, fetch: async () => { throw new Error('no network'); },
    navigator: { mediaDevices: { getUserMedia: async () => stream } },
    document: { createElement: el },
    MediaStream: function MediaStream() {},
    MediaRecorder: Object.assign(function MediaRecorder() {}, { isTypeSupported: () => true }),
    AudioContext: function AudioContext() { return { createAnalyser: node, createGain: node, createMediaStreamSource: node, destination: {}, close() {} }; },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ['src/delivery.js', 'src/walk.js']) vm.runInContext(read(f), ctx, { filename: f });
  ctx.SurasuraWalk.runBatch = (jobs, env) => { walkEnv = env; return new Promise((r, j) => { walkGo = r; walkFail = j; }); };
  vm.runInContext(read('offscreen/offscreen.js'), ctx, { filename: 'offscreen.js' });
  const send = (m) => new Promise((resolve) => { if (!onMessage(m, {}, (r) => resolve(plain(r)))) setImmediate(() => resolve(undefined)); });
  return { send, relayed, tracks, env: () => walkEnv, finish: (r) => walkGo(r), fail: (e) => walkFail(e) };
}

test('the capture ends by itself mid-run: the tab is muted at once, the run stops with the recorder\'s own words, and the log says which track', async () => {
  const o = loadRecorder();
  assert.deepStrictEqual(await o.send({ to: 'offscreen', type: 'start', tabId: 7, streamId: 's', token: 'T', here: true, jobs: [{ job: 15, video_id: '81947282', lines: [{ n: 0 }] }] }), { ok: true });
  await settle();
  const env = o.env();
  assert.ok(env, 'the walk did not start');
  assert.deepStrictEqual([env.streamAlive(), env.shouldStop()], [true, false]);
  o.relayed.length = 0;
  o.tracks[0].endByChrome(); // the sound's track: the tab's sound would go to the speakers
  await settle();
  assert.strictEqual(env.streamAlive(), false, 'a capture with its sound gone read as alive');
  assert.strictEqual(env.shouldStop(), true);
  assert.strictEqual(await env.stopWhy(), 'stopped (the tab\'s recording ended by itself)');
  assert.ok(o.relayed.some((m) => m.type === 'muteTab' && m.tabId === 7 && m.on === true), 'not muted at once');
  assert.ok(o.relayed.some((m) => m.type === 'runLog' && m.ev === 'capture-ended' && m.data.track === 'audio'));
  // a later Stop (his, or "you left the tab") keeps the first words
  await o.send({ to: 'offscreen', type: 'stop', why: 'stopped (you left the tab)' });
  assert.strictEqual(await env.stopWhy(), 'stopped (the tab\'s recording ended by itself)');
  o.finish({ status: 'stopped', results: [] });
  await settle();
  const st = await o.send({ to: 'offscreen', type: 'status' });
  assert.strictEqual(st.result.why, 'stopped (the tab\'s recording ended by itself)');
  assert.ok(o.relayed.some((m) => m.type === 'runEnded'));
});

test('a Stop before any track ends keeps its own words; the tracks Ukai stops at the end are no "ended by itself"', async () => {
  const o = loadRecorder();
  await o.send({ to: 'offscreen', type: 'start', tabId: 7, streamId: 's', token: 'T', here: true, jobs: [] });
  await settle();
  await o.send({ to: 'offscreen', type: 'stop', why: 'stopped (you left the tab)' });
  o.finish({ status: 'stopped', results: [] });
  await settle();
  assert.strictEqual((await o.send({ to: 'offscreen', type: 'status' })).result.why, 'stopped (you left the tab)');
  assert.ok(o.tracks.every((t) => t.readyState === 'ended'), 'the capture was let go');
  assert.ok(!o.relayed.some((m) => m.type === 'runLog' && m.ev === 'capture-ended'));
  const evs = o.relayed.filter((m) => m.type === 'runLog').map((m) => m.ev);
  for (const ev of ['run-start', 'capture-live', 'stop', 'run-end', 'release']) assert.ok(evs.includes(ev), ev + ' not logged: ' + evs);
  // the tab closed: the background's Stop ("the tab was closed") and Chrome ending the capture come together; the first
  // words stay (the capture ending is its effect, not another cause)
  const c = loadRecorder();
  await c.send({ to: 'offscreen', type: 'start', tabId: 7, streamId: 's', token: 'T', here: true, jobs: [] });
  await settle();
  await c.send({ to: 'offscreen', type: 'stop', why: 'stopped (the tab was closed)' });
  c.tracks[1].endByChrome();
  assert.strictEqual(await c.env().stopWhy(), 'stopped (the tab was closed)');
});

test('the tab closed, its capture\'s end heard first (the likelier order in Chrome): "the tab was closed", never "ended by itself"', async () => {
  // the background answers "not alive" for a closed tab; and its own Stop may land while that answer is on its way
  for (const late of [false, true]) {
    const o = loadRecorder(() => ({ alive: false }));
    await o.send({ to: 'offscreen', type: 'start', tabId: 7, streamId: 's', token: 'T', here: true, jobs: [] });
    await settle();
    o.tracks[1].endByChrome();
    assert.strictEqual(o.env().shouldStop(), true, 'stopped at once');
    if (late) await o.send({ to: 'offscreen', type: 'stop', why: 'stopped (the tab was closed)' });
    assert.strictEqual(await o.env().stopWhy(), 'stopped (the tab was closed)');
    o.finish({ status: 'stopped', results: [] });
    await settle();
    assert.strictEqual((await o.send({ to: 'offscreen', type: 'status' })).result.why, 'stopped (the tab was closed)');
  }
  // closing the tab marks it left in the background before its Stop goes: asked meanwhile, the background says "not
  // lent" (as for a leave); the Stop's words, landing before that answer, are the ones kept. And the run's result waits
  // for the words: the walk ending before the answer still says why.
  let answer;
  const d = loadRecorder(() => new Promise((r) => { answer = r; }));
  await d.send({ to: 'offscreen', type: 'start', tabId: 7, streamId: 's', token: 'T', here: true, jobs: [] });
  await settle();
  d.tracks[1].endByChrome();
  await settle();
  d.finish({ status: 'stopped', results: [] });
  await d.send({ to: 'offscreen', type: 'stop', why: 'stopped (the tab was closed)' });
  await settle();
  assert.strictEqual((await d.send({ to: 'offscreen', type: 'status' })).state, 'running', 'finished before its words were known');
  answer({ alive: false, why: 'Ukai records only in the tab you pressed Record now in, or in its own window.' });
  await settle();
  assert.strictEqual(await d.env().stopWhy(), 'stopped (the tab was closed)');
  assert.strictEqual((await d.send({ to: 'offscreen', type: 'status' })).result.why, 'stopped (the tab was closed)');
  // he had left the tab (the background no longer lends it): his leave's words
  const l = loadRecorder(() => ({ alive: false, why: 'Ukai records only in the tab you pressed Record now in, or in its own window.' }));
  await l.send({ to: 'offscreen', type: 'start', tabId: 7, streamId: 's', token: 'T', here: true, jobs: [] });
  await settle();
  l.tracks[0].endByChrome();
  assert.strictEqual(await l.env().stopWhy(), 'stopped (you left the tab)');
});

// options/options.js on a fake page: the ⚙ page's Copy run log
function loadOptions(local, clip) {
  const dom = makeDom();
  const copied = [];
  const chrome = {
    storage: { local: { get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in local).map((x) => [x, local[x]])), set: async () => {}, remove: async () => {} }, session: { get: async () => ({}), remove: async () => {} }, onChanged: { addListener: () => {} } },
    runtime: { getManifest: () => ({ version: '0.2.0' }) },
  };
  const ctx = {
    chrome, document: dom.document, console: { log() {} }, Promise, Object, JSON, Date, String, Array, Number, setTimeout, clearTimeout,
    navigator: { clipboard: { writeText: async (t) => { if (clip) throw new Error(clip); copied.push(t); } } },
    fetch: async () => { throw new Error('no network'); }, AbortController,
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  loadHint(ctx);
  for (const f of ['src/delivery.js', 'src/stats.js', 'popup/pair.js', 'options/options.js']) vm.runInContext(read(f), ctx, { filename: f });
  return { els: dom.els, copied };
}

test('⚙ → Copy run log: one line per entry, local time to the millisecond, the version on top', async () => {
  const t = new Date(2026, 11, 15, 0, 35, 2, 7).getTime();
  const o = loadOptions({ runLog: [
    { t, src: 'bg', ev: 'address', tab: 7, to: 'www.netflix.com/watch/81947283', verdict: 'site-moved-on' },
    { t: t + 5, src: 'rec', ev: 'line-failed', job: 15, n: 1, why: 'seek failed', tracks: 'audio:live video:live' },
  ] });
  await o.els.copyLog.onclick();
  const lines = o.copied[0].split('\n');
  assert.match(lines[0], /^Ukai 0\.2\.0 run log, copied \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}, 2 entries$/);
  assert.strictEqual(lines[1], '2026-12-15 00:35:02.007 bg address tab=7 to=www.netflix.com/watch/81947283 verdict=site-moved-on');
  assert.strictEqual(lines[2], '2026-12-15 00:35:02.012 rec line-failed job=15 n=1 why=seek failed tracks=audio:live video:live');
  // stored in arrival order, copied in time order
  const o2 = loadOptions({ runLog: [{ t: t + 9, src: 'bg', ev: 'left' }, { t: t + 2, src: 'rec', ev: 'clip' }] });
  await o2.els.copyLog.onclick();
  assert.deepStrictEqual(o2.copied[0].split('\n').slice(1).map((l) => l.split(' ')[3]), ['clip', 'left']);
  assert.match(o.els.logMsg.children[0].textContent, /^✓ Copied \(2 lines\)$/);
  assert.ok(o.els.copyLog.afterIt && o.els.copyLog.afterIt.className === 'q', 'the button\'s ? is there');
});

test('Copy run log with no run yet, or a clipboard that refuses: says so, never throws', async () => {
  const o = loadOptions({});
  await o.els.copyLog.onclick();
  assert.deepStrictEqual(o.copied, []);
  assert.strictEqual(o.els.logMsg.children[0].textContent, 'No run yet');
  const o2 = loadOptions({ runLog: [{ t: 1, src: 'bg', ev: 'lent' }] }, 'Document is not focused.');
  await o2.els.copyLog.onclick();
  assert.strictEqual(o2.els.logMsg.children[0].textContent, '✗ Couldn\'t copy');
});

// src/content.js on a fake Netflix page: his hand (only the browser's trusted clicks and keys) and the page's start
function loadContent() {
  const on = {};
  let onMsg = null;
  const sent = [];
  const win = { addEventListener: (k, f) => { (on[k] = on[k] || []).push(f); } };
  const ctx = vm.createContext({
    window: win, JSON, Date, Object, Array, Set, Map, Promise, String, Number, Math, URL, console: { log() {} },
    setTimeout, clearTimeout, setInterval() {},
    document: { title: 'Netflix', querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    location: { href: 'https://www.netflix.com/watch/81947282?trackId=1', hostname: 'www.netflix.com' },
    chrome: { runtime: { onMessage: { addListener(f) { onMsg = f; } }, sendMessage: async (m) => { sent.push(plain(m)); return { ok: true }; } } },
  });
  ctx.self = ctx;
  for (const f of ['src/parsers.js', 'src/sites/netflix.js', 'src/watch_log.js', 'src/content.js']) vm.runInContext(read(f), ctx, { filename: f });
  const fire = (k, e) => (on[k] || []).forEach((f) => f(e));
  const ask = (m) => new Promise((resolve) => { onMsg(m, {}, (r) => resolve(plain(r))); });
  return { fire, ask, sent };
}

test('the page tells it started, and again when the back button brings it back whole; only trusted clicks and keys are his hand', async () => {
  const c = loadContent();
  assert.deepStrictEqual(c.sent, [{ type: 'docStart', url: 'https://www.netflix.com/watch/81947282?trackId=1', restored: false }]);
  c.fire('pageshow', { persisted: false });
  c.fire('pageshow', { persisted: true });
  assert.deepStrictEqual(c.sent.map((m) => m.restored), [false, true]);
  assert.deepStrictEqual(await c.ask({ type: 'lastInput' }), { ago: null });
  c.fire('keydown', { isTrusted: false }); // a page's own synthetic event (or the walk's commands): not his
  assert.deepStrictEqual(await c.ask({ type: 'lastInput' }), { ago: null });
  c.fire('pointerdown', { isTrusted: true });
  const r = await c.ask({ type: 'lastInput' });
  assert.ok(r.ago >= 0 && r.ago < 1000, JSON.stringify(r));
});

test('a late answer about an earlier run\'s capture never words the next run', async () => {
  // run 1 ends in an error before the background answered about its capture's end; run 2 starts; then the answer lands
  let answer, asked = 0;
  const o = loadRecorder(() => (++asked === 1 ? new Promise((r) => { answer = r; }) : { alive: true })); // run 2's own start: yes
  await o.send({ to: 'offscreen', type: 'start', tabId: 7, streamId: 's', token: 'T', here: true, jobs: [] });
  await settle();
  o.tracks[1].endByChrome();
  await settle();
  o.fail(new Error('boom'));
  await settle();
  assert.strictEqual((await o.send({ to: 'offscreen', type: 'status' })).state, 'finished');
  o.tracks.forEach((t) => { t.readyState = 'live'; }); // a fresh capture for run 2
  await o.send({ to: 'offscreen', type: 'start', tabId: 7, streamId: 's2', token: 'T', here: true, jobs: [] });
  await settle();
  answer({ alive: false });
  await settle();
  assert.strictEqual(await o.env().stopWhy(), null);
  assert.strictEqual(o.env().shouldStop(), false);
});
