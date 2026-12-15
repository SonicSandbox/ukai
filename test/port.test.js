// U-2: Surasura's door moves to 27632-27635 when another program holds 27631; hello finds it and every call uses it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../src/delivery.js');

// chrome.storage.session over a plain object, fresh for each test (the kept port lives there)
function freshChrome() {
  const data = {};
  globalThis.chrome = {
    storage: {
      session: {
        get: async (k) => (k in data ? { [k]: data[k] } : {}),
        set: async (v) => { Object.assign(data, v); },
        remove: async (k) => { delete data[k]; },
      },
    },
  };
  return data;
}

const portOf = (url) => +new URL(url).port;
const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });
// `up`: port -> what answers there (a function of the URL); a missing port refuses the connection
function fakeNet(up) {
  const calls = [];
  const f = async (url, opts) => {
    calls.push(url);
    const at = up[portOf(url)];
    if (!at) throw new TypeError('Failed to fetch');
    return at(url, opts);
  };
  f.calls = calls;
  return f;
}
const surasura = (url) => (url.endsWith('/v1/hello')
  ? answer(200, { app: 'surasura', contract: 3 })
  : answer(200, { ok: true, added: true, item: 1 }));
const payload = { schema: 1, site: 'netflix', video_id: '1', language: 'ja', title: 'x', cues: [[0, 1, 'ぐぐっと']] };

test('27631 refused, 27633 answers: hello keeps 27633 and post goes there', async () => {
  const data = freshChrome();
  const f = fakeNet({ 27633: surasura });
  assert.strictEqual((await D.hello(f)).app, 'surasura');
  assert.strictEqual(data.port, 27633);
  assert.strictEqual((await D.post(payload, 't', f)).status, 'added');
  assert.strictEqual(f.calls.at(-1), 'http://127.0.0.1:27633/v1/online-subtitle');
});

test('27631 answers with another program\'s body: not taken, and it never gets the token', async () => {
  const data = freshChrome();
  const other = () => answer(200, { app: 'something-else' });
  const f = fakeNet({ 27631: other, 27632: surasura });
  await D.hello(f);
  assert.strictEqual(data.port, 27632);
  const g = fakeNet({ 27631: other }); // only another program anywhere
  freshChrome();
  assert.strictEqual((await D.getJobs('t', g)).status, 'offline');
  assert.ok(g.calls.every((u) => u.endsWith('/v1/hello')), 'only hello was asked: ' + g.calls.join(', '));
});

test('all five refused: hello is null, and a call is offline without a port kept', async () => {
  const data = freshChrome();
  const f = fakeNet({});
  assert.strictEqual(await D.hello(f), null);
  assert.deepStrictEqual(f.calls.map(portOf), [27631, 27632, 27633, 27634, 27635]);
  assert.strictEqual((await D.post(payload, 't', f)).status, 'offline');
  assert.strictEqual(data.port, undefined);
});

test('a kept port that stops answering is forgotten, and the next hello searches again', async () => {
  const data = freshChrome();
  const up = { 27632: surasura };
  const f = fakeNet(up);
  await D.hello(f);
  assert.strictEqual(data.port, 27632);
  delete up[27632]; up[27634] = surasura; // Surasura restarted on another port
  assert.strictEqual((await D.post(payload, 't', f)).status, 'offline');
  assert.strictEqual(data.port, undefined);
  await D.hello(f);
  assert.strictEqual(data.port, 27634);
  assert.strictEqual((await D.post(payload, 't', f)).status, 'added');
  assert.strictEqual(f.calls.at(-1), 'http://127.0.0.1:27634/v1/online-subtitle');
});

test('a call with no port kept looks for Surasura first (getJobs from the popup before any hello)', async () => {
  const data = freshChrome();
  const f = fakeNet({ 27635: (url) => (url.endsWith('/v1/hello') ? answer(200, { app: 'surasura' }) : answer(200, { jobs: [] })) });
  assert.deepStrictEqual(await D.getJobs('t', f), { status: 'ok', jobs: [] });
  assert.strictEqual(data.port, 27635);
  assert.strictEqual(f.calls.at(-1), 'http://127.0.0.1:27635/v1/jobs');
});

test('a 401 or 503 on the kept port keeps it: Surasura is there', async () => {
  const data = freshChrome();
  const f = fakeNet({ 27633: (url) => (url.endsWith('/v1/hello') ? answer(200, { app: 'surasura' }) : answer(503, {})) });
  await D.hello(f);
  assert.strictEqual((await D.post(payload, 't', f)).status, 'busy');
  assert.strictEqual(data.port, 27633);
});

test('the offscreen document (no chrome.storage) keeps the port in memory', async () => {
  delete globalThis.chrome;
  const f = fakeNet({ 27634: surasura });
  await D.hello(f);
  assert.strictEqual(await D.keptPort(), 27634);
  await D.post(payload, 't', f);
  assert.strictEqual(f.calls.at(-1), 'http://127.0.0.1:27634/v1/online-subtitle');
});

