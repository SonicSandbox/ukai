const $ = (id) => document.getElementById(id);
const D = self.SurasuraDelivery;
let tab, st, meta, mining;

const Q = self.UkaiHint;
// [words, class, the ? line]
const WORDS = {
  added: ['✓ Added to Surasura', 'ok'],
  exists: ['✓ Already in Surasura', 'ok'],
  offline: ['⏳ Surasura isn\'t running: kept here', 'bad', 'Sent by itself when Surasura starts.'],
  busy: ['⏳ Surasura is busy: kept here', 'bad', 'Sent again by itself in a moment.'],
  badtoken: ['🔗 Not connected: press Connect above', 'bad', 'Kept here until Ukai is connected.'],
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

// the message under the form: short words, the details behind a ?
function say(text, cls, hint) {
  const m = $('msg');
  m.hidden = false;
  m.className = cls || '';
  m.replaceChildren(Q.line(text, hint));
}

// The episode line (CONTRACT.md v4): Surasura's own figures for this tab's video, one line, its words behind the ?;
// "Not in Surasura · Send" when it isn't there (Send: this page's own send). Nothing while Surasura doesn't answer,
// isn't connected, or is too old for it. Asked through the background: the same figures as the icon's mark.
let statsSend = null;
let statsAgain = null; // while Surasura is still bringing the video in or counting it: the line asks again
const STATS_AGAIN_MS = 10000;
async function showStats(sendFn) {
  if (sendFn !== undefined) statsSend = sendFn;
  if (statsAgain !== null) { clearTimeout(statsAgain); statsAgain = null; }
  const box = $('stats');
  let r = null;
  try { r = await toBackground({ type: 'stats', tabId: tab.id, url: tab.url, fresh: true }, 8000); } catch (e) { /* nothing shown */ }
  if (!r || r.status !== 'ok') { box.hidden = true; return; }
  const s = r.stats;
  const p = document.createElement('p');
  p.className = 'line';
  if (!s.in_library && !s.removed) {
    p.classList.add('muted');
    const words = document.createElement('span');
    words.append('Not in Surasura');
    if (statsSend) {
      const a = Object.assign(document.createElement('a'), { href: '#', textContent: 'Send' });
      a.onclick = (e) => { e.preventDefault(); statsSend(); };
      words.append(' · ', a);
    }
    p.append(words);
  } else {
    const P = self.UkaiStats.parts(s);
    // in his Removed: its figures still (a real watch brings it back, Surasura's rule), said first (PROVISIONAL words)
    const ok = P.removed ? Object.assign(document.createElement('span'), { className: 'removed', textContent: 'Removed' })
      : Object.assign(document.createElement('span'), { className: 'ok', textContent: '✓' });
    ok.dataset.hint = P.removed ? 'In Surasura\'s Removed' : 'In Surasura';
    const words = document.createElement('span'); // (one item of the line's flex row: its spaces kept)
    if (P.bare) words.append(ok, (P.removed ? '' : ' In Surasura') + (P.pending ? ' · ' + P.pending : '') + (P.cards ? ' · ' + P.cards : ''));
    else {
      const pct = Object.assign(document.createElement('b'), { className: 'band-' + P.band, textContent: P.pct });
      words.append(ok, P.removed ? ' · ' : ' ', pct, ` ${P.known} · ${P.rest}`);
    }
    p.append(words, Q.mark(P.hint));
    if (P.pending) statsAgain = setTimeout(() => { if (alive()) showStats(); }, STATS_AGAIN_MS);
  }
  box.replaceChildren(p);
  box.hidden = false;
}

async function init() {
  $('opts').onclick = () => chrome.runtime.openOptionsPage();
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  self.ukaiPair = initPair();
  (async function queueLoop() { // the queue's line follows the background while the popup is open
    if (!alive()) return; // the extension was reloaded under this popup: nothing left to ask
    try {
      let s = null, why = null;
      try { s = await toBackground({ type: 'status' }, 20000); } catch (e) { why = e; }
      // the background not answering is said, never left as a popup where nothing reacts
      $('queue').className = why ? 'bad' : 'muted';
      $('queue').replaceChildren(...(why ? [Q.line('⚠ Ukai\'s background isn\'t answering', bgWhy(why))]
        : s && s.queued ? [Q.line(`⏳ ${s.queued} subtitle${s.queued === 1 ? '' : 's'} wait for Surasura`, 'Sent by itself when Surasura answers.')] : []));
    } catch (e) { /* the next look tries again */ }
    setTimeout(queueLoop, 2000);
  })();
  if (await initYoutube()) return;
  try {
    st = await chrome.tabs.sendMessage(tab.id, { type: 'getState' });
  } catch (e) {
    st = null;
  }
  mining = await initMining(tab, st);
  const none = (text, hint) => {
    $('none').hidden = false;
    $('none').replaceChildren(Q.line(text, hint, 'muted'));
    showStats(null); // (not awaited: nothing here waits on Surasura's figures; no Send without a subtitle)
  };
  if (!st) {
    const onSite = /:\/\/[^/]*(netflix\.com|disneyplus\.com)\//.test(tab.url || '');
    if (!onSite) return none('▶ Open a Netflix or Disney+ episode', 'Start it with subtitles on, then open Ukai again.');
    none('↻ Reload this page for Ukai', 'It was open before Ukai was installed or reloaded, so Ukai can\'t read it yet. ' +
      'After the reload, start the video with subtitles on, then open Ukai again.');
    const b = document.createElement('button');
    b.textContent = 'Reload this page';
    b.onclick = () => { chrome.tabs.reload(tab.id); window.close(); };
    $('none').appendChild(b);
    return;
  }
  if (!st.videoId) return none('▶ Open an episode and start it');
  if (!st.tracks.length) {
    return none('💬 No subtitles seen yet', 'Turn subtitles on in the player, in the language you study, and let it play a few seconds. ' +
      'Turned them on before installing Ukai? Reload the page.');
  }
  $('found').hidden = false;
  showStats(send);
  // his episode: sending it comes first; the mining box (episodes waiting, the last run) goes under the form
  if (!(mining && mining.own)) $('main').after($('mining'));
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
  // a check before sending stays in sight; what the player said, behind the ?
  $('detected').replaceChildren(!meta ? Q.line('⚠ Read from the page text: check them', why ? 'The player\'s data: ' + why : '')
    : meta.film ? Q.line('🎞 A film', 'No season or episode.')
    : Q.line('✓ From the player', `${meta.show || '?'} · season ${meta.season ?? '?'} · episode ${meta.episode ?? '?'}`));
  if (meta && meta.episodes && meta.episodes.length > 1 && st.site === 'netflix') {
    $('seasonBtn').hidden = false;
    $('seasonBtn').textContent = `📺 Whole season (${meta.episodes.length}) · β`;
    $('seasonBtn').dataset.hint = `Experimental, one press: this tab collects all ${meta.episodes.length} episodes' subtitles, muted ` +
      `(about ${Math.ceil(meta.episodes.length * 25 / 60)} min), then comes back here. Leave it open and don't click in it; ` +
      'other tabs and windows are fine.';
    $('seasonBtn').onclick = () => startSeason(meta);
  }
  if (!i.title) say('⚠ No title from the player yet: check it', '', 'Move the mouse over the video and the player shows it.');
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
      say('⏳ No answer in a minute', 'bad', 'It may still arrive: look in Surasura\'s library before sending again. (' + ((e && e.message) || e) + ')');
      $('send').disabled = false;
      return;
    }
    if (r.status === 'rejected') say('✗ Surasura didn\'t take it', 'bad', r.why);
    else if (r.status === 'error') say('✗ Something went wrong', 'bad', r.why);
    else if (r.status === 'badtoken' && !r.queueFull) {
      self.ukaiPair.need();
      say(...WORDS.badtoken);
    } else if (r.queueFull) {
      // never only behind a ?: this subtitle is lost unless sent again
      say('✗ NOT kept: Ukai\'s waiting list is full. Start Surasura, then send again', 'bad');
    } else {
      if (r.status === 'added' || r.status === 'exists') showStats(); // ✓ now, its figures as Surasura has them
      const [text, cls, hint] = WORDS[r.status];
      say(text, cls, (hint ? hint + '\n' : '') + `${payload.title} · ${payload.language} · ${cues.length} cues · ` +
        (payload.cover ? 'cover sent' : 'no cover: ' + ((cv && cv.why) || 'unknown')));
    }
  } catch (e) {
    say('✗ Something went wrong', 'bad', String(e));
  }
  $('send').disabled = false;
}

