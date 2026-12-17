const test = require('node:test');
const assert = require('node:assert');
const W = require('../src/walk.js');

// A fake player on a fake clock: sleep() advances time, and the video time while playing.
function world(opts = {}) {
  const w = {
    clock: 0, t: 0, playing: false, seekAt: null, url: 'https://x/watch/V1', clips: [], done: [], log: [], stopAfter: opts.stopAfter,
    postResult: opts.postResult || 'ok', rec: null, recStart: null,
  };
  w.env = {
    now: () => w.clock,
    sleep: async (ms) => {
      w.clock += ms;
      if (w.seekAt !== null && w.clock >= w.seekAt.ready) { w.t = w.seekAt.t; w.seekAt = null; }
      if (w.playing && w.seekAt === null && !(opts.frozen && opts.frozen(w))) w.t += ms / 1000;
      if (opts.tick) opts.tick(w);
    },
    shouldStop: () => !!(w.stopAfter != null && w.clips.length >= w.stopAfter),
    onProgress: (p) => w.log.push(p),
    log: (ev, data) => { (w.runLog = w.runLog || []).push(Object.assign({ ev }, data)); },
    navigate: async (u) => { w.url = u; w.t = 0; },
    streamAlive: () => (opts.dieAfterClips != null ? w.clips.length < opts.dieAfterClips : opts.alive === undefined ? true : opts.alive),
    player: {
      hideUi: async () => { w.hidden = true; if (w.hiddenBeforeSeek === undefined) w.hiddenBeforeSeek = w.seekCalls === undefined; },
      showUi: async () => { w.hidden = false; },
      pause: async () => { if (opts.apiReadyAt !== undefined && w.clock < opts.apiReadyAt) throw new Error('netflix: no player session'); w.playing = false; },
      // `playIgnored`: how many of the site's play presses do nothing (a player that wants a second one)
      play: async () => { w.plays = (w.plays || 0) + 1; if (w.plays > (opts.playIgnored || 0)) w.playing = true; },
      playVideo: async () => { w.elementPlays = (w.elementPlays || 0) + 1; if (opts.elementRefuses) return { error: 'NotAllowedError' }; w.playing = true; return { ok: true }; },
      seek: async (t) => { w.seekCalls = (w.seekCalls || 0) + 1; if (opts.seekFails) return; w.seekAt = { t, ready: w.clock + 300 }; },
      state: async () => ({
        ok: true, t: w.t, paused: !w.playing, seeking: w.seekAt !== null, readyState: 4, url: w.url, visibility: opts.visibility,
        apiReady: opts.apiReadyAt === undefined ? true : w.clock >= opts.apiReadyAt,
        blocker: opts.blocker && opts.blocker(w) ? 'are-you-still-watching' : null,
      }),
    },
    recorder: {
      start: async () => { w.rec = true; },
      stop: async () => { w.rec = false; return { size: opts.size === undefined ? 1000 : opts.size }; },
      quality: () => ({ black: !!opts.black, silent: !!opts.silent }),
    },
    api: {
      postClip: async (job, n, blob, s, e) => { w.clips.push({ job: job.job, n, s, e }); if (opts.afterClip) opts.afterClip(w); return w.postResult; },
      postDone: async (job, failed) => { w.done.push({ job: job.job, failed }); return true; },
    },
  };
  return w;
}
const job = (id, lines, extra = {}) => Object.assign({ job: id, site: 'netflix', video_id: 'V1', url: 'https://x/watch/V1', title: 'T', pad_before: 1, pad_after: 1,
  lines: lines.map(([n, start, end]) => ({ n, start, end })) }, extra);

test('records every line, clip start is the real first-frame time, done has no failures', async () => {
  const w = world();
  const r = await W.runBatch([job(1, [[0, 100, 103], [1, 200, 202]])], w.env);
  assert.strictEqual(r.status, 'done');
  assert.strictEqual(w.clips.length, 2);
  assert.ok(w.clips[0].s >= 99 && w.clips[0].s < 99.6, 'start near start-pad: ' + w.clips[0].s);
  assert.ok(w.clips[0].e >= 104, 'end covers end+pad: ' + w.clips[0].e);
  assert.deepStrictEqual(w.done, [{ job: 1, failed: [] }]);
  assert.strictEqual(w.playing, false);
  assert.strictEqual(w.rec, false);
});

test('a seek that never lands fails the line, is reported once, and the next job goes on', async () => {
  const w = world({ seekFails: true });
  const r = await W.runBatch([job(1, [[0, 100, 103]])], w.env);
  assert.strictEqual(r.status, 'done');
  assert.deepStrictEqual(w.done[0].failed, [{ n: 0, why: 'seek failed' }]);
});

