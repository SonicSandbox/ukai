// Record by itself (src/auto.js): Ukai opens its own window when episodes wait, never over his watching, and backs off
// after a window he closed or left alone.
const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/auto.js');

const MIN = 60 * 1000;
const job = (n, lines = 3) => ({
  job: n, site: 'netflix', video_id: '8100000' + n, url: 'https://www.netflix.com/watch/8100000' + n, title: 'Show E0' + n,
  lines: Array.from({ length: lines }, (_, i) => ({ n: i, start: 10 * i, end: 10 * i + 2 })),
});

// a fake browser + Surasura: `opts.players` his player tabs (a function of the look number, or a list), `opts.jobs`
function world(opts = {}) {
  const w = {
    clock: 1000000, looks: 0, did: [], held: 0,
    store: Object.assign({ autoRecord: true }, opts.store || {}),
    windows: new Set(),
  };
  const players = () => {
    w.looks++;
    const p = typeof opts.players === 'function' ? opts.players(w) : opts.players;
    return p || [];
  };
  w.env = {
    now: () => w.clock,
    get: async (k) => w.store[k],
    set: async (k, v) => { w.store[k] = v; },
    remove: async (k) => { delete w.store[k]; },
    token: async () => ('token' in opts ? opts.token : 'T'),
    jobs: async (token) => { w.did.push(['jobs', token]); assert.strictEqual(w.held, 0, 'Surasura asked under the lock'); return opts.jobsAnswer || { status: 'ok', jobs: opts.jobs || [job(2), job(3)] }; },
    players: async () => players(),
    busy: async () => (typeof opts.busy === 'function' ? opts.busy(w) : !!opts.busy),
    running: async () => (typeof opts.running === 'function' ? opts.running(w) : opts.running !== false),
    open: async (url) => {
      w.did.push(['open', url]);
      if (opts.refuse) return { error: 'not an allowed site address' };
      w.windows.add(90);
      return { tabId: 50, windowId: 90 };
    },
    notice: async (tabId, jobs) => { w.did.push(['notice', tabId, jobs.map((x) => x.job)]); },
    close: async (tabId, id) => { w.did.push(['close', tabId, id]); w.windows.delete(id); },
    stop: async () => { w.did.push(['stop']); },
    exists: async (id) => w.windows.has(id),
    result: async () => opts.result || null,
    locked: async (fn) => { w.held++; try { return await fn(); } finally { w.held--; } },
  };
  return w;
}
const kinds = (w) => w.did.map((d) => d[0]);

test('the option off (the default): nothing is asked of Surasura and no window opens', async () => {
  const w = world({ store: { autoRecord: undefined } });
  assert.strictEqual(await A.tick(w.env), 'off');
  assert.deepStrictEqual(w.did, []);
});

test('on, paired, two episodes wait, no player open: one window on the first, the words name both', async () => {
  const w = world();
  assert.strictEqual(await A.tick(w.env), 'opened');
  assert.deepStrictEqual(w.did, [['jobs', 'T'], ['open', 'https://www.netflix.com/watch/81000002'], ['notice', 50, [2, 3]]]);
  assert.deepStrictEqual(w.store.auto, { tabId: 50, windowId: 90, job: 2, opened: w.clock, started: false });
  // the next look finds it waiting: no second window
  assert.strictEqual(await A.tick(w.env), 'waiting');
  assert.strictEqual(kinds(w).filter((k) => k === 'open').length, 1);
});

test('a player open in one of his tabs: no window (one video per account: his watching comes first)', async () => {
  const w = world({ players: [{ id: 7, url: 'https://www.netflix.com/watch/80000001' }] });
  assert.strictEqual(await A.tick(w.env), 'player');
  assert.ok(!kinds(w).includes('open'));
});

test('he presses play while Surasura is asked: still no window', async () => {
  // the first look (before the jobs) finds none, the second (after) finds his player
  const w = world({ players: (x) => (x.looks >= 2 ? [{ id: 7 }] : []) });
  assert.strictEqual(await A.tick(w.env), 'player');
  assert.ok(!kinds(w).includes('open'));
});

