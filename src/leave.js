// Leave the player for him: on his press (Record now, Plan the whole season, Start the season walk) while one of his
// tabs still holds a Netflix player, Ukai presses the site's own back arrow in that tab (a route change inside the
// page, no reload: his place in the menu is kept) and waits for the player to be gone. Only on his press, never on its
// own (Record by itself never uses it). Pure logic over an `env`; the popup supplies the real one.
//
// env = {press(tabId) -> {ok, why?}, stillPlayer(tabId) -> bool, sleep(ms), now() -> ms}
(function (root) {
  const GONE_MS = 10000; // the player has this long to go after the press
  const SETTLE_MS = 1500; // then a moment for the site to let the video go, before Ukai's window asks for one

  const onNetflix = (url) => {
    try { const h = new URL(String(url)).hostname.toLowerCase(); return h === 'netflix.com' || h.endsWith('.netflix.com'); } catch (e) { return false; }
  };

  // tabs: his tabs holding a player. -> {ok: true} | {ok: false, why}
  async function leavePlayers(tabs, env) {
    // all or nothing: his Netflix video is not left for a Disney+ one that would stay anyway
    if (!tabs.every((t) => onNetflix(t.url))) return { ok: false, why: 'Ukai can press the back arrow only on Netflix, not on Disney+' };
    for (const t of tabs) {
      let r;
      try { r = await env.press(t.id); } catch (e) { r = { ok: false, why: String((e && e.message) || e) }; }
      if (!r || !r.ok) return { ok: false, why: (r && r.why) || 'no answer from the page' };
      const t0 = env.now();
      for (;;) {
        if (!(await env.stillPlayer(t.id))) break;
        if (env.now() - t0 > GONE_MS) return { ok: false, why: 'the player did not close' };
        await env.sleep(250);
      }
    }
    if (tabs.length) await env.sleep(SETTLE_MS);
    return { ok: true };
  }

  // the popup's env: the press goes to the tab's page (src/bridge.js op `leave`), the address says when it has gone
  function chromeEnv(chrome, H) {
    return {
      press: async (tabId) => {
        // a page opened before Ukai was installed or reloaded has no content script to answer
        const r = await chrome.tabs.sendMessage(tabId, { type: 'player', op: 'leave' }).catch(() => null);
        if (!r) return { ok: false, why: 'no answer from the page' };
        if (r.error) return { ok: false, why: r.error };
        return r.result || { ok: false, why: 'no answer from the page' };
      },
      stillPlayer: async (tabId) => {
        try { return H.isWatchUrl((await chrome.tabs.get(tabId)).url); } catch (e) { return false; } // closed: gone too
      },
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: () => Date.now(),
    };
  }

  const api = { leavePlayers, chromeEnv, GONE_MS, SETTLE_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SurasuraLeave = api;
})(typeof self !== 'undefined' ? self : globalThis);