test('3 failures in a row open the episode again and the job goes on: no line is skipped, none reported early', async () => {
  // the first 3 lines' seeks never land (a player in a bad state); after the reload it plays again
  const w = world();
  const nav = w.env.navigate;
  w.env.navigate = async (u) => { w.reloads = (w.reloads || 0) + 1; await nav(u); };
  const seek = w.env.player.seek;
  w.env.player.seek = async (t) => { if (!w.reloads) { w.seekCalls = (w.seekCalls || 0) + 1; return; } return seek(t); };
  const lines = [[0, 10, 12], [1, 20, 22], [2, 30, 32], [3, 40, 42], [4, 50, 52]];
  const r = await W.runBatch([job(1, lines)], w.env);
  assert.strictEqual(r.status, 'done');
  assert.strictEqual(w.reloads, 1, 'opened again once');
  // lines 3 and 4 after the reload, and 0-2 on their second try at the end
  assert.deepStrictEqual(w.clips.map((c) => c.n).sort(), [0, 1, 2, 3, 4]);
  assert.deepStrictEqual(w.done[0].failed, []);
});

test('a player that never plays again: opened twice more, then its lines are left waiting (no done) and the next job goes on', async () => {
  const w = world({ seekFails: true });
  w.env.player.seek = async (t) => { if (!w.url.includes('V2')) return; w.seekAt = { t, ready: w.clock + 300 }; };
  let navs = 0;
  const nav = w.env.navigate;
  w.env.navigate = async (u) => { navs++; await nav(u); };
  const lines = Array.from({ length: 12 }, (_, i) => [i, 10 + i * 10, 12 + i * 10]);
  const jobs = [job(1, lines), job(2, [[0, 10, 12]], { video_id: 'V2', url: 'https://x/watch/V2' })];
  const r = await W.runBatch(jobs, w.env);
  assert.strictEqual(r.status, 'done');
  assert.strictEqual(r.results[0].status, 'stuck');
  assert.strictEqual(r.results[0].left, 12, 'every line of job 1 still waits');
  assert.deepStrictEqual(w.done.map((d) => d.job), [2], 'no done for job 1: Surasura keeps its lines waiting');
  assert.strictEqual(navs, 3, 'two reloads of job 1, then job 2');
  assert.deepStrictEqual(w.clips.map((c) => c.job), [2]);
});

test('play needs a second press (the site\'s play did nothing once): the line is recorded, nothing failed', async () => {
  const w = world({ playIgnored: 1 });
  const r = await W.runBatch([job(1, [[0, 100, 103]])], w.env);
  assert.strictEqual(r.status, 'done');
  assert.strictEqual(w.clips.length, 1);
  assert.deepStrictEqual(w.done[0].failed, []);
  assert.strictEqual(w.plays, 3, 'the ignored press, the second, and the one putting the episode back');
});

test('the site\'s play never works: the <video> element\'s own play is the last try, and records the line', async () => {
  const w = world({ playIgnored: 99 });
  await W.runBatch([job(1, [[0, 100, 103]])], w.env);
  assert.strictEqual(w.clips.length, 1);
  assert.strictEqual(w.elementPlays, 1);
});

test('play refused everywhere: one failure that names the refusal and that it stayed paused, in bounded time; the next line goes on', async () => {
  const w = world({ playIgnored: 99, elementRefuses: true, visibility: 'visible' });
  const t0 = w.clock;
  const r = await W.runBatch([job(1, [[0, 100, 103], [1, 200, 203]])], w.env);
  assert.strictEqual(r.status, 'done');
  assert.strictEqual(w.done[0].failed.length, 2);
  assert.match(w.done[0].failed[0].why, /^play did not start \(NotAllowedError\) \[t=99\.0, paused, readyState=4, page visible\]$/);
  // each line: 3 tries + its one retry at the end, every wait bounded
  assert.ok(w.clock - t0 < 2 * 2 * 30000, 'bounded: ' + (w.clock - t0));
});

test('playing but the picture does not move: a fresh seek and play, and the line is recorded', async () => {
  let stuck = true;
  const w = world({ frozen: () => stuck });
  const seek = w.env.player.seek;
  w.env.player.seek = async (t) => { if (w.playing) stuck = false; return seek(t); }; // the second seek frees it
  await W.runBatch([job(1, [[0, 100, 103]])], w.env);
  assert.strictEqual(w.clips.length, 1);
  assert.deepStrictEqual(w.done[0].failed, []);
});

