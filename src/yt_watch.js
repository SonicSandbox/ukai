// YouTube watch pages, in Ukai's own world: the video on the page, from the page's own data (src/sites/youtube_page.js)
// -> `ytOpened` to the background (its audio, for Add YouTube videos I open); the seconds it plays (no ad, not paused)
// -> `ytPlayed` every few seconds and at a pause, its end or leaving; leaving it -> `ytLeft` (the background's report,
// src/yt_auto.js sweep). Nothing is put on YouTube's page.
(function () {
  const Y = self.UkaiYtAuto;
  const idOf = () => {
    try {
      const u = new URL(location.href);
      const v = u.pathname === '/watch' ? u.searchParams.get('v') : null;
      return v && /^[\w-]{11}$/.test(v) ? v : null;
    } catch (e) { return null; }
  };
  // a message to the background; never throws (the extension reloaded: this page's script is cut off)
  const tell = (m) => { try { chrome.runtime.sendMessage(m).catch(() => {}); } catch (e) { /* cut off */ } };

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (ev.source !== window || !d || d.ukai !== 'yt-page') return;
    if (d.video !== idOf()) return; // only the video this page shows now
    tell({ type: 'ytOpened', video: d.video, audio: d.audio === 'ja' || d.audio === 'other' ? d.audio : null });
  });

  let video = idOf(), c = Y.clock(), ended = false, wasPlaying = false;
  const player = () => document.querySelector('#movie_player video.html5-main-video') || document.querySelector('#movie_player video');
  const adShowing = () => !!document.querySelector('#movie_player.ad-showing');

  function hand(force) {
    if (!video) return;
    const s = c.take(Date.now(), force);
    if (s > 0 || (force && ended)) tell({ type: 'ytPlayed', video, seconds: s, ended });
  }
  function leave() {
    if (!video) return;
    hand(true);
    tell({ type: 'ytLeft', video });
  }

  function step() {
    const id = idOf();
    if (id !== video) { // YouTube moved to another video (or off a video) in this page
      leave();
      video = id;
      c = Y.clock();
      ended = false;
      wasPlaying = false;
    }
    if (!video) return;
    const v = player();
    const ad = adShowing();
    const playing = !!v && !v.paused && !v.ended && !ad;
    c.step(Date.now(), playing);
    if (v && v.ended && !ad && !ended) ended = true;
    hand((wasPlaying && !playing) || false);
    wasPlaying = playing;
  }
  setInterval(step, 1000);
  // the end of the video itself (media events don't bubble: caught on the way down)
  document.addEventListener('ended', (ev) => {
    if (ev.target === player() && !adShowing() && video) { ended = true; hand(true); }
  }, true);
  window.addEventListener('pagehide', leave);
})();
