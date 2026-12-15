// The mining walk: for each wanted line, seek, play, record, post the clip. Pure logic over an `env`
// (player, recorder, api, clock) so it can be tested with fakes; offscreen/offscreen.js supplies the real ones.
//
// env = {
//   player:   {seek(t), play(), pause(), state() -> {ok, t, paused, seeking, readyState, url, blocker, apiReady},
//              playVideo()? -> {ok} | {error}  (the <video> element's own play(), the last try when the site's play does nothing)}
//   recorder: {start() -> Promise, stop() -> Promise<{size}>}      (one clip at a time)
//   api:      {postClip(job, n, blob, start, end) -> 'ok'|'gone'|'toolarge'|'abort', postDone(job, failed) -> bool}
//   (postClip / postDone -> 'abort' / false while env.shouldStop() count as a Stop)
//   navigate(url), streamAlive() -> bool, sleep(ms), now() -> ms, shouldStop() -> bool, onProgress(p)
// }
(function (root) {
  const MAX_CLIP = 40 * 1024 * 1024;
  const GIVE_UP_AFTER = 3; // consecutive failed lines in one job, by kind:
  // the player's moods (TRANSIENT): the episode is opened again, at most REOPENS times; then its lines are left waiting
  // (never reported failed). The rest (a black picture, silence: a browser setting): the rest of the episode is
  // reported failed with that advice, as each line would record the same.
  const REOPENS = 2;
  const STOP = { stop: true };
  const ABORT = { abort: true };
  const END = { ended: true }; // Ukai's window / its capture is gone: stop, post nothing, the lines stay waiting
  // a failure worth a second try at the end of the job (the player's moods), not one a second try repeats (a black
  // picture, silence, a clip too large)
  const TRANSIENT = /^(seek failed|play did not start|playback stalled|player blocked|timed out|error:)/;

  async function waitFor(env, pred, timeoutMs, step) {
    const t0 = env.now();
    for (;;) {
      if (env.shouldStop()) throw STOP;
      const v = await pred();
      if (v) return v;
      if (env.now() - t0 > timeoutMs) return null;
      await env.sleep(step || 100);
    }
  }

  const blockerNote = (s) => (s && s.blocker ? ` (${s.blocker})` : '') +
    (s && s.visibility ? ` [t=${Number(s.t).toFixed(1)}${s.paused ? ', paused' : ''}, readyState=${s.readyState}, page ${s.visibility}]` : '');

  const landed = (x, target) => x.ok && !x.seeking && x.readyState >= 3 && Math.abs(x.t - target) <= 3 && x;

  // Play from `base` until the picture moves, in three bounded tries (15 s at most): the site's play; then, still
  // paused, its play again, or, playing but not moving, a fresh seek and its play; last, the <video> element's own
  // play(), whose refusal (an autoplay rule) is named. -> {s} | {why}
  async function startPlaying(P, env, target, base) {
    let refused = '';
    for (let i = 0; i < 3; i++) {
      if (i === 1) {
        const x = await P.state().catch(() => null);
        if (x && x.ok && !x.paused) {
          await P.seek(target).catch(() => {});
          const s = await waitFor(env, async () => landed(await P.state(), target), 5000);
          if (s) base = s.t;
        }
      }
      // a refusal (Disney+'s play is the element's own: NotAllowedError) or a page that did not answer is a try, named
      const refuse = (e) => { refused = ' (' + String((e && e.message) || e) + ')'; };
      if (i === 2 && P.playVideo) {
        const r = await P.playVideo().catch((e) => ({ error: String((e && e.message) || e) }));
        if (r && r.error) refused = ' (' + r.error + ')';
      } else await P.play().catch(refuse);
      const s = await waitFor(env, async () => {
        const x = await P.state();
        return x.ok && !x.paused && !x.seeking && x.readyState >= 3 && x.t >= base + 0.15 && x;
      }, i === 2 ? 4000 : 3000);
      if (s) return { s };
    }
    return { why: 'play did not start' + refused + blockerNote(await P.state()) };
  }

  async function recordLine(job, line, env) {
    // everything but the video is hidden from before the seek until the clip is done (also on failure / Stop)
    if (env.player.hideUi) await env.player.hideUi().catch(() => {});
    try {
      return await recordLineInner(job, line, env);
    } finally {
      if (env.player.showUi) { try { await env.player.showUi(); } catch (e) { /* ignore */ } }
    }
  }

  async function recordLineInner(job, line, env) {
    const P = env.player;
    const target = Math.max(0, line.start - job.pad_before);
    const endT = line.end + job.pad_after;
    await P.pause();
    await P.seek(target);
    const s = await waitFor(env, async () => landed(await P.state(), target), 15000);
    if (!s) return { why: 'seek failed' + blockerNote(await P.state()) };
    const go = await startPlaying(P, env, target, s.t);
    if (!go.s) return { why: go.why };

    await env.recorder.start();
    let recording = true;
    try {
      const first = await P.state();
      const clipStart = first.t;
      let last = clipStart, lastMove = env.now(), cur = first;
      const deadline = env.now() + Math.max(0, endT - clipStart) * 2000 + 15000;
      while (cur.t < endT) {
        if (env.shouldStop()) throw STOP;
        if (cur.t > last + 0.01) { last = cur.t; lastMove = env.now(); }
        else if (env.now() - lastMove > 6000) return { why: 'playback stalled' + blockerNote(cur) };
        if (!cur.ok || cur.blocker) return { why: 'player blocked' + blockerNote(cur) };
        if (env.now() > deadline) return { why: 'timed out while recording' };
        await env.sleep(100);
        cur = await P.state();
      }
      const clipEnd = cur.t;
      recording = false;
      const blob = await env.recorder.stop();
      await P.pause();
      if (blob.size > MAX_CLIP) return { why: 'clip too large' };
      if (!blob.size) return { why: 'empty recording' };
      const q = env.recorder.quality ? await env.recorder.quality() : {};
      const tip = ' - turn off hardware/graphics acceleration in the browser settings and restart it';
      if (q.black) return { why: 'recorded a black picture' + tip };
      if (q.silent) return { why: 'recorded exact silence' + tip };
      const r = await env.api.postClip(job, line.n, blob, clipStart, clipEnd);
      if (r === 'abort') throw env.shouldStop() ? STOP : ABORT; // a Stop during the retries is a Stop, not a failure
      if (r === 'toolarge') return { why: 'clip too large for Surasura' };
      return { ok: true, gone: r === 'gone' };
    } finally {
      if (recording) { try { await env.recorder.stop(); } catch (e) { /* ignore */ } }
      try { await P.pause(); } catch (e) { /* ignore */ }
    }
  }

  async function tryLine(job, line, env) {
    try {
      return await recordLine(job, line, env);
    } catch (e) {
      if (e === STOP || e === ABORT || e === END) throw e;
      return { why: 'error: ' + (e && e.message ? e.message : e) };
    }
  }

  // -> {status: 'done'|'stopped'|'aborted'|'ended'|'stuck', recorded, failed:[{n,why}], left?, why?}
  // A failed line never ends the job early: 3 in a row of the player's moods open the episode again (twice at most),
  // and those lines get one more try at the end. A player that still won't play leaves the job 'stuck': no done is
  // posted, so its lines (`left`) stay waiting at Surasura for the next run, never reported failed (its clips become
  // cards once a later run finishes the episode: Surasura makes cards on `done`).
  async function walkJob(job, env, prog) {
    let failed = [];
    let recorded = 0, streak = 0, hard = 0, hardWhy = '', reopens = 0;
    const lines = job.lines;
    const progress = (i, again) => env.onProgress(Object.assign({}, prog, { line: i + 1, lines: lines.length, recorded, failed: failed.length }, again ? { again: true } : {}));
    try {
      for (let i = 0; i < lines.length; i++) {
        if (env.shouldStop()) throw STOP;
        if (!env.streamAlive()) throw END; // window closed / capture ended: do not report the rest as failed
        if (hard >= GIVE_UP_AFTER) {
          failed.push({ n: lines[i].n, why: 'skipped: ' + hardWhy });
          continue;
        }
        if (streak >= GIVE_UP_AFTER) {
          const o = reopens < REOPENS ? await openJob(job, env, true) : { ok: false };
          if (o.fatal) throw END;
          if (!o.ok) return { status: 'stuck', recorded, failed, left: lines.length - i + failed.length, why: 'the player would not play' };
          reopens++;
          streak = 0;
        }
        progress(i);
        const r = await tryLine(job, lines[i], env);
        if (r.ok) { if (!r.gone) recorded++; streak = 0; hard = 0; }
        else {
          failed.push({ n: lines[i].n, why: r.why });
          if (TRANSIENT.test(r.why)) { streak++; hard = 0; } else { hard++; hardWhy = r.why; streak = 0; }
        }
      }
      // one more try for the lines the player's moods failed (bounded: one pass)
      const again = failed.filter((f) => TRANSIENT.test(f.why));
      for (let k = 0; k < again.length; k++) {
        if (env.shouldStop()) throw STOP;
        if (!env.streamAlive()) throw END;
        progress(lines.length - 1, true);
        const r = await tryLine(job, lines.find((l) => l.n === again[k].n), env);
        if (r.ok) {
          if (!r.gone) recorded++;
          failed = failed.filter((f) => f !== again[k]);
        }
      }
    } catch (e) {
      if (e === STOP) return { status: 'stopped', recorded, failed };
      if (e === ABORT) return { status: 'aborted', recorded, failed };
      if (e === END) return { status: 'ended', recorded, failed };
      throw e;
    }
    if (!(await env.api.postDone(job, failed))) return { status: env.shouldStop() ? 'stopped' : 'aborted', recorded, failed };
    return { status: 'done', recorded, failed };
  }

  // Make the tab show this job's video, paused. `fresh`: load the page again even when it shows it (a player that
  // stopped playing). Waits for the site's player too, also when the page already shows the episode: the one click
  // can start a run a second after Ukai's window opened, before Netflix's player answers. -> {ok} | {ok:false, why, fatal?}
  async function openJob(job, env, fresh) {
    const P = env.player;
    const s0 = await P.state().catch(() => ({ ok: false }));
    if (fresh || !(s0.ok && s0.url && s0.url.includes(job.video_id))) await env.navigate(job.url);
    const s = await waitFor(env, async () => {
      const x = await P.state().catch(() => ({ ok: false }));
      return x.ok && x.url.includes(job.video_id) && x.readyState >= 2 && x.apiReady !== false && x;
    }, 45000, 500);
    if (!s) return { ok: false, why: 'the player did not start (profile, sign-in or "still watching" screen?)' };
    if (!env.streamAlive()) {
      await P.pause().catch(() => {}); // the new episode may already be playing (autoplay): quiet it
      return { ok: false, fatal: true, why: 'the capture ended when the page changed' };
    }
    await P.pause();
    const at = await P.state().catch(() => null);
    return { ok: true, was: at && at.ok && typeof at.t === 'number' ? { t: at.t } : null };
  }

  // Put the episode back where it was when Ukai's window opened it (the learner's point, which Netflix resumed at), so
  // *Continue watching* is not left at the last recorded line: seek, play a moment so the site saves it, pause.
  // Best effort: never throws, and a Stop does not skip it.
  async function goBack(env, was) {
    if (!was) return false;
    const P = env.player;
    const env2 = Object.assign({}, env, { shouldStop: () => false });
    try {
      await P.pause();
      await P.seek(was.t);
      await waitFor(env2, async () => {
        const x = await P.state().catch(() => ({ ok: false }));
        return x.ok && !x.seeking && Math.abs(x.t - was.t) <= 3 && x;
      }, 15000);
      await P.play();
      await env.sleep(2000);
      await P.pause();
      return true;
    } catch (e) {
      return false;
    }
  }

  // jobs in the order to walk, in Ukai's own window. -> {status, results:[{job, status, recorded, failed}], message?}
  async function runBatch(jobs, env) {
    return runJobs(jobs, env);
  }

  async function runJobs(jobs, env) {
    const results = [];
    for (let j = 0; j < jobs.length; j++) {
      const job = jobs[j];
      const prog = { jobIndex: j + 1, jobs: jobs.length, title: job.title };
      if (env.shouldStop()) return { status: 'stopped', results };
      if (j > 0 && !env.streamAlive()) return { status: 'ended', results }; // not 45 s of waiting and a failed post per episode
      env.onProgress(Object.assign({}, prog, { line: 0, lines: job.lines.length, recorded: 0, failed: 0, opening: true }));
      let o;
      try { o = await openJob(job, env); } catch (e) { if (e === STOP) return { status: 'stopped', results }; throw e; }
      if (!o.ok) {
        if (o.fatal) return { status: 'needs-click', results, message: `${o.why}. Press Record now again to go on with "${job.title}".` };
        // the episode would not open (a profile or "still watching" screen, a slow player): its lines stay waiting for
        // the next run, never reported failed; the next episode may open
        results.push({ job: job.job, status: 'stuck', recorded: 0, failed: [], left: job.lines.length, why: o.why });
        continue;
      }
      const r = await walkJob(job, env, prog);
      if (r.status !== 'ended') await goBack(env, o.was);
      results.push(Object.assign({ job: job.job, status: r.status, recorded: r.recorded, failed: r.failed }, r.left ? { left: r.left } : {}));
      if (r.status === 'stuck') continue; // its lines wait at Surasura; the next episode may play
      if (r.status !== 'done') return { status: r.status, results };
    }
    return { status: 'done', results };
  }

  const api = { walkJob, openJob, runBatch, goBack, STOP, ABORT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SurasuraWalk = api;
})(typeof self !== 'undefined' ? self : globalThis);