test('the manifest may reach the five ports, each named (no wildcard port)', () => {
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
  const loop = m.host_permissions.filter((h) => h.includes('127.0.0.1'));
  assert.deepStrictEqual(loop, ['http://127.0.0.1:27631/*', 'http://127.0.0.1:27632/*', 'http://127.0.0.1:27633/*',
    'http://127.0.0.1:27634/*', 'http://127.0.0.1:27635/*']);
});

// Sonic's review of #19: hello asks the kept port first, gives each port about 1.5 s, and the two ways a port is lost
test('hello asks the kept port first, then the others in order', async () => {
  const data = freshChrome();
  data.port = 27634;
  const f = fakeNet({ 27631: surasura, 27634: surasura });
  await D.hello(f);
  assert.strictEqual(data.port, 27634);
  assert.deepStrictEqual(f.calls.map(portOf), [27634]);
  delete data.port;
  data.port = 27633; // kept, but Surasura moved back to 27631
  const g = fakeNet({ 27631: surasura });
  await D.hello(g);
  assert.strictEqual(data.port, 27631);
  assert.deepStrictEqual(g.calls.map(portOf), [27633, 27631]);
});

test('a port that never answers is given up after the wait, and the next one is asked', { timeout: 5000 }, async () => {
  const data = freshChrome();
  const signals = [];
  const hang = (url, opts) => { signals.push(opts && opts.signal); return new Promise(() => {}); };
  const f = fakeNet({ 27631: hang, 27632: surasura });
  assert.strictEqual((await D.hello(f, 30)).app, 'surasura');
  assert.strictEqual(data.port, 27632);
  assert.ok(signals[0] && signals[0].aborted, 'the hung request was not aborted');
});

test('each port gets about 1.5 s by default', () => {
  assert.ok(D.HELLO_MS >= 1000 && D.HELLO_MS <= 2000, String(D.HELLO_MS));
});

test('all five refused clears an old kept port, each port asked once', async () => {
  const data = freshChrome();
  data.port = 27632;
  const f = fakeNet({});
  assert.strictEqual(await D.hello(f), null);
  assert.strictEqual(data.port, undefined);
  assert.deepStrictEqual(f.calls.map(portOf).sort(), [27631, 27632, 27633, 27634, 27635]);
});

test('fetchRetry giving up forgets the kept port (a clip that never gets an answer)', async () => {
  const data = freshChrome();
  const up = { 27633: surasura };
  const f = fakeNet(up);
  await D.hello(f);
  assert.strictEqual(data.port, 27633);
  delete up[27633]; // Surasura went away mid-episode
  const slept = [];
  const r = await D.postClip('t', 1, 1, 'clip', 0, 1, f, async (ms) => { slept.push(ms); });
  assert.strictEqual(r, 'abort');
  assert.strictEqual(data.port, undefined);
  assert.ok(slept.length > 0, 'it gave up without trying again');
});

test('Surasura too slow to list its jobs: "busy" after the bound, never a wait for good (the mining box goes on)', async () => {
  freshChrome();
  let aborted = false;
  const f = fakeNet({
    27631: (url, opts) => (url.endsWith('/v1/hello') ? answer(200, { app: 'surasura', contract: 3 })
      : new Promise(() => { if (opts && opts.signal) opts.signal.addEventListener('abort', () => { aborted = true; }); })),
  });
  assert.deepStrictEqual(await D.getJobs('t', f, 50), { status: 'busy' });
  assert.ok(aborted, 'the request is aborted, not left open');
});

test('bounded: the answer when it comes, words when it does not', async () => {
  assert.strictEqual(await D.bounded(Promise.resolve(3), 50, 'x'), 3);
  await assert.rejects(D.bounded(new Promise(() => {}), 20, 'Ukai\'s background did not answer'), /background did not answer/);
});

test('the popup never waits on Ukai\'s background without a bound (a background that failed to load answers nothing)', () => {
  for (const f of ['popup/popup.js', 'popup/mining.js', 'popup/season.js', 'popup/pair.js', 'popup/probe.js']) {
    const s = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.ok(!/await\s+chrome\.runtime\.sendMessage/.test(s), f + ' awaits chrome.runtime.sendMessage with no bound');
  }
});

// Surasura's Settings manage Record by itself too (hello's optional auto_record; CONTRACT.md § hello)
test('hello keeps Surasura\'s say on Record by itself: true / false as sent, null when missing or not a yes/no', async () => {
  const local = {};
  freshChrome();
  globalThis.chrome.storage.local = {
    get: async (k) => (k in local ? { [k]: local[k] } : {}),
    set: async (v) => { Object.assign(local, v); },
  };
  for (const [sent, kept] of [[true, true], [false, false], [undefined, null], [null, null], ['yes', null]]) {
    const body = { app: 'surasura', contract: 3 };
    if (sent !== undefined) body.auto_record = sent;
    await D.hello(fakeNet({ 27631: () => answer(200, body) }));
    assert.strictEqual(local.surasuraAuto, kept, JSON.stringify(sent));
  }
  // Surasura not answering: the last say heard is kept (no jobs wait while it is down anyway)
  local.surasuraAuto = false;
  await D.hello(fakeNet({}));
  assert.strictEqual(local.surasuraAuto, false);
  delete globalThis.chrome;
});
