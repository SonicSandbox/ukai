// Netflix, PAGE world: seek/play/pause through the player's own API (setting video.currentTime directly breaks it).
// Based on public knowledge of the web player (netflix.appContext...videoPlayer); not verified on a live account.
(() => {
  // the console switch, inside this closure: a page can neither read nor set it. tools/pack.js writes false here in
  // the store zip.
  const DEBUG = true;
  function player() {
    const vp = window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
    const ids = vp.getAllPlayerSessionIds();
    if (!ids.length) throw new Error('netflix: no player session');
    return vp.getVideoPlayerBySessionId(ids[ids.length - 1]);
  }
  window.__surasuraPlayer = {
    seek(t) { player().seek(Math.round(t * 1000)); },
    play() { player().play(); },
    pause() { player().pause(); },
    meta() {
      const id = (location.pathname.match(/\/watch\/(\d+)/) || [])[1];
      const ps = window.netflix.appContext.state.playerApp.getState();
      const vm = ps && ps.videoPlayer && ps.videoPlayer.videoMetadata;
      if (!vm) throw new Error('no videoMetadata; videoPlayer keys: ' + Object.keys((ps && ps.videoPlayer) || {}).join(','));
      const m = id ? self.SurasuraMeta.netflixMeta(vm, id) : null;
      if (!m) {
        const e = vm[id] || {};
        const keys = (o) => (o && typeof o === 'object' ? Object.keys(o).slice(0, 15).join(',') : typeof o);
        throw new Error('entry has no video data; entry keys: ' + keys(e) + '; _metadata keys: ' + keys(e._metadata) + '; video keys: ' + keys(e._metadata && e._metadata.video));
      }
      return m;
    },
    ready() { try { player(); return true; } catch (e) { return false; } },
    blocker() {
      return document.querySelector('[data-uia="interrupt-autoplay-paused"]') ? 'are-you-still-watching' : null;
    },
    // The player's own back arrow, pressed (only on the learner's press in the popup: src/leave.js). Its controls are
    // in the page only while they show, so a mouse move over the video wakes them first. -> {ok} | {ok:false, why}
    async leave() {
      const find = () => {
        const e = document.querySelector('[data-uia="control-nav-back"], [data-uia="nfplayer-exit"]');
        return e && (e.matches('button') ? e : e.querySelector('button') || e);
      };
      let b = find();
      for (let i = 0; !b && i < 20; i++) {
        const v = document.querySelector('video');
        const r = v ? v.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
        const at = { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
        (v || document.body).dispatchEvent(new MouseEvent('mousemove', at));
        await new Promise((res) => setTimeout(res, 100));
        b = find();
      }
      if (!b) return { ok: false, why: 'Netflix\'s back arrow was not found' };
      b.click();
      return { ok: true };
    },
  };
  DEBUG && console.log('[surasura] netflix page player ready');
})();
