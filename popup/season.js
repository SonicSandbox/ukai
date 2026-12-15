// Season walk (experimental, Netflix): chosen in the learner's episode, started once the learner has left the
// player, and run in a window of Ukai's own (never the learner's tab). It needs no capture, only the subtitle text.
async function initSeasonPending(tab) {
  const box = document.getElementById('seasonPending');
  const H = self.SurasuraHosts;
  const { season } = await chrome.storage.session.get('season').catch(() => ({}));
  if (!season) return;
  const el = (tag, text, props) => Object.assign(document.createElement(tag), { textContent: text || '' }, props || {});
  const msg = el('div', '');
  const clear = async () => { await chrome.storage.session.remove('season'); box.hidden = true; };

  const Q = self.UkaiHint;
  const start = el('button', 'Start');
  start.onclick = async () => {
    const own = Object.keys((await chrome.storage.session.get('own').catch(() => ({}))).own || {}).map(Number);
    const open = H.watchTabs(await chrome.tabs.query({ url: ['*://*.netflix.com/*', '*://*.disneyplus.com/*'] }), own);
    start.disabled = true;
    if (open.length) {
      // his press: Ukai presses the player's own back arrow in his tab (no reload), then goes on
      msg.className = '';
      msg.replaceChildren(Q.line('↩ Leaving your video…', 'Ukai presses the player\'s own back arrow (no reload).'));
      const lv = await self.SurasuraLeave.leavePlayers(open, self.SurasuraLeave.chromeEnv(chrome, H));
      if (!lv.ok) {
        msg.className = 'bad';
        msg.replaceChildren(Q.line('⚠ Go back to the browse page first', 'Ukai couldn\'t leave your video (' + lv.why + '). Netflix plays one video at a time: go back from the player, then press Start again.'));
        start.disabled = false;
        return;
      }
    }
    const url = 'https://www.netflix.com/watch/' + season.episodes[0].id;
    const { token } = await chrome.storage.local.get('token');
    // one message: the background opens the window AND starts the walk (the popup closes when the window takes focus)
    let r;
    try {
      r = await toBackground({ type: 'startSeasonOwn', url, token, episodes: season.episodes, language: season.language }, 30000);
    } catch (e) { r = { ok: false, why: bgWhy(e) }; }
    if (!r || !r.ok) { msg.className = 'bad'; msg.replaceChildren(Q.line('✗ Couldn\'t start', (r && r.why) || 'no answer')); start.disabled = false; return; }
    await clear();
  };
  const cancel = el('button', 'Cancel');
  cancel.onclick = clear;

  box.replaceChildren(Q.line(`📺 Season walk · ${season.episodes.length} episodes · ${season.language || '?'} · β`,
    `${season.show || 'The show'}. Experimental: Ukai opens a window of its own and plays each episode muted for about 20–30 seconds ` +
    `to collect its subtitles (about ${Math.ceil(season.episodes.length * 25 / 60)} minutes). Never your own tab.`),
  msg, start, cancel);
  box.hidden = false;
}