// probe:start
// the developer's capture probe: hidden unless turned on in this browser (in the popup's console:
// chrome.storage.local.set({devProbe: true})); never in the store zip
chrome.storage.local.get('devProbe').then((o) => { $('probeBox').hidden = !o.devProbe; }).catch(() => {});
$('probe').onclick = () => runProbe(tab, $('probeOut'), $('probe'));
// probe:end
init();

async function startSeason(m) {
  // one press: the walk runs in this tab at once (opening the popup here is Chrome's leave to hold its capture), and
  // brings it back here after
  const lang = st.tracks.find((t) => t.key === $('track').value).language;
  $('seasonBtn').disabled = true;
  const fail = (why) => { say('✗ Couldn\'t start the season walk', 'bad', why); $('seasonBtn').disabled = false; };
  // Netflix plays one video at a time: a video in another of his tabs would stop the walk's
  const own = Object.keys((await chrome.storage.session.get('own').catch(() => ({}))).own || {}).map(Number);
  const H = self.SurasuraHosts;
  if (H.watchTabs(await chrome.tabs.query({ url: ['*://*.netflix.com/*', '*://*.disneyplus.com/*'] }), own.concat([tab.id])).length) {
    return fail('Netflix plays one video at a time: close the video in your other tab first.');
  }
  let streamId;
  try { streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }); } catch (e) { return fail(String((e && e.message) || e)); }
  const { token } = await chrome.storage.local.get('token');
  let r;
  try {
    r = await toBackground({ type: 'startHere', kind: 'season', tabId: tab.id, streamId, token, episodes: m.episodes, language: lang }, 30000);
  } catch (e) { return fail(bgWhy(e)); }
  if (!r || !r.ok) return fail((r && r.why) || 'no answer');
  $('found').hidden = true;
  if (mining) mining.refresh(); // the running line and its Stop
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
        ok: ['✓ Sent to Surasura', 'ok', 'It reads the ' + (urls[0].includes('/playlist') ? 'playlist' : 'video') +
          ' in the background; the videos arrive in New arrivals (a playlist can take a few minutes).'],
        // a second press while the first run goes on: Surasura answers 409, shown as `refused`
        refused: ['✗ Surasura said no', 'bad', r.why],
        offline: ['⏳ Surasura isn\'t running', 'bad'],
        busy: ['⏳ Surasura is busy: try again in a moment', 'bad'],
        badtoken: [lost ? '🔗 Surasura doesn\'t know Ukai any more: press Connect' : '🔗 Not connected: press Connect', 'bad'],
        rejected: ['✗ Surasura didn\'t take it', 'bad', r.why],
      }[r.status];
      if (r.status === 'badtoken') self.ukaiPair.need();
      say(...words);
      if (r.status === 'ok') $('stats').hidden = true; // on its way: never "Not in Surasura · Send" meanwhile
      b.disabled = false;
    };
    box.appendChild(b);
    return b;
  };
  const video = l.video ? btn('Send this video to Surasura', [l.video]) : null;
  showStats(video ? () => video.onclick() : null); // the line's Send: this button's own press
  if (l.playlist) btn('Send the whole playlist', [l.playlist]);
  return true;
}
