const test = require('node:test');
const assert = require('node:assert');
const D = require('../src/delivery.js');

// these tests talk to a Surasura already found on 27631 (U-2: a call goes only to a port hello has kept)
test.beforeEach(() => D.keepPort(27631));

test('postDone echoes the lines\' rev when the job had one, and sends none otherwise', async () => {
  const sent = [];
  const fetchFn = async (url, init) => { sent.push(JSON.parse(init.body)); return { status: 200 }; };
  assert.strictEqual(await D.postDone('t', 7, [{ n: 1, why: 'x' }], fetchFn, undefined, undefined, 3), true);
  await D.postDone('t', 7, [], fetchFn, undefined, undefined, undefined);
  assert.deepStrictEqual(sent, [{ failed: [{ n: 1, why: 'x' }], rev: 3 }, { failed: [] }]);
});

function fakeFetch(script) {
  const calls = [];
  const f = async (url, opts) => {
    calls.push([url, opts]);
    const r = script(url, opts);
    if (r instanceof Error) throw r;
    return { ok: r.status === 200, status: r.status, json: async () => r.body };
  };
  f.calls = calls;
  return f;
}
const mkDeps = (f, init = {}) => {
  const mem = Object.assign({ token: 't' }, init);
  return { mem, fetch: f, storage: { get: async (k) => mem[k], set: async (k, v) => { mem[k] = v; } } };
};
const payload = { schema: 1, site: 'netflix', video_id: '1', language: 'ja', title: 'x', cues: [[0, 1, 'a']] };

test('added / exists', async () => {
  const d = mkDeps(fakeFetch(() => ({ status: 200, body: { ok: true, added: true, item: 3 } })));
  assert.deepStrictEqual(await D.deliver(payload, d), { status: 'added', item: 3 });
  const d2 = mkDeps(fakeFetch(() => ({ status: 200, body: { ok: true, added: false, item: 3 } })));
  assert.strictEqual((await D.deliver(payload, d2)).status, 'exists');
});

test('sends token header to the loopback address only', async () => {
  const f = fakeFetch(() => ({ status: 200, body: { ok: true, added: true, item: 1 } }));
  await D.deliver(payload, mkDeps(f));
  assert.strictEqual(f.calls[0][0], 'http://127.0.0.1:27631/v1/online-subtitle');
  assert.strictEqual(f.calls[0][1].headers['X-Surasura-Token'], 't');
});

test('offline is queued once (dedupe) and flushed when hello answers', async () => {
  let up = false;
  const f = fakeFetch((url) => {
    if (!up) return new Error('refused');
    if (url.endsWith('/hello')) return { status: 200, body: { app: 'surasura', contract: 1 } };
    return { status: 200, body: { ok: true, added: true, item: 1 } };
  });
  const d = mkDeps(f);
  assert.strictEqual((await D.deliver(payload, d)).queued, true);
  await D.deliver(payload, d);
  assert.strictEqual(d.mem.queue.length, 1);
  assert.deepStrictEqual(await D.flush(d), { sent: 0, left: 1 });
  up = true;
  assert.deepStrictEqual(await D.flush(d), { sent: 1, left: 0 });
});

test('401 is queued, 400 is not, 503 is busy', async () => {
  const d1 = mkDeps(fakeFetch(() => ({ status: 401, body: {} })));
  const r1 = await D.deliver(payload, d1);
  assert.strictEqual(r1.status, 'badtoken'); assert.ok(r1.queued);
  const d2 = mkDeps(fakeFetch(() => ({ status: 400, body: { ok: false, why: 'nope' } })));
  const r2 = await D.deliver(payload, d2);
  assert.deepStrictEqual(r2, { status: 'rejected', why: 'nope' }); assert.ok(!d2.mem.queue);
  const d3 = mkDeps(fakeFetch(() => ({ status: 503, body: {} })));
  assert.strictEqual((await D.deliver(payload, d3)).status, 'busy');
});

// ---- the waiting list is capped in bytes ----
const big = (id, chars, cover) => {
  const p = { schema: 1, site: 'netflix', video_id: id, language: 'ja', title: 't', cues: [[0, 1, 'あ'.repeat(chars)]] };
  if (cover) p.cover = cover;
  return p;
};

test('byteSize counts UTF-8 bytes, not characters', () => {
  assert.strictEqual(D.byteSize('あ'), 5); // 3 bytes + 2 quotes
  assert.ok(D.byteSize(big('1', 1000)) > 3000);
});