test('a line that fails for the player\'s moods gets one more try at the end of the job', async () => {
  const w = world();
  let first = true;
  const play = w.env.player.play;
  w.env.player.play = async () => { if (first && w.t > 150) { return; } return play(); }; // line 1 never plays the first time
  w.env.player.playVideo = async () => ({ error: 'NotAllowedError' });
  const hide = w.env.player.hideUi;
  w.env.player.hideUi = async () => { if (w.clips.length === 1 && w.retried === undefined) w.retried = false; else if (w.retried === false) { first = false; w.retried = true; } return hide(); };
  const r = await W.runBatch([job(1, [[0, 100, 103], [1, 200, 203]])], w.env);
  assert.strictEqual(r.status, 'done');
  assert.deepStrictEqual(w.clips.map((c) => c.n), [0, 1]);
  assert.deepStrictEqual(w.done[0].failed, []);
});

test('a black picture is not tried again (a second try records the same)', async () => {
  const w = world({ black: true });
  let tries = 0;
  const hide = w.env.player.hideUi;
  w.env.player.hideUi = async () => { tries++; return hide(); };
  await W.runBatch([job(1, [[0, 10, 12]])], w.env);
  assert.strictEqual(tries, 1);
  assert.match(w.done[0].failed[0].why, /black picture/);
});

test('the one click starts a run before Netflix\'s player answers: Ukai waits for it, never "no player session"', async () => {
  // the page already shows the episode (Ukai's window opened on it a second ago), but the site's player isn't ready
  const w = world({ apiReadyAt: 4000 });
  const r = await W.runBatch([job(1, [[0, 100, 103]])], w.env);
  assert.strictEqual(r.status, 'done');
  assert.strictEqual(w.clips.length, 1);
});

test('"still watching" screen: line fails with the blocker named', async () => {
  const w = world({ blocker: () => true });
  await W.runBatch([job(1, [[0, 100, 103]])], w.env);
  assert.match(w.done[0].failed[0].why, /are-you-still-watching/);
});

test('stalled playback is skipped', async () => {
  const w = world({ frozen: (x) => x.t > 100 });
  await W.runBatch([job(1, [[0, 100, 103]])], w.env);
  assert.match(w.done[0].failed[0].why, /stalled|play did not start/);
});

test('Stop after a clip: done goes at once, every line not recorded failed "stopped", so the cards come from the clips now', async () => {
  const w = world({ stopAfter: 1 });
  const jobs = [job(1, [[0, 10, 12], [1, 20, 22], [2, 30, 32]]), job(2, [[0, 10, 12]], { video_id: 'V2', url: 'https://x/watch/V2' })];
  const r = await W.runBatch(jobs, w.env);
  assert.strictEqual(r.status, 'stopped');
  assert.strictEqual(w.clips.length, 1);
  assert.deepStrictEqual(w.done, [{ job: 1, failed: [{ n: 1, why: 'stopped' }, { n: 2, why: 'stopped' }] }]);
  assert.strictEqual(r.results[0].closed, 2);
  assert.strictEqual(r.results.length, 1, 'the next episode, never started, stays waiting: no done for it');
});

test('Stop with his reason (he left the tab): the lines carry it; a line already failed keeps its own words', async () => {
  const w = world();
  w.env.stopWhy = () => 'stopped (you left the tab)';
  let n = 0;
  w.env.api.postClip = async (jb, ln) => { n++; if (n === 3) w.stopAfter = 0; w.clips.push({ job: jb.job, n: ln }); return 'ok'; };
  w.env.player.seek = ((seek) => async (t) => (t > 25 && t < 35 ? undefined : seek(t)))(w.env.player.seek); // line 2 never lands
  const r = await W.runBatch([job(1, [[0, 10, 12], [1, 20, 22], [2, 30, 32], [3, 40, 42], [4, 50, 52]])], w.env);
  assert.strictEqual(r.status, 'stopped');
  const f = w.done[0].failed;
  assert.deepStrictEqual(f.map((x) => x.n), [2, 4], 'recorded lines (0, 1, 3) are never in failed');
  assert.match(f[0].why, /^seek failed/);
  assert.deepStrictEqual(f[1].why, 'stopped (you left the tab)');
});

test('Stop before any clip of the episode: nothing posted, its lines stay waiting for the next Record now', async () => {
  const w = world({ stopAfter: 0 });
  const r = await W.runBatch([job(1, [[0, 10, 12], [1, 20, 22]])], w.env);
  assert.strictEqual(r.status, 'stopped');
  assert.strictEqual(w.done.length, 0);
});

