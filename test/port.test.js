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
