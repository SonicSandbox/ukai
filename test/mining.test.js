// The popup's mining box (popup/mining.js): Record now's one press in his tab, Record by itself's one click in its
// window, the last run's result as one short line, the words.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { makeDom, loadHint, words, hintOf, all } = require('./fakedom.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const lines = (n, t0) => Array.from({ length: n }, (_, i) => ({ n: i, start: t0 + i * 5, end: t0 + i * 5 + 2 }));
const E3 = { job: 14, rev: 0, site: 'netflix', video_id: '81947283', url: 'https://www.netflix.com/watch/81947283', title: 'The Confidence Man JP S01E03', pad_before: 1, pad_after: 1, lines: lines(410, 50) };
const E2 = { job: 15, rev: 0, site: 'netflix', video_id: '81947282', url: 'https://www.netflix.com/watch/81947282', title: 'The Confidence Man JP S01E02', pad_before: 1, pad_after: 1, lines: lines(111, 40) };

// initMining in a fake popup: `tab` the popup's tab, `session` / `off` (the recorder's status) / `jobs` as given
// `tabs`: what a query for the sites' tabs finds (his other tabs)
async function openBox({ tab, st = null, session = {}, off = { state: 'idle' }, jobs = [E3, E2], onStart = null, tabs = [] }) {
  const { document, els } = makeDom();
  const sent = [];
  const sess = Object.assign({}, session);
  const get = (o) => async (k) => Object.fromEntries([].concat(k).filter((x) => x in o).map((x) => [x, o[x]]));
  const ctx = {
    document, console, Promise, Object, JSON, Date, URL, setTimeout: () => {}, clearTimeout: () => {},
    fetch: async (url) => ({ ok: true, status: 200, json: async () => (url.endsWith('/v1/hello') ? { app: 'surasura' } : { jobs }) }),
    chrome: {
      runtime: {
        id: 'x', getManifest: () => ({ host_permissions: ['*://*.netflix.com/*', '*://*.disneyplus.com/*'] }),
        sendMessage: async (m) => {
          sent.push(m);
          if ((m.type === 'startBatch' || m.type === 'startHere') && onStart) return onStart(m);
          if (m.type === 'startBatch' || m.type === 'startHere') off = { state: 'running', progress: { jobIndex: 1, jobs: m.jobs.length, line: 0, lines: m.jobs[0].lines.length, opening: true, title: m.jobs[0].title } };
          return m.to === 'offscreen' && m.type === 'status' ? off : { ok: true };
        },
      },
      storage: { local: { get: get({ token: 'T' }) }, session: { get: get(sess), set: async (v) => { Object.assign(sess, v); } } },
      tabs: { query: async (q) => { assert.ok(q.url, 'a query for the sites\' tabs only'); return tabs; } },
      tabCapture: { getMediaStreamId: async () => 'sid' },
    },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  loadHint(ctx);
  for (const f of ['src/delivery.js', 'src/hosts.js', 'src/auto.js']) vm.runInContext(read(f), ctx, { filename: f });
  ctx.toBackground = (m) => ctx.chrome.runtime.sendMessage(m);
  ctx.bgWhy = (e) => String(e);
  vm.runInContext(read('popup/mining.js') + '\nself.box = initMining(self.tab, self.st);', Object.assign(ctx, { tab, st }), { filename: 'mining.js' });
  const api = await ctx.box;
  await settle();
  return { box: els.mining, sent, sess, api };
}
const his = { id: 7, windowId: 1, url: 'https://www.netflix.com/browse' };
const own = { id: 50, windowId: 2, url: E3.url };
const buttons = (box) => all(box).filter((e) => e.tagName === 'button');

const WAITING = (job, tabId = 50, windowId = 2) => ({ tabId, windowId, job, opened: Date.now(), started: false });

test('the click in Record by itself\'s window starts the recording at once: no "Record N clips" press, its job first', async () => {
  const b = await openBox({ tab: own, st: { site: 'netflix', videoId: '81947283' }, session: { own: { 50: 2 }, auto: WAITING(15) } });
  const start = b.sent.find((m) => m.type === 'startBatch');
  assert.ok(start, 'started by the click itself');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(start.jobs.map((j) => j.job))), [15, 14]);
  assert.strictEqual(start.tabId, 50);
  assert.ok(!buttons(b.box).some((x) => /^Record/.test(x.textContent)), 'no second press asked for');
});