test('the done after a Stop that Surasura does not take: the lines stay waiting, nothing said closed', async () => {
  const w = world({ stopAfter: 1 });
  w.env.api.postDone = async () => false;
  const r = await W.runBatch([job(1, [[0, 10, 12], [1, 20, 22]])], w.env);
  assert.strictEqual(r.status, 'stopped');
  assert.strictEqual(r.results[0].closed, undefined);
});

test('Surasura stops answering: abort, no done', async () => {
  const w = world({ postResult: 'abort' });
  const r = await W.runBatch([job(1, [[0, 10, 12], [1, 20, 22]])], w.env);
  assert.strictEqual(r.status, 'aborted');
  assert.strictEqual(w.clips.length, 1);
  assert.strictEqual(w.done.length, 0);
});

test('a line dropped by Surasura (404) is skipped quietly', async () => {
  const w = world({ postResult: 'gone' });
  const r = await W.runBatch([job(1, [[0, 10, 12]])], w.env);
  assert.strictEqual(r.results[0].recorded, 0);
  assert.deepStrictEqual(w.done[0].failed, []);
});

test('empty recording is a failure', async () => {
  const w = world({ size: 0 });
  await W.runBatch([job(1, [[0, 10, 12]])], w.env);
  assert.strictEqual(w.done[0].failed[0].why, 'empty recording');
});

test('second episode: navigates; if the capture died, stop and ask for a click without done', async () => {
  const w = world({ alive: false });
  const jobs = [job(1, [[0, 10, 12]]), job(2, [[0, 10, 12]], { video_id: 'V2', url: 'https://x/watch/V2' })];
  // job 1 is on the current page but the stream is dead -> fatal at once
  const r = await W.runBatch(jobs, w.env);
  assert.strictEqual(r.status, 'needs-click');
  assert.strictEqual(w.done.length, 0);

  const w2 = world();
  const r2 = await W.runBatch(jobs, w2.env);
  assert.strictEqual(r2.status, 'done');
  assert.strictEqual(w2.done.length, 2);
});

test('black picture / silence are failures with advice; UI is hidden while recording and restored', async () => {
  const w = world({ black: true });
  await W.runBatch([job(1, [[0, 10, 12]])], w.env);
  assert.match(w.done[0].failed[0].why, /black picture.*acceleration/);
  assert.strictEqual(w.clips.length, 0);
  assert.strictEqual(w.hidden, false);
  const w2 = world({ silent: true });
  await W.runBatch([job(1, [[0, 10, 12]])], w2.env);
  assert.match(w2.done[0].failed[0].why, /silence/);
});

test('UI is hidden before the first seek, and restored even when the line fails', async () => {
  const w = world({ seekFails: true });
  await W.runBatch([job(1, [[0, 10, 12]])], w.env);
  assert.strictEqual(w.hiddenBeforeSeek, true);
  assert.strictEqual(w.hidden, false);
});

test('afterwards each episode is put back where it opened (the learner\'s point), paused; also after Stop', async () => {
  const w = world();
  w.t = 1234.5; // Netflix resumed here
  const jobs = [job(1, [[0, 10, 12]]), job(2, [[0, 20, 22]], { video_id: 'V2', url: 'https://x/watch/V2' })];
  const r = await W.runBatch(jobs, w.env);
  assert.strictEqual(r.status, 'done');
  // job 2 opened at t=0 (a fresh page): its last position is back near 0, job 1's was put back near 1234.5 before that
  assert.ok(w.t < 5, 'the second episode is back at its start: ' + w.t);
  assert.strictEqual(w.playing, false);

  const w2 = world({ stopAfter: 1 });
  w2.t = 500;
  const r2 = await W.runBatch([job(1, [[0, 10, 12], [1, 20, 22]])], w2.env);
  assert.strictEqual(r2.status, 'stopped');
  assert.ok(Math.abs(w2.t - 500) < 4, 'back at 500 after Stop: ' + w2.t);
  assert.strictEqual(w2.playing, false);
});