test('a batch or a season walk already runs, or one of Ukai\'s windows is open: nothing', async () => {
  const w = world({ busy: true });
  assert.strictEqual(await A.tick(w.env), 'busy');
  assert.ok(!kinds(w).includes('open'));
});

test('not paired: Surasura is not asked at all', async () => {
  const w = world({ token: null });
  assert.strictEqual(await A.tick(w.env), 'off');
  assert.deepStrictEqual(w.did, []);
});

test('Surasura closed, or nothing waits: nothing', async () => {
  for (const jobsAnswer of [{ status: 'offline' }, { status: 'badtoken' }, { status: 'ok', jobs: [] }]) {
    const w = world({ jobsAnswer });
    assert.strictEqual(await A.tick(w.env), 'none');
    assert.ok(!kinds(w).includes('open'));
  }
});

test('an address that is not one of Ukai\'s sites: refused, nothing kept, and not asked again each minute', async () => {
  const w = world({ refuse: true });
  assert.strictEqual(await A.tick(w.env), 'refused');
  assert.strictEqual(w.store.auto, undefined);
  assert.ok(!kinds(w).includes('notice'));
  assert.strictEqual(await A.tick(w.env), 'later');
});

test('he presses Record now while Surasura is asked: no second window of Ukai\'s (two players on one account)', async () => {
  const w = world({ busy: (x) => x.did.some((d) => d[0] === 'jobs') });
  assert.strictEqual(await A.tick(w.env), 'busy');
  assert.ok(!kinds(w).includes('open'));
});

test('Record now or the season walk takes over a waiting window: it gives way, without a miss; a started run does not', async () => {
  const w = world();
  await A.tick(w.env);
  assert.deepStrictEqual(await A.giveWay(w.env), { tabId: 50, windowId: 90 });
  assert.strictEqual(w.store.auto, undefined);
  assert.strictEqual(w.store.autoBackoff, undefined);
  assert.strictEqual(await A.giveWay(w.env), null);
  await A.tick(w.env);
  w.store.auto.started = true;
  assert.strictEqual(await A.giveWay(w.env), null);
  assert.ok(w.store.auto);
});

test('the press marks the run started, only in the window Ukai opened, and never brings back a window already gone', async () => {
  const w = world();
  assert.strictEqual(await A.pressed(w.env, 50), false); // nothing open
  assert.strictEqual(w.store.auto, undefined);
  await A.tick(w.env);
  assert.strictEqual(await A.pressed(w.env, 51), false); // Record now's window, not this one
  assert.strictEqual(w.store.auto.started, false);
  assert.strictEqual(await A.pressed(w.env, 50), true);
  assert.strictEqual(w.store.auto.started, true);
});

test('backed off: nothing until the time has come, then it opens', async () => {
  const w = world({ store: { autoBackoff: { misses: 1, nextAt: 1000000 + 5 * MIN } } });
  assert.strictEqual(await A.tick(w.env), 'later');
  assert.deepStrictEqual(w.did, []);
  w.clock += 5 * MIN + 1;
  assert.strictEqual(await A.tick(w.env), 'opened');
});

test('the window waits for the press and his player appears: Ukai closes its window (never his tab)', async () => {
  let watching = false;
  const w = world({ players: () => (watching ? [{ id: 7 }] : []) });
  await A.tick(w.env);
  watching = true;
  assert.strictEqual(await A.tick(w.env), 'closed-for-player');
  assert.deepStrictEqual(w.did.slice(-1), [['close', 50, 90]]);
  assert.ok(!kinds(w).includes('stop'));
  // not a miss: he did not turn it down (and no window comes while he watches anyway)
  assert.strictEqual(w.store.auto, undefined);
  assert.strictEqual(w.store.autoBackoff, undefined);
});