test('a waiting window of another tab is not this one: no start', async () => {
  const b = await openBox({ tab: own, st: { site: 'netflix', videoId: '81947283' }, session: { own: { 50: 2, 51: 3 }, auto: WAITING(15, 51, 3) } });
  assert.ok(!b.sent.some((m) => m.type === 'startBatch'));
  assert.ok(buttons(b.box).some((x) => x.textContent === 'Record 410 clips'));
});

test('his tab: one short line, the button, and the how behind a ?', async () => {
  const b = await openBox({ tab: his });
  const first = b.box.children[0];
  assert.strictEqual(words(first), '🎬 2 episodes · 521 lines');
  // the new truth behind the ?: one press, this tab, muted; leave it open, don't click in it; other tabs fine
  assert.strictEqual(hintOf(first), 'One press: this tab records the picked lines, muted, then comes back here. Leave it open and ' +
    'don\'t click in it. Other tabs and windows are fine. Don\'t play Netflix elsewhere meanwhile.');
  assert.deepStrictEqual(buttons(b.box).map((x) => x.textContent), ['Record now']);
});

test('Record now: one press starts the run in this tab at once, every waiting episode, no window and no second click', async () => {
  const b = await openBox({ tab: his });
  await buttons(b.box)[0].onclick();
  await settle();
  assert.ok(!b.sent.some((m) => m.type === 'openOwn' || m.type === 'startBatch'), 'Ukai\'s own window path');
  const go = b.sent.find((m) => m.type === 'startHere');
  assert.deepStrictEqual(JSON.parse(JSON.stringify([go.kind, go.tabId, go.streamId, go.token, go.jobs.map((j) => j.job)])), ['record', 7, 'sid', 'T', [14, 15]]);
  assert.match(words(b.box.children[0]), /^🎬 1\/2 · line 0\/410|^🎬 Opening /); // the running line, with its Stop
  assert.deepStrictEqual(buttons(b.box).map((x) => x.textContent), ['Stop']);
});

test('Record now while a video plays in another of his tabs: not started, and it says to close that one first', async () => {
  const b = await openBox({ tab: his, tabs: [{ id: 9, url: 'https://www.netflix.com/watch/80000001' }, his] });
  await buttons(b.box)[0].onclick();
  await settle();
  assert.ok(!b.sent.some((m) => m.type === 'startHere'));
  assert.strictEqual(words(b.box.children[0]), '⚠ Close the video in your other tab first');
  await b.api.refresh(); // the popup's next look (every 2 s) keeps it, and the button to try again
  await settle();
  assert.strictEqual(words(b.box.children[0]), '⚠ Close the video in your other tab first');
  assert.deepStrictEqual(buttons(b.box).map((x) => x.textContent), ['Record now']);
  // a player in this very tab is fine: the run uses it
  const b2 = await openBox({ tab: Object.assign({}, his, { url: 'https://www.netflix.com/watch/80000001' }), tabs: [Object.assign({}, his, { url: 'https://www.netflix.com/watch/80000001' })] });
  await buttons(b2.box)[0].onclick();
  await settle();
  assert.ok(b2.sent.some((m) => m.type === 'startHere'));
});

test('opened on a tab that is not Netflix or Disney+: no Record now there, one line says where to press', async () => {
  const b = await openBox({ tab: { id: 7, windowId: 1, url: 'https://mail.example.org/' } });
  assert.deepStrictEqual(buttons(b.box), []);
  assert.strictEqual(words(b.box.children[1]), '▶ Record from a Netflix or Disney+ tab');
  const b2 = await openBox({ tab: { id: 7, windowId: 1 } }); // a page whose address Ukai can't read (no host permission)
  assert.deepStrictEqual(buttons(b2.box), []);
});

const FINISHED = (at) => ({ state: 'finished', at, result: { status: 'done', results: [
  { job: 13, status: 'done', recorded: 1, failed: [{ n: 1, why: 'play did not start [t=10.7, readyState=4, page visible]' }] }] } });

