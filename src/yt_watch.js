// YouTube watch pages, in Ukai's own world: the video on the page, from the page's own data (src/sites/youtube_page.js)
// -> `ytOpened` to the background (its audio, for Add YouTube videos I open). Only for a video the background follows
// (it answered `added` / `followed`): the seconds it plays (no ad, not paused) -> `ytPlayed` every few seconds, at a
// pause, at its end, and a word every HERE_MS while the page still shows it (paused, or in YouTube's miniplayer while he
// browses); leaving it -> `ytLeft` (the background's report, src/yt_auto.js sweep). Seconds played before the
// background's answer are kept and handed over with it. Nothing is put on YouTube's page.
(function () {
  const Y = self.UkaiYtAuto;
  const HERE_MS = 20000;
  const idOf = () => {
    try {
      const u = new URL(location.href);
      const v = u.pathname === '/watch' ? u.searchParams.get('v') : null;
      return v && /^[\w-]{11}$/.test(v) ? v : null;
    } catch (e) { return null; }
  };
  // YouTube's miniplayer: the video plays on in a corner while he browses (the address is no longer the video's)
  const mini = () => !!document.querySelector('ytd-app[miniplayer-is-active]');
  // a message to the background -> its answer, or null; never throws (the extension reloaded: this page is cut off)
  const ask = (m) => { try { return chrome.runtime.sendMessage(m).catch(() => null); } catch (e) { return Promise.resolve(null); } };

  let video = null, c = null, ended = false, wasPlaying = false, seen = false, follow = null, lastTold = 0;
  const player = () => document.querySelector('#movie_player video.html5-main-video') || document.querySelector('#movie_player video');
  const adShowing = () => !!document.querySelector('#movie_player.ad-showing');

  // what it owes, to the background: only for a video it follows (`force`: a pause, the end, leaving)
  function hand(force) {
    if (!video || follow !== true) return;
    const now = Date.now();
    const s = c.take(now, force);
    if (s > 0 || (force && ended) || now - lastTold >= HERE_MS) { // (nothing owed: only the end, or a word now and then)
      lastTold = now;
      ask({ type: 'ytPlayed', video, seconds: s, ended });
    }
  }
  function leave() {
    if (!video || follow !== true) return;
    hand(true);
    ask({ type: 'ytLeft', video });
  }
  // the video the page shows now (the miniplayer keeps the last one); a change starts afresh
  function sync() {
    const id = idOf() || (video && mini() ? video : null);
    if (id === video) return;
    leave();
    video = id;
    c = Y.clock();
    ended = false;
    wasPlaying = false;
    seen = false;
    follow = null;
    lastTold = Date.now();
  }

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (ev.source !== window || !d || d.ukai !== 'yt-page') return;
    sync();
    if (!video || d.video !== video || follow !== null) return; // only the video this page shows now, once
    follow = false; // until the background answers
    const v = video;
    ask({ type: 'ytOpened', video: v, audio: d.audio === 'ja' || d.audio === 'other' ? d.audio : null }).then((r) => {
      if (v !== video) return;
      follow = !!r && (r.did === 'added' || r.did === 'followed');
      if (follow) hand(true); // the seconds played meanwhile
    });
  });

  function step() {
    sync();
    if (!video) return;
    const v = player();
    const ad = adShowing();
    const playing = !!v && !v.paused && !v.ended && !ad;
    if (playing) seen = true;
    c.step(Date.now(), playing);
    // its end: only once this video has played here (the player may still say "ended" from the last one a moment)
    if (v && v.ended && !ad && seen) ended = true;
    hand(wasPlaying && !playing);
    wasPlaying = playing;
  }
  sync();
  setInterval(step, 1000);
  // the end of the video itself (media events don't bubble: caught on the way down)
  document.addEventListener('ended', (ev) => {
    if (ev.target === player() && !adShowing() && video && seen) { ended = true; hand(true); }
  }, true);
  window.addEventListener('pagehide', leave);
})();