test('the tab / capture gone mid-episode: as a Stop, the clips it sent become cards; the next episode is never opened', async () => {
  const w = world({ dieAfterClips: 1 });
  const jobs = [job(1, [[0, 10, 12], [1, 20, 22], [2, 30, 32]]), job(2, [[0, 10, 12]], { video_id: 'V2', url: 'https://x/watch/V2' })];
  const r = await W.runBatch(jobs, w.env);
  assert.strictEqual(r.status, 'ended');
  assert.strictEqual(w.clips.length, 1);
  assert.deepStrictEqual(w.done, [{ job: 1, failed: [{ n: 1, why: 'stopped' }, { n: 2, why: 'stopped' }] }]);
  assert.strictEqual(w.url, 'https://x/watch/V1', 'job 2 was never opened');
});

test('the capture ending between episodes: no waiting, no failed post; the message says Record now', async () => {
  const w = world({ dieAfterClips: 1 });
  const jobs = [job(1, [[0, 10, 12]]), job(2, [[0, 10, 12]], { video_id: 'V2', url: 'https://x/watch/V2' })];
  const r = await W.runBatch(jobs, w.env);
  assert.strictEqual(r.status, 'ended');
  assert.strictEqual(w.done.length, 1); // job 1 finished and was reported; job 2 is untouched
  assert.strictEqual(w.done[0].job, 1);
  assert.ok(w.clock < 20000, 'did not wait: ' + w.clock);
});

test('a Stop during the busy retries ends the batch as stopped, not aborted', async () => {
  const w = world({ postResult: 'abort', stopAfterAbort: true });
  w.env.api.postClip = async () => { w.stopAfter = 0; return 'abort'; }; // Stop pressed while retrying
  const r = await W.runBatch([job(1, [[0, 10, 12], [1, 20, 22]])], w.env);
  assert.strictEqual(r.status, 'stopped');
  assert.strictEqual(w.done.length, 0);
});

test('the capture ending as the next episode opens: its autoplay is paused, nothing is posted for it, needs-click', async () => {
  const w = world();
  w.env.streamAlive = () => !w.url.includes('V2'); // the capture dies when the page changes
  w.env.navigate = async (u) => { w.url = u; w.t = 0; w.playing = true; }; // Netflix autoplays the new episode
  const jobs = [job(1, [[0, 10, 12]]), job(2, [[0, 10, 12]], { video_id: 'V2', url: 'https://x/watch/V2' })];
  const r = await W.runBatch(jobs, w.env);
  assert.strictEqual(r.status, 'needs-click');
  assert.strictEqual(w.playing, false, 'the autoplaying episode was paused');
  assert.deepStrictEqual(w.done.map((d) => d.job), [1], 'no done for job 2');
  assert.strictEqual(w.clips.length, 1);
});

test('a Stop during the LAST done is a Stop, not an abort (the clips stay, the line says stopped)', async () => {
  const w = world();
  w.env.api.postDone = async () => { w.stopAfter = 0; return false; }; // Stop pressed while done is retrying
  const r = await W.runBatch([job(1, [[0, 10, 12]])], w.env);
  assert.strictEqual(w.clips.length, 1, 'the line was recorded first');
  assert.strictEqual(r.status, 'stopped');
});

test('a black picture on every line (hardware acceleration): 3 tries, then the rest is reported with that advice; done is posted', async () => {
  const w = world({ black: true });
  let tries = 0;
  const hide = w.env.player.hideUi;
  w.env.player.hideUi = async () => { tries++; return hide(); };
  const lines = Array.from({ length: 8 }, (_, i) => [i, 10 + i * 10, 12 + i * 10]);
  const r = await W.runBatch([job(1, lines)], w.env);
  assert.strictEqual(r.status, 'done');
  assert.strictEqual(r.results[0].status, 'done', 'never stuck: a browser setting, not the player');
  assert.strictEqual(tries, 3);
  const f = w.done[0].failed;
  assert.strictEqual(f.length, 8);
  assert.match(f[0].why, /^recorded a black picture - turn off hardware/);
  assert.strictEqual(f[7].why, 'skipped: ' + f[0].why);
});

test('a refused site play (Disney+\'s play is the element\'s own) is a try that is named, and the next try still comes', async () => {
  const w = world();
  let calls = 0;
  w.env.player.play = async () => { calls++; if (calls === 1) throw new Error('NotAllowedError'); w.playing = true; };
  await W.runBatch([job(1, [[0, 100, 103]])], w.env);
  assert.strictEqual(w.clips.length, 1);
  const w2 = world({ playIgnored: 99, elementRefuses: true });
  w2.env.player.play = async () => { throw new Error('NotAllowedError'); };
  delete w2.env.player.playVideo;
  await W.runBatch([job(1, [[0, 100, 103]])], w2.env);
  assert.match(w2.done[0].failed[0].why, /^play did not start \(NotAllowedError\)/);
});

