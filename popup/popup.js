const $ = (id) => document.getElementById(id);
const D = self.SurasuraDelivery;
let tab, st, meta, mining;

const WORDS = {
  added: ['Added to your Surasura library.', 'ok'],
  exists: ['Already in your Surasura library.', 'ok'],
  offline: ['Surasura is not running. Kept here; it will be sent when Surasura starts.', 'bad'],
  busy: ['Surasura is busy. Kept here; it will be sent again soon.', 'bad'],
  badtoken: ['Not connected to Surasura yet. Press Connect above. Kept here until it works.', 'bad'],
};

// false once the extension is reloaded or removed under an open popup (its calls would throw "context invalidated")
const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };

// A message to Ukai's background, given up after `ms`: a background that failed to load answers nothing at all, and a
// button waiting on it would stay pressed for good. -> its answer, or a rejection with words to show.
const RELOAD = 'If this stays, open chrome://extensions, press Reload on Ukai\'s card, and look at its Errors button.';
function toBackground(msg, ms) {
  return D.bounded(chrome.runtime.sendMessage(msg), ms, `Ukai's background did not answer in ${Math.round(ms / 1000)} s`);
}
const bgWhy = (e) => String((e && e.message) || e) + '. ' + RELOAD;

function say(text, cls) {
  const m = $('msg');
  m.hidden = false;
  m.className = cls || '';
  m.textContent = text;
}

async function init() {
  $('opts').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  self.ukaiPair = initPair();
  (async function queueLoop() { // the queue's line follows the background while the popup is open
    if (!alive()) return; // the extension was reloaded under this popup: nothing left to ask
    try {
      let s = null, why = null;
      try { s = await toBackground({ type: 'status' }, 20000); } catch (e) { why = e; }
      // the background not answering is said, never left as a popup where nothing reacts
      $('queue').className = why ? 'bad' : 'muted';
      $('queue').textContent = why ? bgWhy(why)
        : s && s.queued ? `${s.queued} subtitle(s) waiting for Surasura.` : '';
    } catch (e) { /* the next look tries again */ }
    setTimeout(queueLoop, 2000);
  })();
  if (await initYoutube()) return;
  await initSeasonPending(tab);
  try {
    st = await chrome.tabs.sendMessage(tab.id, { type: 'getState' });
  } catch (e) {
    st = null;
  }
  mining = await initMining(tab, st);
  if (!st) {
    $('none').hidden = false;
    const onSite = /:\/\/[^/]*(netflix\.com|disneyplus\.com)\//.test(tab.url || '');
    $('none').textContent = onSite
      ? 'This page was opened before the extension was installed or reloaded, so the extension can\'t read it yet. Reload the page, start the video with subtitles on, then open this again.'
      : 'Open a Netflix or Disney+ watch page, start the video with subtitles on, then open this again.';
    if (onSite) {
      const b = document.createElement('button');
      b.textContent = 'Reload this page';
      b.onclick = () => { chrome.tabs.reload(tab.id); window.close(); };
      $('none').appendChild(document.createElement('br'));
      $('none').appendChild(b);
    }
    return;
  }
  if (!st.videoId) {
    $('none').hidden = false;
    $('none').textContent = 'This is not a watch page. Open a video and start it.';
    return;
  }
  if (!st.tracks.length) {
    $('none').hidden = false;
    $('none').textContent = 'No subtitles seen on this page yet. Turn subtitles on in the player (in the language you study), let it play a few seconds, and reload the page if you turned them on before installing.';
    return;
  }
  $('found').hidden = false;
  for (const t of st.tracks) {
    const o = document.createElement('option');
    o.value = t.key;
    o.textContent = `${t.language || 'unknown language'} – ${t.count} cues`;
    $('track').appendChild(o);
  }
  // the player's own data first (numbers for season / episode), the visible text only as a fallback
  const mm = await chrome.tabs.sendMessage(tab.id, { type: 'getMeta' }).catch(() => null);
  meta = (mm && mm.meta) || null;
  const why = mm && mm.error;
  const i = meta && (meta.title || meta.show) ? meta : st.info || {};
  $('title').value = i.title || st.docTitle || '';
  $('show').value = meta && meta.film ? '' : i.show || '';
  $('season').value = i.season ?? '';
  $('episode').value = i.episode ?? '';
  $('detected').textContent = !meta ? 'Title, season and episode were read from the page text (check them).' + (why ? ' Player data: ' + why : '')
    : meta.film ? 'Detected: a film (no season / episode).'
    : `Detected from the player: ${meta.show || '?'} season ${meta.season ?? '?'} episode ${meta.episode ?? '?'}`;
  if (meta && meta.episodes && meta.episodes.length > 1 && st.site === 'netflix') {
    $('seasonBtn').hidden = false;
    $('seasonBtn').textContent = `Plan the whole season (${meta.episodes.length} episodes, experimental)`;
    $('seasonBtn').onclick = () => startSeason(meta);
  }
  if (!i.title) say('The player has not shown the title yet (move the mouse over the video), so check the title here.');
  $('send').onclick = send;
}

