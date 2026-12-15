// Popup: jobs waiting in Surasura, start / stop / progress of a recording batch.
async function initMining(tab, st) {
  const box = document.getElementById('mining');
  const D = self.SurasuraDelivery;
  const A = self.SurasuraAuto;
  const Q = self.UkaiHint;
  // the box is drawn again only when what it shows changed (a click on a checkbox or a pressed button is kept)
  let shown = null;
  const say = (html, key) => {
    if (key !== undefined && key === shown) return;
    shown = key === undefined ? null : key;
    box.hidden = false;
    box.replaceChildren(...html);
  };
  const hide = () => { shown = 'hidden'; box.hidden = true; };
  const el = (tag, text, props) => Object.assign(document.createElement(tag), { textContent: text || '' }, props || {});

  // the tabs Ukai opened itself (background keeps this in session storage)
  const ownIds = Object.keys((await chrome.storage.session.get('own').catch(() => ({}))).own || {}).map(Number);
  const isOwn = !!tab && ownIds.includes(tab.id);
  // a window of Ukai's waiting for its one click: Record by itself's (`auto`) or Record now's (`armed`). This press,
  // the one Chrome needs to let Ukai record that tab, starts it all: no second press.
  const { auto, armed } = await chrome.storage.session.get(['auto', 'armed']).catch(() => ({}));
  const first = isOwn && auto && auto.tabId === tab.id && !auto.started ? auto.job
    : isOwn && armed && armed.tabId === tab.id ? armed.job : undefined;
  let autoStart = first !== undefined;

  let note = null; // what to do next, kept on screen (the box is drawn again every few seconds)

  // the recorder answers at once when it is there; never waited on for good (the box would never be drawn)
  const offStatus = () => D.bounded(chrome.runtime.sendMessage({ to: 'offscreen', type: 'status' }), 5000).catch(() => null);

  // the last run's result: shown for RESULT_MS after it ended, until its × is pressed (`resultSeen`, session storage)
  const RESULT_MS = 5 * 60 * 1000;
  const fresh = async (bs) => {
    if (!(bs && bs.state === 'finished' && bs.at && Date.now() - bs.at < RESULT_MS)) return false;
    const { resultSeen } = await chrome.storage.session.get('resultSeen').catch(() => ({}));
    return resultSeen !== bs.at;
  };

  // -> the ms until the next look (it keeps looking while the popup is open: nothing needs opening again)
  async function render() {
    if (starting) return 1000; // the start's own words stay until the recorder answers (never "Record N clips" meanwhile)
    const bs = await offStatus();
    if (bs && bs.state === 'running') { renderRunning(bs); return 1000; }
    const { token } = await chrome.storage.local.get('token');
    const j = await D.getJobs(token, fetch);
    const res = (await fresh(bs)) ? bs : null;
    const key = JSON.stringify([bs && bs.state, res && res.at, j.status, (j.jobs || []).map((x) => [x.job, x.lines.length]), note, startErr]);
    if (key === shown) return 2000;
    renderIdle(res, j, token, key);
    return 2000;
  }

  // capture this tab (the press just made allows it) and hand the batch to the offscreen recorder
  // (a start that failed says why at the top of the box until the next press: `startErr`)
  let starting = false, startErr = null;
  async function start(order, token) {
    starting = true;
    startErr = null;
    try { startErr = await startNow(order, token); } catch (e) { startErr = ['✗ Couldn\'t start', String((e && e.message) || e)]; }
    starting = false;
    shown = null;
    render();
  }
  // -> null, or [words, why] when it did not start
  async function startNow(order, token) {
    let streamId;
    try {
      streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    } catch (e) {
      return ['✗ Couldn\'t record this tab', e.message];
    }
    let r;
    try {
      r = await toBackground({
        type: 'startBatch', tabId: tab.id, streamId, token, jobs: order,
        windowId: tab.windowId, // Ukai's own window: closed afterwards
      }, 20000);
    } catch (e) {
      return ['✗ Couldn\'t start', bgWhy(e)];
    }
    if (!r || !r.ok) return ['✗ Couldn\'t start', (r && r.why) || 'no answer'];
    return null;
  }

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;

  // the result as one line (its reasons behind the ?) with a × that puts it away
  function resultRow(bs) {
    const d = describe(bs.result);
    const row = el('div', '', { className: 'result ' + d.cls });
    const words = el('span', d.text);
    if (d.hint) words.append(Q.mark(d.hint));
    const x = el('button', '×', { className: 'x' });
    x.dataset.hint = 'Close';
    x.setAttribute('aria-label', 'Close');
    x.onclick = async () => {
      Q.hide();
      await chrome.storage.session.set({ resultSeen: bs.at }).catch(() => {});
      shown = null;
      render();
    };
    row.append(words, x);
    return row;
  }

  function renderIdle(res, j, token, key) {
    const parts = [];
    if (autoStart && j.status === 'ok' && j.jobs.length) {
      autoStart = false; // once
      say([Q.line(`🎬 Recording ${plural(j.jobs.length, 'episode')}…`)]);
      start(A.order(j.jobs, first), token);
      return;
    }
    if (startErr) parts.push(Q.line(startErr[0], startErr[1], 'bad'));
    if (res) parts.push(resultRow(res));
    if (j.status === 'badtoken') {
      // never hidden: a token Surasura no longer knows would leave episodes waiting with nothing said
      if (self.ukaiPair) self.ukaiPair.need(); // the Connect box at the top asks again
      parts.push(Q.line('🔗 Surasura doesn\'t know Ukai: press Connect above', 'Episodes may be waiting for clips.', 'bad'));
      return say(parts, key);
    }
    if (j.status !== 'ok' || !j.jobs.length) {
      if (parts.length) say(parts, key);
      else hide();
      return;
    }
    const lines = j.jobs.reduce((n, x) => n + x.lines.length, 0);
    const here = isOwn && st && j.jobs.find((x) => x.site === st.site && x.video_id === st.videoId);
    if (isOwn && !here) {
      parts.push(Q.line('⏳ This page isn\'t a waiting episode yet', `Wait for the player to load, then open Ukai again. Page: ${st ? st.site + ' ' + st.videoId : 'not readable yet'}; waiting: ${j.jobs.map((x) => x.site + ' ' + x.video_id).join(', ')}.`, 'bad'));
    }
    if (here) {
      // Ukai's window opened by hand or after a failed start: one press records them all
      const others = j.jobs.filter((x) => x !== here);
      parts.push(Q.line(`🎬 ${plural(j.jobs.length, 'episode')} · ${plural(lines, 'line')}`));
      const cb = el('input', '', { type: 'checkbox', id: 'cont', checked: true });
      if (others.length) {
        const lab = el('label', ` + the other ${plural(others.length, 'episode')}`, { className: 'check' });
        lab.prepend(cb);
        parts.push(lab);
      }
      const b = el('button', `Record ${plural(here.lines.length, 'clip')}`);
      b.dataset.hint = here.title;
      b.onclick = async () => {
        b.disabled = true;
        await start([here].concat(others.length && cb.checked ? others : []), token);
      };
      parts.push(b);
    } else {
      const j0 = j.jobs[0];
      parts.push(Q.line(`🎬 ${plural(j.jobs.length, 'episode')} · ${plural(lines, 'line')}`,
        'Ukai records the picked lines muted, in a small window of its own. Netflix and Disney+ play one video at a time: ' +
        'a Netflix video in your tab is left first (its own back arrow). Then one click on Ukai\'s icon in that window starts it.'));
      if (note && !isOwn) parts.push(Q.line(note[0], note[1], 'ok'));
      const b = el('button', 'Record now');
      b.onclick = async () => {
        const H = self.SurasuraHosts;
        // a job's address comes from Surasura: only ever open it on one of this extension's own sites
        if (!H.isSiteUrl(j0.url, H.siteHosts(chrome.runtime.getManifest()))) {
          return say([Q.line('✗ Not opened: not a site Ukai works on', 'Surasura sent an address that is not one of the sites Ukai works on.', 'bad')]);
        }
        const open = H.watchTabs(await chrome.tabs.query({ url: ['*://*.netflix.com/*', '*://*.disneyplus.com/*'] }), ownIds);
        if (open.length) {
          // his press: Ukai presses the player's own back arrow in his tab (no reload), then goes on
          b.disabled = true;
          say([Q.line('↩ Leaving your video…', 'Ukai presses the player\'s own back arrow (no reload).')]);
          const lv = await self.SurasuraLeave.leavePlayers(open, self.SurasuraLeave.chromeEnv(chrome, H));
          b.disabled = false;
          if (!lv.ok) {
            return say([Q.line('⚠ Go back to the browse page first', `Ukai couldn't leave your video (${lv.why}). Netflix plays one video at a time: ` +
              `go back from the player in your tab${open.length > 1 ? 's' : ''}, then press Record now again.`, 'bad'), b]);
          }
        }
        let r;
        try { r = await toBackground({ type: 'openOwn', url: j0.url, job: j0.job }, 20000); } catch (e) {
          return say([Q.line('✗ Couldn\'t open the window', bgWhy(e), 'bad')]);
        }
        if (!r || r.error) return say([Q.line('✗ Couldn\'t open the window', (r && r.error) || 'no answer', 'bad')]);
        note = ['👉 Click Ukai\'s icon in the new window', 'Chrome lets Ukai record a tab only after a click on its icon in that tab\'s window. That click starts the recording.'];
        shown = null;
        render();
      };
      parts.push(b);
    }
    say(parts, key);
  }

  let line = null; // the running box's progress line, updated in place (its Stop stays pressed)
  function renderRunning(bs) {
    const p = bs.progress || {};
    const season = p.kind === 'season';
    const text = season ? `📺 Season walk · ${p.i}/${p.n} · ${p.done} sent` : p.opening ? `🎬 Opening ${p.title}…`
      : `🎬 ${p.jobs > 1 ? `${p.jobIndex}/${p.jobs} · ` : ''}line ${p.line || 0}/${p.lines || 0}${p.again ? ' · again' : ''} · ✓${p.recorded || 0} ✗${p.failed || 0}`;
    if (shown === 'running' && line) { line.firstChild.textContent = text; return; }
    line = Q.line(text, season ? 'Keep Ukai\'s window open. You can close this popup.'
      : 'Ukai\'s small window works by itself: don\'t close it, and don\'t start a video on Netflix meanwhile. You can close this popup.');
    const stop = el('button', 'Stop');
    stop.onclick = () => { chrome.runtime.sendMessage({ to: 'offscreen', type: 'stop' }).catch(() => {}); stop.disabled = true; };
    say([line, stop], 'running');
  }

  // -> {text, hint, cls}: one short line, the reasons behind the ?
  function describe(r) {
    if (r.kind === 'season') {
      const ok = r.results.filter((x) => x.ok).length;
      const bad = r.results.filter((x) => !x.ok).map((x) => `${x.id}: ${x.why}`);
      const head = r.status === 'done' ? '✓' : r.status === 'stopped' ? '■ Stopped ·' : '⚠ Stopped ·';
      return { text: `${head} season: ${ok} sent` + (bad.length ? ` · ${bad.length} failed` : ''),
        hint: bad.slice(0, 4).concat(r.message ? [r.message] : []).join('\n'), cls: r.status === 'done' && !bad.length ? 'ok' : 'bad' };
    }
    const res = r.results || [];
    const done = res.reduce((n, x) => n + x.recorded, 0);
    // a stuck episode's lines all still wait (`left`): none of them is a failure
    const kept = res.filter((x) => x.status !== 'stuck');
    const failed = kept.reduce((n, x) => n + x.failed.length, 0);
    const left = res.reduce((n, x) => n + (x.status === 'stuck' ? x.left || 0 : 0), 0);
    // why, by reason (the same words go to Surasura in `done`)
    const why = {};
    for (const x of kept) for (const f of x.failed) why[f.why] = (why[f.why] || 0) + 1;
    const reasons = Object.entries(why).map(([w, n]) => `${n} × ${w}`);
    for (const x of res.filter((y) => y.status === 'stuck')) {
      reasons.push(`${plural(x.left || 0, 'line')} still wait (${x.why || 'the player would not play'}). Record now tries again; ` +
        'clips already sent become cards once the episode is finished.');
    }
    const base = `${plural(done, 'clip')}` + (failed ? ` · ${failed} failed` : '') + (left ? ` · ${left} wait` : '');
    const go = 'Lines not done still wait: press Record now to go on.';
    const w = (head, extra, cls) => ({ text: head + base, hint: [extra].concat(reasons).filter(Boolean).join('\n'), cls });
    if (r.status === 'done') return w(left ? '⚠ ' : '✓ ', '', failed || left ? 'bad' : 'ok');
    if (r.status === 'stopped') return w('■ Stopped · ', go, 'bad');
    if (r.status === 'aborted') return w('⚠ Surasura stopped answering · ', 'It was busy or closed after several tries. What it got is kept. ' + go, 'bad');
    if (r.status === 'needs-click') return w('⚠ Press Record now to go on · ', r.message, 'bad');
    if (r.status === 'ended') return w('■ Window closed · ', 'Ukai\'s window or its capture was closed. ' + go, 'bad');
    return w('⚠ Stopped by an error · ', r.message || '', 'bad');
  }

  (async function loop() {
    try { if (!(chrome.runtime && chrome.runtime.id)) return; } catch (e) { return; } // reloaded under the popup: stop
    let wait = 2000;
    try { wait = await render(); } catch (e) { /* the next look tries again */ }
    setTimeout(loop, wait);
  })();
  return { own: isOwn, refresh: () => { shown = null; return render(); } };
}