test('the run is recording and his player appears: the run stops (its lines stay waiting), the window is not torn away', async () => {
  let watching = false;
  const w = world({ players: () => (watching ? [{ id: 7 }] : []) });
  await A.tick(w.env);
  w.store.auto.started = true;
  assert.strictEqual(await A.tick(w.env), 'running');
  watching = true;
  assert.strictEqual(await A.tick(w.env), 'stopped-for-player');
  assert.deepStrictEqual(w.did.slice(-1), [['stop']]);
  assert.ok(!kinds(w).includes('close'));
  // the run then ends and its window closes: not a miss either
  const next = await A.windowGone(w.env, 90, { status: 'stopped' });
  assert.strictEqual(next.misses || 0, 0);
  assert.strictEqual(w.store.autoBackoff, undefined);
});

test('nobody presses for 10 minutes: the window is closed', async () => {
  const w = world();
  await A.tick(w.env);
  w.clock += A.IGNORED_AFTER;
  assert.strictEqual(await A.tick(w.env), 'waiting');
  w.clock += 1;
  assert.strictEqual(await A.tick(w.env), 'closed-ignored');
  assert.deepStrictEqual(w.did.slice(-1), [['close', 50, 90]]);
  assert.strictEqual(w.store.auto, undefined);
  assert.strictEqual(w.store.autoBackoff.misses, 1); // ignored: a miss
});

test('the run finished and closed its window while nobody heard it: the next look reads the run\'s result (no miss)', async () => {
  const w = world({ result: { status: 'done' } });
  await A.tick(w.env);
  w.store.auto.started = true;
  w.windows.clear();
  assert.strictEqual(await A.tick(w.env), 'gone');
  assert.strictEqual(w.store.autoBackoff.misses, 0);
});

test('a run marked started whose recorder no longer runs (its window\'s close was lost): cleared, never "running" for good', async () => {
  // e.g. the run ended but its closeWindow never came, or Ukai was reloaded under it: `auto` must not stay "started"
  let recording = true;
  const w = world({ running: () => recording, result: { status: 'stopped' } });
  await A.tick(w.env);
  w.store.auto.started = true;
  assert.strictEqual(await A.tick(w.env), 'running');
  recording = false;
  assert.strictEqual(await A.tick(w.env), 'ended');
  assert.deepStrictEqual(w.did.slice(-1), [['close', 50, 90]]);
  assert.strictEqual(w.store.auto, undefined);
  assert.strictEqual(w.store.autoBackoff.misses, 1); // cut short: a miss, as any run not done
  // the next look starts afresh (later, after the back-off), never stuck on the old window
  w.clock = w.store.autoBackoff.nextAt;
  assert.strictEqual(await A.tick(w.env), 'opened');
});

test('a window closed while nobody heard it: forgotten, and counted as a miss', async () => {
  const w = world();
  await A.tick(w.env);
  w.windows.clear();
  assert.strictEqual(await A.tick(w.env), 'gone');
  assert.strictEqual(w.store.auto, undefined);
  assert.strictEqual(w.store.autoBackoff.misses, 1);
});

test('closed or ignored again and again: 30 min, 2 h, then 8 h between windows, never shorter', async () => {
  const w = world();
  const gaps = [];
  for (let i = 0; i < 4; i++) {
    w.store.auto = { tabId: 50, windowId: 90, job: 2, opened: w.clock, started: false };
    const next = await A.windowGone(w.env, 90, null);
    gaps.push((next.nextAt - w.clock) / MIN);
  }
  assert.deepStrictEqual(gaps, [30, 120, 480, 480]);
});