test('an episode that won\'t open the 3rd time across runs (removed, another region): done, every line failed, never tried for good', async () => {
  const counts = {};
  const run = async () => {
    const w = world();
    w.env.navigate = async (u) => { w.url = u.includes('V2') ? u : 'https://x/title/gone'; w.t = 0; };
    const forgot = [];
    w.env.api.openFailed = async (jb) => (counts[jb.job] = (counts[jb.job] || 0) + 1);
    w.env.api.opened = async (jb) => { forgot.push(jb.job); delete counts[jb.job]; };
    w.url = 'https://x/browse';
    const jobs = [job(1, [[0, 10, 12], [1, 20, 22]]), job(2, [[0, 10, 12]], { video_id: 'V2', url: 'https://x/watch/V2' })];
    return { r: await W.runBatch(jobs, w.env), w, forgot };
  };
  for (const k of [1, 2]) {
    const { r, w } = await run();
    assert.strictEqual(r.results[0].status, 'stuck', 'run ' + k + ': still waits');
    assert.deepStrictEqual(w.done.map((d) => d.job), [2]);
  }
  const { r, w, forgot } = await run();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.results[0])), { job: 1, status: 'done', recorded: 0,
    failed: [{ n: 0, why: 'couldn\'t open the episode (tried 3 times)' }, { n: 1, why: 'couldn\'t open the episode (tried 3 times)' }] });
  assert.deepStrictEqual(w.done.map((d) => d.job), [2, 1], 'counted once the run got to its end');
  assert.deepStrictEqual(forgot, [2, 1], 'the good open forgets job 2\'s; given up, job 1\'s count goes');
  assert.deepStrictEqual(counts, {});
});

test('every episode fails to open in a run (Netflix\'s profile or sign-in page): nothing counted against them', async () => {
  const counted = [];
  const w = world();
  w.env.api.openFailed = async (jb) => { counted.push(jb.job); return 9; };
  w.env.navigate = async () => { w.url = 'https://x/profiles'; w.t = 0; };
  w.url = 'https://x/browse';
  const r = await W.runBatch([job(1, [[0, 10, 12]]), job(2, [[0, 10, 12]], { video_id: 'V2', url: 'https://x/watch/V2' })], w.env);
  assert.deepStrictEqual(r.results.map((x) => x.status), ['stuck', 'stuck']);
  assert.deepStrictEqual(counted, []);
  assert.strictEqual(w.done.length, 0);
});

test('the done after a Stop is the quick one (a few seconds of tries); the normal done stays cut short by a Stop', async () => {
  const w = world({ stopAfter: 1 });
  const quick = [];
  w.env.api.postDone = async (jb, failed, q) => { quick.push(!!q); return true; };
  await W.runBatch([job(1, [[0, 10, 12], [1, 20, 22]])], w.env);
  assert.deepStrictEqual(quick, [true]);
  // Stop pressed while the last done waited on a busy Surasura: one quick done more, so the cards still come
  const w2 = world();
  const calls = [];
  w2.env.api.postDone = async (jb, failed, q) => { calls.push(!!q); if (!q) { w2.stopAfter = 0; return false; } return true; };
  const r2 = await W.runBatch([job(1, [[0, 10, 12]])], w2.env);
  assert.deepStrictEqual(calls, [false, true]);
  assert.strictEqual(r2.status, 'stopped');
});

test('an episode that opens resets its count: one bad evening never adds up to giving it up', async () => {
  const counts = { 1: 2 };
  const w = world();
  w.env.api.openFailed = async (jb) => (counts[jb.job] = (counts[jb.job] || 0) + 1);
  w.env.api.opened = async (jb) => { delete counts[jb.job]; };
  await W.runBatch([job(1, [[0, 10, 12]])], w.env);
  assert.deepStrictEqual(counts, {});
});

test('each opening ends with settled (ok or not): the site\'s redirects meanwhile are not read as his move', async () => {
  const said = [];
  const w = world();
  w.env.settled = async (ok) => said.push(ok);
  w.env.navigate = async (u) => { w.url = u.includes('V2') ? u : 'https://x/profiles'; w.t = 0; };
  w.url = 'https://x/browse';
  await W.runBatch([job(1, [[0, 10, 12]]), job(2, [[0, 10, 12]], { video_id: 'V2', url: 'https://x/watch/V2' })], w.env);
  assert.deepStrictEqual(said, [false, true]);
});