test('the last run: one short line in the mining box, its reason behind the ?, and an × that puts it away', async () => {
  const b = await openBox({ tab: his, off: FINISHED(Date.now() - 30000) });
  const row = b.box.children[0];
  assert.strictEqual(row.className, 'result bad');
  const span = row.children[0];
  assert.strictEqual(words(span), '✓ 1 clip · 1 failed');
  // anything short of a clean run ends with where to get the run log (UKAI-AUTO-4)
  assert.strictEqual(hintOf(span), '1 × play did not start [t=10.7, readyState=4, page visible]\nWhat happened, step by step: ⚙ → Copy run log.');
  const x = row.children[1];
  assert.strictEqual(x.textContent, '×');
  assert.strictEqual(x.attrs['aria-label'], 'Close');
  await x.onclick();
  await settle();
  assert.strictEqual(typeof b.sess.resultSeen, 'number');
  assert.ok(!all(b.box).some((e) => e.className && e.className.startsWith('result')), 'gone after the ×');
});

test('the last run goes by itself after 5 minutes, and with nothing waiting the box is not there at all', async () => {
  const b = await openBox({ tab: his, off: FINISHED(Date.now() - 6 * 60 * 1000), jobs: [] });
  assert.strictEqual(b.box.hidden, true);
  const b2 = await openBox({ tab: his, off: FINISHED(Date.now() - 1000), jobs: [] });
  assert.strictEqual(b2.box.hidden, false); // fresh: the result alone
  const b3 = await openBox({ tab: his, off: FINISHED(Date.now() - 1000), jobs: [], session: { resultSeen: 0 } });
  assert.strictEqual(b3.box.hidden, false);
});

test('a run that left lines waiting says how many, and why, behind its ?', async () => {
  const off = { state: 'finished', at: Date.now(), result: { status: 'done', results: [
    { job: 14, status: 'stuck', recorded: 2, failed: [{ n: 0, why: 'play did not start' }], left: 408, why: 'the player would not play' },
    { job: 15, status: 'done', recorded: 3, failed: [{ n: 4, why: 'seek failed' }] }] } };
  const b = await openBox({ tab: his, off, jobs: [] });
  const span = b.box.children[0].children[0];
  // the stuck episode's failed line is among its 408 waiting ones, never counted twice; not a ✓ while lines wait
  assert.strictEqual(words(span), '⚠ 5 clips · 1 failed · 408 wait');
  assert.match(hintOf(span), /^1 × seek failed\n408 lines still wait: the player would not play\. Record now tries again; clips already sent become cards once the episode is finished\.\nWhat happened, step by step: ⚙ → Copy run log\.$/);
  assert.ok(!/play did not start/.test(hintOf(span)), 'a stuck job\'s lines are not reported failed');
});