async function send() {
  $('send').disabled = true;
  try {
    const track = st.tracks.find((t) => t.key === $('track').value);
    const { cues } = await chrome.tabs.sendMessage(tab.id, { type: 'getCues', key: track.key });
    // artwork only when Surasura's hello says its cover download is on (offline: none, a late cover is not worth a fetch)
    const hi = await D.hello(fetch);
    const cv = hi && hi.covers === true
      ? await chrome.tabs.sendMessage(tab.id, { type: 'getCover' }).catch(() => null)
      : { cover: null, why: hi ? 'Surasura\'s cover download is off' : 'Surasura did not answer' };
    const payload = D.buildPayload(st, track, cues, {
      title: $('title').value, show: $('show').value, season: $('season').value, episode: $('episode').value,
    }, cv && cv.cover);
    // Surasura may take a while on a long subtitle; a minute with no answer at all is said, and the button comes back.
    // Not "reload": the send may still land (the line below says so when the background itself is gone).
    let r;
    try { r = await toBackground({ type: 'send', payload }, 60000); } catch (e) {
      say('No answer in a minute (' + ((e && e.message) || e) + '). It may still arrive: look in Surasura\'s library before sending again.', 'bad');
      $('send').disabled = false;
      return;
    }
    if (r.status === 'rejected') say('Surasura did not accept it: ' + r.why, 'bad');
    else if (r.status === 'error') say('Something went wrong: ' + r.why, 'bad');
    else if (r.status === 'badtoken' && !r.queueFull) {
      self.ukaiPair.need();
      say(WORDS.badtoken[0], 'bad');
    } else if (r.queueFull) {
      say('Surasura did not answer and the waiting list here is full, so this subtitle was NOT kept. Start Surasura and send it again.', 'bad');
    } else {
      const [text, cls] = WORDS[r.status];
      say(`${text}\n(${payload.title}, ${payload.language}, ${cues.length} cues)` + (payload.cover ? '\nCover sent.' : '\nNo cover: ' + ((cv && cv.why) || 'unknown')), cls);
    }
  } catch (e) {
    say('Something went wrong: ' + e, 'bad');
  }
  $('send').disabled = false;
}

// probe:start
$('probe').onclick = () => runProbe(tab, $('probeOut'), $('probe'));
// probe:end
init();

async function startSeason(m) {
  const lang = st.tracks.find((t) => t.key === $('track').value).language;
  // Netflix plays one video at a time: the walk runs in a window of Ukai's own AFTER the player here is left. On this
  // press Ukai presses the player's own back arrow in this tab (no reload), then shows Start here.
  await chrome.storage.session.set({ season: { show: m.show, language: lang, episodes: m.episodes } });
  const planned = 'Season walk planned (' + m.episodes.length + ' episodes, ' + (lang || '?') + '). ';
  const L = self.SurasuraLeave;
  const own = Object.keys((await chrome.storage.session.get('own').catch(() => ({}))).own || {}).map(Number);
  const mine = self.SurasuraHosts.watchTabs([tab], own); // never Ukai's own window: only his tab is left
  let lv = { ok: false, why: '' };
  if (mine.length) {
    $('seasonBtn').disabled = true;
    say(planned + 'Leaving this video (the player\'s own back arrow)…');
    lv = await L.leavePlayers(mine, L.chromeEnv(chrome, self.SurasuraHosts));
    $('seasonBtn').disabled = false;
  }
  if (!lv.ok) {
    say(planned + (lv.why ? 'Ukai could not leave this video for you (' + lv.why + '): go' : 'Now go') + ' back to the browse page, open Ukai again and press "Start the season walk". Ukai uses a window of its own and never this tab.');
    return;
  }
  $('found').hidden = true;
  say(planned + 'Ukai left the video for you. Press "Start the season walk" above. Ukai uses a window of its own and never this tab.', 'ok');
  await initSeasonPending(tab);
}

// YouTube: only hands links to Surasura (POST /v1/youtube); nothing is recorded there.
async function initYoutube() {
  const l = self.SurasuraYoutube.parse(tab.url || '');
  if (!l.video && !l.playlist) return false;
  const box = $('yt');
  box.hidden = false;
  const btn = (text, urls) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.onclick = async () => {
      b.disabled = true;
      const { token } = await chrome.storage.local.get('token');
      const r = await D.postYoutube(token, urls, fetch);
      // "any more" only for a token Surasura refused (a 401 writes lostToken first); before any pairing: not yet
      const lost = r.status === 'badtoken' && !!(await chrome.storage.local.get('lostToken')).lostToken;
      const words = {
        ok: ['Sent to Surasura. It reads the ' + (urls[0].includes('/playlist') ? 'playlist' : 'video') +
          ' in the background; the videos arrive in New arrivals when it is done (a playlist can take a few minutes).', 'ok'],
        // a second press while the first run goes on: Surasura answers 409, shown as `refused`
        refused: ['Surasura says: ' + r.why, 'bad'],
        offline: ['Surasura is not running.', 'bad'],
        busy: ['Surasura is busy. Try again in a moment.', 'bad'],
        badtoken: [lost ? "Surasura doesn't know this extension any more. Press Connect." : 'Not connected to Surasura yet. Press Connect.', 'bad'],
        rejected: ['Surasura did not accept it: ' + r.why, 'bad'],
      }[r.status];
      if (r.status === 'badtoken') self.ukaiPair.need();
      say(words[0], words[1]);
      b.disabled = false;
    };
    box.appendChild(b);
  };
  if (l.video) btn('Send this video to Surasura', [l.video]);
  if (l.playlist) btn('Send the whole playlist', [l.playlist]);
  return true;
}