test('a run that recorded every episode resets the back-off; a run cut short (Stop, closed, Surasura gone) counts as a miss', async () => {
  const w = world({ store: { autoBackoff: { misses: 2, nextAt: 0 } } });
  w.store.auto = { tabId: 50, windowId: 90, job: 2, opened: w.clock, started: true };
  assert.deepStrictEqual(await A.windowGone(w.env, 90, { status: 'done' }), { misses: 0, nextAt: w.clock + A.AFTER_RUN });
  for (const status of ['stopped', 'ended', 'aborted', 'needs-click']) {
    w.store.autoBackoff = { misses: 0, nextAt: 0 };
    w.store.auto = { tabId: 50, windowId: 90, job: 2, opened: w.clock, started: true };
    assert.strictEqual((await A.windowGone(w.env, 90, { status })).misses, 1, status);
  }
  // 'done' from an earlier run, but this window was never pressed: still a miss
  w.store.autoBackoff = { misses: 0, nextAt: 0 };
  w.store.auto = { tabId: 50, windowId: 90, job: 2, opened: w.clock, started: false };
  assert.strictEqual((await A.windowGone(w.env, 90, { status: 'done' })).misses, 1);
});

test('another window closing (his own, or the one Record now opened) changes nothing', async () => {
  const w = world();
  await A.tick(w.env);
  assert.strictEqual(await A.windowGone(w.env, 12, null), null);
  assert.ok(w.store.auto);
  assert.strictEqual(w.store.autoBackoff, undefined);
});

test('the press records the episode the window opened on first, then the rest as Surasura lists them', () => {
  const jobs = [job(2), job(3), job(4)];
  assert.deepStrictEqual(A.order(jobs, 3).map((x) => x.job), [3, 2, 4]);
  assert.deepStrictEqual(A.order(jobs, 9).map((x) => x.job), [2, 3, 4]); // done meanwhile: as listed
  assert.deepStrictEqual(A.order([], 2), []);
});

test('the words on the waiting page say only what to click (one short line)', () => {
  const t = A.noticeText();
  assert.match(t, /Click the Ukai icon in this window's toolbar/);
  assert.ok(t.length <= 60, 'one short line: ' + t.length);
  assert.ok(!/episode|line|skip|shortcut/i.test(t), 'nothing but what to click: ' + t);
});

test('the option as it holds: Surasura\'s say (hello\'s auto_record) wins when it gives one, else Ukai\'s own tick', () => {
  assert.strictEqual(A.on(false, true), true);
  assert.strictEqual(A.on(true, false), false);
  assert.strictEqual(A.on(true, null), true); // null: leave it to Ukai
  assert.strictEqual(A.on(true, undefined), true); // an older Surasura sends none
  assert.strictEqual(A.on(undefined, null), false); // off by default
});

test('Record by itself never leaves his player: nothing in it presses a back control', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const f of ['src/auto.js', 'src/background.js']) {
    const s = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.ok(!/op:\s*'leave'|SurasuraLeave|leavePlayers/.test(s), f + ' reaches the back control');
  }
});

test('a run that left an episode\'s lines waiting (its player would not play) is a miss: a broken episode is not opened every 10 minutes', async () => {
  const w = world({ store: { autoBackoff: { misses: 0, nextAt: 0 } } });
  w.store.auto = { tabId: 50, windowId: 90, job: 2, opened: w.clock, started: true };
  const r = { status: 'done', results: [{ job: 2, status: 'stuck', recorded: 0, failed: [], left: 12 }, { job: 3, status: 'done', recorded: 3, failed: [] }] };
  assert.strictEqual((await A.windowGone(w.env, 90, r)).misses, 1);
});

test('Surasura says off (hello\'s auto_record false): no look asks for jobs, even with Ukai\'s own box ticked', async () => {
  const w = world({ store: { autoRecord: true, surasuraAuto: false } });
  assert.strictEqual(await A.tick(w.env), 'off');
  assert.ok(!w.did.some((d) => d[0] === 'jobs'));
});

test('Surasura says on: the window opens though Ukai\'s own box is not ticked; null leaves it to the box', async () => {
  const w = world({ store: { autoRecord: false, surasuraAuto: true } });
  assert.strictEqual(await A.tick(w.env), 'opened');
  const w2 = world({ store: { autoRecord: false, surasuraAuto: null } });
  assert.strictEqual(await A.tick(w2.env), 'off');
});