test('while it records: one line with the counts, Stop, and the window warning behind the ?', async () => {
  const off = { state: 'running', progress: { jobIndex: 1, jobs: 2, line: 5, lines: 410, recorded: 4, failed: 1, title: E3.title } };
  const b = await openBox({ tab: his, off });
  const first = b.box.children[0];
  assert.strictEqual(words(first), '🎬 1/2 · line 5/410 · ✓4 ✗1');
  assert.match(hintOf(first), /Ukai's small window works by itself: don't close it, and don't start a video on Netflix/);
  assert.deepStrictEqual(buttons(b.box).map((x) => x.textContent), ['Stop']);
  // Record now's run in his tab: that tab's words
  const b2 = await openBox({ tab: his, off: Object.assign({ here: true }, off) });
  assert.match(hintOf(b2.box.children[0]), /^This tab records by itself, muted: leave it open and don't click in it\. Other tabs and windows are fine/);
});

test('stopped after some clips: cards from them now, the rest back with the next mine; why it stopped behind the ?', async () => {
  const off = { state: 'finished', at: Date.now(), result: { status: 'stopped', why: 'stopped (you left the tab)', results: [
    { job: 14, status: 'stopped', recorded: 3, failed: [{ n: 2, why: 'seek failed' }], closed: 406 }] } };
  const b = await openBox({ tab: his, off, jobs: [] });
  const span = b.box.children[0].children[0];
  assert.strictEqual(words(span), '■ Stopped · 3 clips · 1 failed');
  assert.match(hintOf(span), /^Stopped \(you left the tab\)\. Surasura makes cards from the clips now; the lines not recorded come back when you mine again\.\n1 × seek failed\nWhat happened, step by step: ⚙ → Copy run log\.$/);
  // stopped before any clip of the episode: nothing was closed, its lines still wait for Record now
  const b2 = await openBox({ tab: his, off: { state: 'finished', at: Date.now(), result: { status: 'stopped', results: [{ job: 14, status: 'stopped', recorded: 0, failed: [] }] } }, jobs: [] });
  assert.match(hintOf(b2.box.children[0].children[0]), /^Lines not done still wait: press Record now to go on\.\nWhat happened, step by step: ⚙ → Copy run log\.$/);
});

test('the tab\'s recording ended by itself: the ? says so (not "the tab was closed"); a clean run has no run-log line', async () => {
  const off = { state: 'finished', at: Date.now(), result: { status: 'stopped', why: 'stopped (the tab\'s recording ended by itself)', results: [
    { job: 15, status: 'stopped', recorded: 1, failed: [], closed: 4 }] } };
  const b = await openBox({ tab: his, off, jobs: [] });
  assert.match(hintOf(b.box.children[0].children[0]), /^Stopped \(the tab's recording ended by itself\)\. Surasura makes cards/);
  const ended = { state: 'finished', at: Date.now(), result: { status: 'ended', why: 'stopped (the tab\'s recording ended by itself)', results: [
    { job: 15, status: 'ended', recorded: 0, failed: [] }] } };
  const b2 = await openBox({ tab: his, off: ended, jobs: [] });
  const h2 = hintOf(b2.box.children[0].children[0]);
  assert.match(h2, /^Stopped \(the tab's recording ended by itself\)\. Lines not done/);
  assert.ok(!/was closed/.test(h2), h2);
  const clean = { state: 'finished', at: Date.now(), result: { status: 'done', results: [{ job: 15, status: 'done', recorded: 2, failed: [] }] } };
  const b3 = await openBox({ tab: his, off: clean, jobs: [] });
  assert.ok(!/Copy run log/.test(hintOf(b3.box.children[0].children[0]) || ''));
});

test('every ? is reachable by Tab and named by its line', async () => {
  const b = await openBox({ tab: his, off: FINISHED(Date.now()) });
  const qs = all(b.box).filter((e) => e.className === 'q');
  assert.ok(qs.length >= 2);
  for (const q of qs) {
    assert.strictEqual(q.tabIndex, 0);
    assert.strictEqual(q.attrs.role, 'button');
    assert.strictEqual(q.attrs['aria-label'], 'About: ' + q.dataset.hint);
  }
});

test('the click\'s start in flight: "Recording…" stays (never "Record N clips" meanwhile); a failed start says why, and stays', async () => {
  let answer;
  const b = await openBox({
    tab: own, st: { site: 'netflix', videoId: '81947283' }, session: { own: { 50: 2 }, auto: WAITING(14) },
    onStart: () => new Promise((r) => { answer = r; }), // the recorder is slow to answer
  });
  await b.api.refresh(); // the popup's next look, while the start waits
  await settle();
  assert.strictEqual(words(b.box.children[0]), '🎬 Recording 2 episodes…');
  assert.ok(!buttons(b.box).length);
  answer({ ok: false, why: 'Ukai records only in the tab you pressed Record now in, or in its own window.' });
  await settle();
  const first = b.box.children[0];
  assert.strictEqual(words(first), '✗ Couldn\'t start');
  assert.match(hintOf(first), /only in the tab you pressed Record now in/);
  await b.api.refresh(); // still said at the next look
  await settle();
  assert.strictEqual(words(b.box.children[0]), '✗ Couldn\'t start');
  assert.ok(buttons(b.box).some((x) => x.textContent === 'Record 410 clips'), 'the press is there to try again');
});