test('an episode that won\'t open: its lines stay waiting (no done, none failed) and the next episode is recorded', async () => {
  const w = world();
  w.env.navigate = async (u) => { w.url = u.includes('V2') ? u : 'https://x/profiles'; w.t = 0; }; // a profile screen for V1
  const jobs = [job(1, [[0, 10, 12], [1, 20, 22]]), job(2, [[0, 10, 12]], { video_id: 'V2', url: 'https://x/watch/V2' })];
  w.url = 'https://x/browse';
  const r = await W.runBatch(jobs, w.env);
  assert.strictEqual(r.status, 'done');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.results[0])), { job: 1, status: 'stuck', recorded: 0, failed: [], left: 2, why: 'the player did not start (profile, sign-in or "still watching" screen?)' });
  assert.deepStrictEqual(w.done.map((d) => d.job), [2]);
  assert.ok(w.clock < 60000, 'bounded: ' + w.clock);
});

// ---- UKAI-AUTO-4: the site moving the tab on to another video by itself (Netflix's next episode at an episode's end) ----

// Netflix at an episode's end: the same page plays the next episode, only its address changing (no load, no Ukai press)
const nextEpisode = (w) => { w.url = 'https://x/watch/V9?trackId=1'; w.t = 0; w.playing = true; };

test('Netflix plays the next episode after a line at the end: the walk takes the tab back to its episode and records the rest', async () => {
  // the live run (job 15, E02): its first line in the episode's last seconds, then Netflix moved on to E03 by itself
  let moved = false;
  const w = world({ afterClip: (x) => { if (!moved) { moved = true; nextEpisode(x); } } });
  const navs = [];
  const nav = w.env.navigate;
  w.env.navigate = async (u) => { navs.push(u); return nav(u); };
  const r = await W.runBatch([job(15, [[0, 3408.7, 3413.1], [1, 1200, 1203], [2, 600, 602]])], w.env);
  assert.strictEqual(r.status, 'done');
  assert.deepStrictEqual(w.clips.map((c) => c.n), [0, 1, 2]);
  assert.deepStrictEqual(w.done, [{ job: 15, failed: [] }]);
  assert.deepStrictEqual(navs, ['https://x/watch/V1'], 'taken back to its own episode once');
  assert.ok(w.clips.slice(1).every((c) => c.s > 500), 'recorded on the next episode\'s clock: ' + JSON.stringify(w.clips));
  assert.ok(w.runLog.some((e) => e.ev === 'moved-on' && e.page === 'x/watch/V9'), 'the run log names the move');
});

test('the site moves on in the middle of a clip: that clip is never posted, the line is tried again on its own episode', async () => {
  let moved = false;
  const w = world({ tick: (x) => { if (!moved && x.rec && x.t > 101) { moved = true; nextEpisode(x); } } });
  const r = await W.runBatch([job(1, [[0, 100, 103], [1, 200, 202]])], w.env);
  assert.strictEqual(r.status, 'done');
  assert.deepStrictEqual(w.clips.map((c) => c.n).sort(), [0, 1]);
  assert.ok(w.clips.every((c) => c.s >= 99 && c.e < 210), 'a clip of the other video was posted: ' + JSON.stringify(w.clips));
  assert.deepStrictEqual(w.done, [{ job: 1, failed: [] }]);
  assert.ok(w.runLog.some((e) => e.ev === 'line-failed' && e.why === 'the site moved on to another video'));
});

test('a site that keeps moving on: after 5 take-backs the job is left waiting (no done, never reported failed)', async () => {
  const w = world({ afterClip: nextEpisode });
  const lines = Array.from({ length: 9 }, (_, i) => [i, 100 + i * 20, 102 + i * 20]);
  const r = await W.runBatch([job(1, lines)], w.env);
  const res = r.results[0];
  assert.strictEqual(res.status, 'stuck');
  assert.strictEqual(res.why, 'the site moved on to another video');
  assert.strictEqual(w.clips.length, 6);
  assert.deepStrictEqual(w.done, [], 'a done for a job whose lines still wait');
});

test('after the job, the learner\'s point is never set on another episode the site moved on to', async () => {
  const w = world();
  const seeks = [];
  const seek = w.env.player.seek;
  w.env.player.seek = async (t) => { seeks.push([w.url, t]); return seek(t); };
  w.url = 'https://x/watch/V9'; // the site moved on after the last line
  assert.strictEqual(await W.goBack(w.env, { t: 42 }, job(1, [])), false);
  assert.deepStrictEqual(seeks, []);
  w.url = 'https://x/watch/V1?trackId=2';
  assert.strictEqual(await W.goBack(w.env, { t: 42 }, job(1, [])), true);
  assert.deepStrictEqual(seeks.map((x) => x[1]), [42]);
});

