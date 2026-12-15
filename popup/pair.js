// Popup: pairing with Surasura. One Allow in Surasura's window, nothing typed: Ukai asks, shows the 4-digit code
// (only to match the one Surasura shows) and the answer. The ask and the once-a-second wait run in the background
// (src/background.js), so the popup may close meanwhile: this box only draws what storage holds, again on each change.
function initPair() {
  const box = document.getElementById('pair');
  const el = (tag, text, props) => Object.assign(document.createElement(tag), { textContent: text || '' }, props || {});
  let note = null; // [text, class] about the last Connect press, kept until the next one

  const askWords = (r) => ({
    offline: ['Surasura is not running. Start it, then press Connect.', 'bad'],
    busy: [r.why || 'Surasura is busy. Try again in a moment.', 'bad'],
    closed: ['Open Surasura\'s window, then press Connect.', 'bad'],
    unsupported: ['This Surasura cannot pair with Ukai yet. Update Surasura.', 'bad'],
    rejected: ['Surasura did not accept it: ' + r.why, 'bad'],
  }[r.status] || ['Could not ask Surasura: ' + (r.why || 'no answer'), 'bad']);
  const claimWords = (r) => ({ // the background's answer, kept in pairResult
    denied: ['You pressed Not now in Surasura.', 'bad'],
    gone: ['The question ran out. Press Connect again.', 'bad'],
    offline: ['Surasura stopped answering. Press Connect when it runs.', 'bad'],
    rejected: ['Surasura did not accept it: ' + r.why, 'bad'],
  }[r.status] || null);

  async function draw() {
    const { token, lostToken } = await chrome.storage.local.get(['token', 'lostToken']);
    const { pending, pairResult } = await chrome.storage.session.get(['pending', 'pairResult']);
    if (token && !pending) { box.hidden = true; return; }
    box.hidden = false;
    const parts = [el('h3', 'Connect to Surasura')];
    if (pending) {
      parts.push(el('p', 'In Surasura, press Allow. Surasura shows this code too:'));
      parts.push(el('p', pending.code, { className: 'code' }));
      const b = el('button', 'Cancel');
      b.onclick = () => { note = null; chrome.storage.session.remove('pending'); }; // the background stops asking
      parts.push(b);
    } else {
      // only when a 401 removed a token Ukai had (lostToken): before any pairing it is the plain box
      if (lostToken) parts.push(el('p', 'Surasura does not know this extension any more. Connect again.', { className: 'bad' }));
      else parts.push(el('p', 'Ukai asks Surasura once. You press Allow there; nothing is copied or typed.'));
      const n = note || (pairResult && claimWords(pairResult));
      if (n) parts.push(el('p', n[0], { className: n[1] }));
      const b = el('button', 'Connect');
      b.onclick = () => { b.disabled = true; start(); };
      parts.push(b);
    }
    box.replaceChildren(...parts);
  }

  async function start() {
    note = null;
    await chrome.storage.session.remove('pairResult');
    // bounded: a background that failed to load answers nothing, and Connect would wait for good
    const r = await self.SurasuraDelivery.bounded(chrome.runtime.sendMessage({ type: 'pair' }), 20000).catch(() => null);
    if (!r || r.status !== 'asked') note = askWords(r || {});
    draw();
  }

  chrome.storage.onChanged.addListener((ch) => {
    if (['token', 'lostToken', 'pending', 'pairResult'].some((k) => k in ch)) draw();
  });
  draw();
  return { need: draw }; // a 401 elsewhere in the popup: the token is gone already, the box shows Connect
}