test('fitQueue: under the cap everything stays, same episode is replaced', () => {
  const q = [big('1', 10), big('2', 10)];
  const r = D.fitQueue(q, big('2', 20), 100000);
  assert.deepStrictEqual(r.queue.map((p) => p.video_id), ['1', '2']);
  assert.strictEqual(r.queue[1].cues[0][2].length, 20);
  assert.strictEqual(r.refused, false);
});

test('fitQueue: at the edge the artwork goes first, and nothing waiting is dropped', () => {
  const cover = 'A'.repeat(2000);
  const a = big('1', 100, cover), b = big('2', 100, cover);
  const withCovers = D.byteSize([a, b]);
  const without = D.byteSize([big('1', 100), big('2', 100)]);
  // exactly fits: kept untouched
  let r = D.fitQueue([a], b, withCovers);
  assert.strictEqual(r.refused, false); assert.strictEqual(r.coversDropped, 0);
  // one byte short: covers are dropped, both subtitles stay
  r = D.fitQueue([a], b, withCovers - 1);
  assert.strictEqual(r.refused, false);
  assert.strictEqual(r.queue.length, 2);
  assert.ok(r.coversDropped >= 1);
  assert.ok(D.byteSize(r.queue) <= withCovers - 1);
  // the waiting one loses its cover before the incoming one does
  assert.ok(!r.queue[0].cover);
  // even without any artwork it does not fit: the NEW one is refused, the old stay
  r = D.fitQueue([a], b, without - 1);
  assert.strictEqual(r.refused, true);
  assert.deepStrictEqual(r.queue.map((p) => p.video_id), ['1']);
});

test('deliver: a full list says so (queueFull) and keeps what waits; a rejected storage.set is the same', async () => {
  const d = mkDeps(fakeFetch(() => new Error('refused')));
  d.mem.queue = [big('1', 100)];
  const r = await D.deliver(big('2', 100), d, D.byteSize([big('1', 100)]) + 10);
  assert.strictEqual(r.status, 'offline'); assert.strictEqual(r.queued, false); assert.strictEqual(r.queueFull, true);
  assert.deepStrictEqual(d.mem.queue.map((p) => p.video_id), ['1']);
  const d2 = mkDeps(fakeFetch(() => new Error('refused')));
  d2.storage.set = async () => { throw new Error('QUOTA_BYTES quota exceeded'); };
  const r2 = await D.deliver(big('3', 5), d2);
  assert.strictEqual(r2.queueFull, true);
});

test('buildPayload: film has no show, season/episode optional, query stripped', () => {
  const st = { site: 'disneyplus', videoId: 'v', url: 'https://x/play/v?a=1#b', docTitle: 'Doc' };
  const p = D.buildPayload(st, { language: null }, [], { title: '', show: '', season: '', episode: '' });
  assert.strictEqual(p.show, undefined);
  assert.strictEqual(p.title, 'Doc');
  assert.strictEqual(p.language, 'und');
  assert.strictEqual(p.url, 'https://x/play/v');
  const q = D.buildPayload(st, { language: 'ja' }, [], { title: 'T', show: 'S', season: '', episode: '4' });
  assert.deepStrictEqual(q.show, { title: 'S', episode: 4 });
});

test('v2 posts: a busy (503) Surasura is tried again before giving up; a missing job is not retried', async () => {
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };
  let n = 0;
  const busyTwice = async () => ({ status: ++n <= 2 ? 503 : 200 });
  assert.strictEqual(await D.postDone('t', 7, [], busyTwice, sleep), true);
  assert.strictEqual(sleeps.reduce((a, b) => a + b, 0), 7000); // 2 s + 5 s, waited in half-second steps
  assert.ok(D.WAITS.reduce((a, b) => a + b, 0) >= 150000, 'patient for at least 2 1/2 minutes');
  n = 0; sleeps.length = 0;
  assert.strictEqual(await D.postClip('t', 7, 0, new Blob(['x']), 1, 2, busyTwice, sleep), 'ok');
  let calls = 0;
  const always503 = async () => { calls++; return { status: 503 }; };
  assert.strictEqual(await D.postDone('t', 7, [], always503, sleep), false);
  assert.strictEqual(calls, D.WAITS.length + 1);
  calls = 0;
  assert.strictEqual(await D.postClip('t', 7, 0, new Blob(['x']), 1, 2, async () => { calls++; return { status: 404 }; }, sleep), 'gone');
  assert.strictEqual(calls, 1);
  assert.strictEqual(await D.postClip('t', 7, 0, new Blob(['x']), 1, 2, async () => { throw new Error('down'); }, sleep), 'abort');
});

