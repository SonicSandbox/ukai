// Add YouTube videos I open (an option, off by default; CONTRACT.md v5): a YouTube video he opens whose audio YouTube's
// own page data says is Japanese goes to Surasura as `POST /v1/youtube` with `"auto": true` (Surasura's transcript
// downloader, behind its own switch and risk tick). When he leaves it, Ukai reports once how long he watched it
// (`POST /v1/youtube/watched`): Surasura takes a short watch out again (its 2-minute rule), and "ended" is its
// watched-to-the-end. Pure logic: the page's summary and the audio rule (both worlds of the content script), the watch
// clock (the content script), the background's decisions over an `env` (fakeable in tests; src/background.js supplies
// the real one).
//
// env = {
//   now() -> ms,
//   get(key), set(key, value)     // local storage: 'ytAuto' {video: {at, seconds, ended, state, seenAt, left, triedAt}},
//                                 // 'ytSkip' {video: until}
//   on() -> bool                  // the option as it holds (Ukai's box, or Surasura's say: hello's youtube_add)
//   token() -> string|null
//   library(video) -> {contract, language, in} | null   // Surasura's hello (its contract) and the episode line's
//                                 // figures for the video (the open library's language; already in it). null: not answering
//   add(token, url) -> {status: 'ok', queued, removed} | {status: 'refused'|'busy'|'offline'|'badtoken'|'rejected'}
//   report(token, body) -> {status: 'ok'|'busy'|'offline'|'badtoken'|'rejected'}
//   showing() -> Set of the video ids a YouTube tab shows now
//   locked(fn) -> fn's result, run while nothing else changes 'ytAuto' / 'ytSkip'
// }
(function (root) {
  const MIN = 60 * 1000;
  const STEP_MS = 2000; // the clock never counts more than this for one step (a sleeping tab, a stalled timer)
  const SEND_MS = 5000; // the content script hands its seconds over this often while playing
  const MAX_DELTA = 60; // seconds: one hand-over counts at most this much
  const SKIP_MS = 24 * 60 * MIN; // a video Surasura said no to (removed by him, refused) is not asked again for a day
  const KEEP_MS = 24 * 60 * MIN; // a report Surasura never took is given up a day after he last watched
  const QUIET_MS = 45 * 1000; // no word from its page this long and no tab on it: he left (a tab closed unheard)
  const RETRY_MS = 50 * 1000; // a report Surasura was busy for (or not running) is sent again after this long
  const ADDING_MS = 10 * MIN; // an add that never answered (the worker stopped mid-ask) is forgotten after this long
  const KEPT = 200; // videos followed at most (the oldest go first)
  const ID = /^[\w-]{11}$/;
  const AUDIO_JA = /^ja([.-]|$)/i;

  // The player response -> the few facts the audio rule reads, or null when it isn't `video`'s (YouTube's page swaps
  // videos without a new page: a response may still be the last one's). {video, live, asr: [lang], audio: [{id, def}]}
  function summary(pr, video) {
    const d = pr && pr.videoDetails;
    if (!d || d.videoId !== video) return null;
    const tracks = (((pr.captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks) || [];
    const formats = ((pr.streamingData || {}).adaptiveFormats) || [];
    const audio = [];
    for (const f of Array.isArray(formats) ? formats : []) {
      const a = f && f.audioTrack;
      if (a && typeof a.id === 'string' && !audio.some((x) => x.id === a.id)) audio.push({ id: a.id, def: !!a.audioIsDefault });
    }
    return {
      video,
      live: d.isLive === true,
      asr: (Array.isArray(tracks) ? tracks : []).filter((t) => t && t.kind === 'asr' && typeof t.languageCode === 'string').map((t) => t.languageCode),
      audio,
    };
  }

  // Y1: 'ja' when YouTube's speech recognition heard Japanese (its auto-caption track) or the default audio track is
  // Japanese; Japanese subtitles alone never count. 'other' when YouTube names another language; null with no signal
  // at all, or a stream live now (no transcript yet).
  function audioOf(s) {
    if (!s || s.live) return null;
    if (s.asr.some((l) => AUDIO_JA.test(l))) return 'ja';
    const def = s.audio.find((a) => a.def);
    if (def && AUDIO_JA.test(def.id)) return 'ja';
    return s.asr.length || s.audio.length ? 'other' : null;
  }

  // The watch clock (the content script, one per page): the seconds a video played, not paused, no ad showing.
  function clock() {
    let last = null, owed = 0, sent = null;
    return {
      // one look (about once a second): `playing` while the video plays its own picture (no ad)
      step(now, playing) {
        if (playing && last !== null) owed += Math.min(Math.max(now - last, 0), STEP_MS) / 1000;
        last = playing ? now : null;
        if (sent === null) sent = now;
      },
      // the seconds to hand over now (`force`: a pause, the end, leaving), else 0
      take(now, force) {
        if (!force && (sent === null || now - sent < SEND_MS)) return 0;
        sent = now;
        const s = Math.round(owed * 10) / 10;
        owed = 0;
        return s;
      },
    };
  }

  const okVideo = (v) => typeof v === 'string' && ID.test(v);
  const watchUrl = (v) => 'https://www.youtube.com/watch?v=' + v;

  // the followed videos, newest last, at most KEPT; adds that never answered dropped
  function trim(all, now) {
    const out = {};
    const keys = Object.keys(all || {}).filter((v) => {
      const e = all[v];
      return e && !(e.state === 'adding' && now - e.at > ADDING_MS);
    }).sort((a, b) => all[a].at - all[b].at).slice(-KEPT);
    for (const k of keys) out[k] = all[k];
    return out;
  }

  // A YouTube tab opened `video` (its audio as audioOf says). -> what it did: 'off' | 'not-ja' | 'followed' | 'skipped'
  // | 'unpaired' | 'old' (a Surasura before contract 5) | 'not-ja-library' | 'in' | 'added' | 'removed' | 'refused' |
  // 'later' (Surasura not answering or busy: the next open asks again) | 'failed'
  async function opened(env, video, audio) {
    if (!okVideo(video)) return 'failed';
    if (!(await env.on())) return 'off';
    if (audio !== 'ja') return 'not-ja';
    const token = await env.token();
    if (!token) return 'unpaired';
    const first = await env.locked(async () => {
      const now = env.now();
      const all = (await env.get('ytAuto')) || {};
      if (all[video]) return 'followed'; // added already, or being added: one ask per video
      const skip = (await env.get('ytSkip')) || {};
      if (skip[video] && now < skip[video]) return 'skipped';
      return 'ask';
    });
    if (first !== 'ask') return first;
    const lib = await env.library(video);
    if (!lib) return 'later';
    if (!(lib.contract >= 5)) return 'old'; // it would take the link as his own Send, and never hear the watch
    if (lib.language !== 'ja') return 'not-ja-library'; // never a Japanese video into another language's library
    if (lib.in) return 'in';
    // followed from now on (the seconds he plays meanwhile count), unless another open took it meanwhile
    const claimed = await env.locked(async () => {
      const all = (await env.get('ytAuto')) || {};
      if (all[video]) return false;
      all[video] = { at: env.now(), seconds: 0, ended: false, state: 'adding' };
      await env.set('ytAuto', trim(all, env.now()));
      return true;
    });
    if (!claimed) return 'followed';
    const r = await env.add(token, watchUrl(video));
    return env.locked(async () => {
      const all = (await env.get('ytAuto')) || {};
      const added = r.status === 'ok' && r.queued > 0;
      if (added && all[video]) all[video] = Object.assign({}, all[video], { state: 'added' });
      else delete all[video];
      await env.set('ytAuto', trim(all, env.now()));
      // Surasura said no to this video (in his Removed; the downloader off, its tick not given, the link already
      // running): not asked again for a day. Not answering / busy: nothing kept, the next open asks again.
      if ((r.status === 'ok' && !added) || r.status === 'refused' || r.status === 'rejected') {
        const skip = (await env.get('ytSkip')) || {};
        const now = env.now();
        for (const k of Object.keys(skip)) if (skip[k] <= now) delete skip[k];
        skip[video] = now + SKIP_MS;
        await env.set('ytSkip', skip);
      }
      if (added) return 'added';
      if (r.status === 'ok') return r.removed ? 'removed' : 'in';
      if (r.status === 'refused') return 'refused';
      if (r.status === 'busy' || r.status === 'offline' || r.status === 'badtoken') return 'later';
      return 'failed';
    });
  }

  // The content script's seconds for `video` (and whether it played to its end): counted only for a video Ukai added.
  // Each word from its page (also 0 s: the page still shows it, paused or in YouTube's miniplayer) keeps it from being
  // reported (`seenAt`), and takes back a leave (`left`: he came back to it).
  async function played(env, video, seconds, ended) {
    if (!okVideo(video) || typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return false;
    return env.locked(async () => {
      const all = (await env.get('ytAuto')) || {};
      const e = all[video];
      if (!e) return false;
      all[video] = Object.assign({}, e, {
        seconds: Math.round((e.seconds + Math.min(seconds, MAX_DELTA)) * 10) / 10,
        ended: e.ended || ended === true,
        seenAt: env.now(),
        left: false,
      });
      await env.set('ytAuto', all);
      return true;
    });
  }

  // its page says he left it (another video, a page with no video and no miniplayer, the page closed)
  async function left(env, video) {
    if (!okVideo(video)) return false;
    return env.locked(async () => {
      const all = (await env.get('ytAuto')) || {};
      if (!all[video]) return false;
      all[video] = Object.assign({}, all[video], { left: true });
      await env.set('ytAuto', all);
      return true;
    });
  }

  // Each video Ukai added that he left: its one report. Left = no tab's address shows it, and its page said so (`left`)
  // or has said nothing for QUIET_MS (a tab closed unheard; a page still showing it, paused or in the miniplayer, speaks
  // every few seconds). Surasura took it -> forgotten (opened again later, it is in Surasura, or in its Removed: never
  // added twice); not answering, busy (its transcript still coming) or the pairing lost -> kept, sent again after
  // RETRY_MS (never on each tab's move), a day at most; a report it can't take (an older Surasura, a bad body) ->
  // forgotten. A tab query that fails reports nothing. `sending`: the videos being reported now (one report at a time).
  // -> {sent: [video], kept: [video]}
  const sending = new Set();
  async function sweep(env) {
    const added = await env.locked(async () => {
      const now = env.now();
      const all = (await env.get('ytAuto')) || {};
      let changed = false;
      for (const v of Object.keys(all)) {
        if (now - (all[v].seenAt || all[v].at) > KEEP_MS) { delete all[v]; changed = true; }
      }
      const kept = trim(all, now);
      if (changed || Object.keys(kept).length !== Object.keys(all).length) await env.set('ytAuto', kept);
      return Object.keys(kept).filter((v) => {
        const e = kept[v];
        return e.state === 'added' && !sending.has(v) && (e.left || now - (e.seenAt || e.at) > QUIET_MS) &&
          !(e.triedAt && now - e.triedAt < RETRY_MS);
      }).map((v) => [v, kept[v]]);
    });
    const out = { sent: [], kept: [] };
    if (!added.length) return out; // (nothing followed: no tab is looked at)
    const showing = await env.showing();
    const due = added.filter(([v]) => !showing.has(v) && !sending.has(v));
    if (!due.length) return out;
    for (const [v] of due) sending.add(v); // (before anything is awaited: a sweep beside this one skips them)
    try {
      const token = await env.token();
      for (const [v] of due) {
        // its seconds as they stand now (a last hand-over may have landed since it was picked)
        const e = await env.locked(async () => ((await env.get('ytAuto')) || {})[v]);
        if (!e) continue;
        const r = token ? await env.report(token, { schema: 1, video: v, seconds: e.seconds, ended: !!e.ended }) : { status: 'badtoken' };
        const drop = r.status === 'ok' || r.status === 'rejected';
        await env.locked(async () => {
          const all = (await env.get('ytAuto')) || {};
          if (!all[v]) return;
          if (drop) delete all[v];
          else all[v] = Object.assign({}, all[v], { triedAt: env.now() });
          await env.set('ytAuto', all);
        });
        (drop ? out.sent : out.kept).push(v);
      }
    } finally {
      for (const [v] of due) sending.delete(v);
    }
    return out;
  }

  const api = { summary, audioOf, clock, opened, played, left, sweep, watchUrl, STEP_MS, SEND_MS, MAX_DELTA, SKIP_MS, KEEP_MS,
    QUIET_MS, RETRY_MS, ADDING_MS, KEPT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.UkaiYtAuto = Object.freeze(api); // (on YouTube's own page too: never changed from there)
})(typeof self !== 'undefined' ? self : globalThis);
