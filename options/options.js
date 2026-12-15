const el = (id) => document.getElementById(id);
const Q = self.UkaiHint;
async function show() {
  const { token } = await chrome.storage.local.get('token');
  el('state').replaceChildren(...(token
    ? [document.createTextNode('🔗 Connected'), Q.mark('The key Surasura gave is kept only in this browser and sent only to Surasura on this computer (127.0.0.1).')]
    : [document.createTextNode('Not connected'), Q.mark('Open Ukai and press Connect, then Allow in Surasura.')]));
  el('forget').hidden = !token;
}
el('forget').onclick = async () => {
  await chrome.storage.local.remove('token');
  el('msg').replaceChildren(document.createTextNode('Disconnected here'), Q.mark('Surasura keeps its side until you press Forget Ukai there.'));
  show();
};
// Record by itself: Ukai's own tick (off unless ticked), unless Surasura's Settings say on or off (hello's auto_record,
// kept as `surasuraAuto`): then the box shows Surasura's say and can't be changed here.
const WHAT = 'When Surasura waits for clips, Ukai opens its own window, never while you watch a video. One click on Ukai\'s icon there records them all.';
async function showAuto() {
  const { autoRecord, surasuraAuto } = await chrome.storage.local.get(['autoRecord', 'surasuraAuto']);
  const fromSurasura = typeof surasuraAuto === 'boolean';
  el('autoRecord').checked = fromSurasura ? surasuraAuto : !!autoRecord; // as src/auto.js's on()
  el('autoRecord').disabled = fromSurasura;
  const parts = [document.createTextNode('🎬 Record by itself'), Q.mark(WHAT)];
  if (fromSurasura) {
    const tag = Object.assign(document.createElement('span'), { className: 'tag', textContent: 'set in Surasura' });
    tag.dataset.hint = 'Change it in Surasura: Settings, the Ukai row.';
    tag.tabIndex = 0; // its line reachable by keyboard too
    parts.push(tag);
  }
  el('autoLabel').replaceChildren(...parts);
}
// Ticking it again starts afresh: no back-off left from earlier windows.
el('autoRecord').onchange = async () => {
  await chrome.storage.local.set({ autoRecord: el('autoRecord').checked });
  await chrome.storage.local.remove('autoBackoff');
};
// The % on Ukai's icon (the episode line's, src/stats.js): on unless turned off here.
const BADGE = 'On a Netflix, Disney+ or YouTube video in Surasura: its % known, in Surasura\'s colours.';
async function showBadge() {
  el('badge').checked = self.UkaiStats.badgeOn(await chrome.storage.local.get('badge'));
  el('badgeLabel').replaceChildren(document.createTextNode('% known on Ukai\'s icon'), Q.mark(BADGE));
}
el('badge').onchange = () => chrome.storage.local.set({ badge: el('badge').checked });
chrome.storage.onChanged.addListener((ch) => {
  if ('badge' in ch) showBadge();
  if ('token' in ch) show(); // paired, or a 401 removed it
  if ('autoRecord' in ch || 'surasuraAuto' in ch) showAuto();
});
// The run log (src/background.js runLog): what the last runs did, as plain lines, to paste to whoever helps
const LOG_WHAT = 'What Ukai\'s last recordings did, step by step: each line\'s start, stop and reason, and each address change of the tab. Paste it to whoever helps. Episode ids and Netflix / Disney+ paths only; never your other sites.';
function logText(entries, version) {
  const two = (n, w) => String(n).padStart(w || 2, '0');
  const when = (t) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${two(d.getMilliseconds(), 3)}`; };
  const rest = (e) => Object.keys(e).filter((k) => !['t', 'src', 'ev'].includes(k) && e[k] !== undefined)
    .map((k) => `${k}=${typeof e[k] === 'object' ? JSON.stringify(e[k]) : e[k]}`).join(' ');
  return [`Ukai ${version} run log, copied ${when(Date.now())}, ${entries.length} entries`]
    .concat(entries.map((e) => `${when(e.t)} ${e.src} ${e.ev} ${rest(e)}`.trimEnd())).join('\n');
}
el('copyLog').after(Q.mark(LOG_WHAT));
el('copyLog').onclick = async () => {
  const { runLog } = await chrome.storage.local.get('runLog');
  // in time order: the recorder's entries keep their own time and may land a moment after the background's
  const entries = (Array.isArray(runLog) ? runLog : []).slice().sort((a, b) => (a.t || 0) - (b.t || 0));
  if (!entries.length) return void el('logMsg').replaceChildren(document.createTextNode('No run yet'));
  try {
    await navigator.clipboard.writeText(logText(entries, chrome.runtime.getManifest().version));
    el('logMsg').replaceChildren(document.createTextNode(`✓ Copied (${entries.length} lines)`));
  } catch (e) {
    el('logMsg').replaceChildren(document.createTextNode('✗ Couldn\'t copy'), Q.mark(String((e && e.message) || e)));
  }
};
show();
showBadge();
showAuto();
self.SurasuraDelivery.hello(fetch).catch(() => null); // Surasura's say, fresh (the change above redraws the box)