test('a Stop is noticed during the busy waits (within half a second), not after minutes', async () => {
  let stop = false, slept = 0, calls = 0;
  const sleep = async (ms) => { slept += ms; if (slept >= 1000) stop = true; };
  const r = await D.postClip('t', 7, 0, new Blob(['x']), 1, 2, async () => { calls++; return { status: 503 }; }, sleep, () => stop);
  assert.strictEqual(r, 'abort');
  assert.strictEqual(calls, 1);
  assert.ok(slept <= 1500, 'slept ' + slept);
  stop = false; slept = 0;
  assert.strictEqual(await D.postDone('t', 7, [], async () => ({ status: 503 }), async () => { stop = true; }, () => stop), false);
});

test('pairAsk: asked / offline / unsupported / busy', async () => {
  const ok = fakeFetch(() => ({ status: 200, body: { pair: 'abc', wait_s: 600 } })); // contract 7: no code
  assert.deepStrictEqual(await D.pairAsk('0.2.0', ok), { status: 'asked', pair: 'abc' });
  assert.strictEqual(ok.calls[0][0], 'http://127.0.0.1:27631/v1/pair');
  assert.deepStrictEqual(JSON.parse(ok.calls[0][1].body), { version: '0.2.0' });
  assert.strictEqual((await D.pairAsk('1', fakeFetch(() => new Error('x')))).status, 'offline');
  await D.keepPort(27631); // the refused connection forgot the port; Surasura is back there
  assert.strictEqual((await D.pairAsk('1', fakeFetch(() => ({ status: 404, body: {} })))).status, 'unsupported');
  assert.strictEqual((await D.pairAsk('1', fakeFetch(() => ({ status: 409, body: { why: 'w' } })))).status, 'busy');
});

test('pairAsk: an older Surasura\'s code is not read; a 403 from a Surasura that pins Ukai\'s ids says why', async () => {
  const older = fakeFetch(() => ({ status: 200, body: { pair: 'abc', code: '0042', wait_s: 600 } }));
  assert.deepStrictEqual(await D.pairAsk('1', older), { status: 'asked', pair: 'abc' });
  const why = 'This extension isn\'t Ukai: only Ukai can pair with Surasura.';
  const refused = fakeFetch(() => ({ status: 403, body: { ok: false, kind: 'refused', why } }));
  assert.deepStrictEqual(await D.pairAsk('1', refused), { status: 'rejected', why });
});

test('pairClaim: waiting / allowed (token) / denied / gone', async () => {
  const f = (status, body) => fakeFetch(() => ({ status, body }));
  assert.deepStrictEqual(await D.pairClaim('abc', f(200, { state: 'waiting' })), { status: 'waiting' });
  assert.deepStrictEqual(await D.pairClaim('abc', f(200, { state: 'allowed', token: 'T' })), { status: 'allowed', token: 'T' });
  assert.strictEqual((await D.pairClaim('abc', f(200, { state: 'allowed' }))).status, 'rejected'); // no token: never "paired"
  assert.deepStrictEqual(await D.pairClaim('abc', f(200, { state: 'denied' })), { status: 'denied' });
  assert.strictEqual((await D.pairClaim('abc', f(404, {}))).status, 'gone');
  const g = f(200, { state: 'waiting' });
  await D.pairClaim('a/b', g);
  assert.strictEqual(g.calls[0][0], 'http://127.0.0.1:27631/v1/pair/a%2Fb');
});

test('pairClaim: a busy Surasura (5xx) is busy, so the wait goes on; not rejected', async () => {
  assert.deepStrictEqual(await D.pairClaim('abc', fakeFetch(() => ({ status: 503, body: {} }))), { status: 'busy' });
  assert.deepStrictEqual(await D.pairClaim('abc', fakeFetch(() => ({ status: 500, body: null }))), { status: 'busy' });
});

test('pairAsk: 503 closed (Surasura\'s window is not open) is its own answer; 409 and other 5xx stay busy', async () => {
  const f = (status, body) => fakeFetch(() => ({ status, body }));
  assert.deepStrictEqual(await D.pairAsk('1', f(503, { kind: 'closed' })), { status: 'closed' });
  assert.strictEqual((await D.pairAsk('1', f(503, {}))).status, 'busy');
  assert.strictEqual((await D.pairAsk('1', f(503, { kind: 'busy', why: 'w' }))).status, 'busy');
  assert.strictEqual((await D.pairAsk('1', f(500, {}))).status, 'busy');
  assert.strictEqual((await D.pairAsk('1', f(409, { why: 'w' }))).status, 'busy');
});