test('the capture ends in the middle of a clip: nothing of it is posted, the run ends with the recorder\'s words for the rest', async () => {
  // as offscreen.js: the capture's end turns the stop on too (`stops`), and its words come a moment later (a promise)
  for (const stops of [false, true]) {
  let alive = true;
  const w = world({ tick: (x) => { if (x.clips.length === 1 && x.rec && x.t > 201) alive = false; } });
  w.env.streamAlive = () => alive;
  if (stops) w.env.shouldStop = () => !alive;
  w.env.stopWhy = async () => 'stopped (the tab\'s recording ended by itself)';
  const r = await W.runBatch([job(1, [[0, 100, 103], [1, 200, 204], [2, 300, 302]])], w.env);
  assert.strictEqual(r.status, stops ? 'stopped' : 'ended');
  assert.deepStrictEqual(w.clips.map((c) => c.n), [0]);
  assert.deepStrictEqual(w.done, [{ job: 1, failed: [{ n: 1, why: 'stopped (the tab\'s recording ended by itself)' }, { n: 2, why: 'stopped (the tab\'s recording ended by itself)' }] }]);
  assert.ok(w.runLog.some((e) => e.ev === 'line-cut' && e.by === (stops ? 'stop' : 'capture ended') && e.n === 1));
  }
});

test('an id in the address\'s query is not the episode: the page with another episode in its path is taken back', async () => {
  let moved = false;
  const w = world({ afterClip: (x) => { if (!moved) { moved = true; x.url = 'https://x/watch/V9?tctx=V1'; x.t = 0; } } });
  const r = await W.runBatch([job(1, [[0, 100, 103], [1, 200, 202]])], w.env);
  assert.strictEqual(r.status, 'done');
  assert.ok(w.runLog.some((e) => e.ev === 'moved-on'), 'V1 in the query read as the episode');
  assert.ok(w.clips.every((c) => c.s >= 99 && c.e < 210), JSON.stringify(w.clips));
});

test('the site moving on mid-clip three times is no player mood: never reopened as "would not play"', async () => {
  // each of three lines' clips cut by the site moving on: taken back each time, never counted towards the 3-in-a-row
  let n = 0;
  const w = world({ tick: (x) => { if (n < 3 && x.rec && x.playing && x.url.endsWith('V1') && x.t > (100 + n * 100) + 0.5) { n++; nextEpisode(x); } } });
  let navs = 0;
  const nav = w.env.navigate;
  w.env.navigate = async (u) => { navs++; return nav(u); };
  const r = await W.runBatch([job(1, [[0, 100, 103], [1, 200, 203], [2, 300, 303], [3, 400, 403]])], w.env);
  assert.strictEqual(r.status, 'done', JSON.stringify(r));
  assert.deepStrictEqual(w.done[0].failed, []);
  assert.strictEqual(w.clips.length, 4);
  assert.strictEqual(navs, 3, 'one take-back a move, no reopen on top: ' + navs);
});

test('the run log: each line\'s start, its clip or its reason, and each job\'s end', async () => {
  const w = world({ seekFails: false });
  await W.runBatch([job(1, [[0, 100, 103]])], w.env);
  assert.deepStrictEqual(w.runLog.map((e) => e.ev), ['open', 'opened', 'line', 'clip', 'job-end']);
  const w2 = world({ silent: true });
  await W.runBatch([job(1, [[0, 100, 103]])], w2.env);
  assert.match(w2.runLog.find((e) => e.ev === 'line-failed').why, /^recorded exact silence/);
  // a log that throws never stops a run
  const w3 = world();
  w3.env.log = () => { throw new Error('storage full'); };
  assert.strictEqual((await W.runBatch([job(1, [[0, 100, 103]])], w3.env)).status, 'done');
});

test('a site that cuts every clip by moving on: left waiting as "the site moved on", never "the player would not play"', async () => {
  const w = world({ tick: (x) => { if (x.rec && x.playing && x.url.endsWith('V1') && x.t % 100 > 0.5) nextEpisode(x); } });
  const lines = Array.from({ length: 12 }, (_, i) => [i, 100 + i * 100, 103 + i * 100]);
  const r = await W.runBatch([job(1, lines)], w.env);
  assert.deepStrictEqual([r.results[0].status, r.results[0].why], ['stuck', 'the site moved on to another video']);
  assert.deepStrictEqual(w.clips, []);
  assert.deepStrictEqual(w.done, []);
});
