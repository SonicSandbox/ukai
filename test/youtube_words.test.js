// U-5: the popup's words on a YouTube page, after "Send this video to Surasura"; and (UKAI-TIDY) which of its buttons
// show at all: only one whose press can do something — paired, Surasura's YouTube risk OK given (else that tick, in
// place: CONTRACT.md v8), not refused for another reason, and this video's only while it isn't in Surasura yet.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const { makeDom, loadHint, words, hintOf } = require('./fakedom.js');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

const VIDEO = 'https://www.youtube.com/watch?v=abcDEF12345';
const LIST = 'https://www.youtube.com/watch?v=abcDEF12345&list=PLabcdefghij123';
// Surasura's answer to GET /v1/youtube/risk: its own downloader's words (sent, never Ukai's copy)
const RISK_WORDS = 'I understand the risks';
const RISK_TIP = 'Downloading from YouTube can hit rate limits: for your own study only.';
const TICKED = { status: 'ok', ticked: true, words: RISK_WORDS, tip: RISK_TIP, why: null };
const UNTICKED = Object.assign({}, TICKED, { ticked: false, why: 'Surasura\'s YouTube downloader needs your OK first' });

// popup/popup.js on a YouTube tab. `stored`: chrome.storage.local; `answer`: Surasura's to POST /v1/youtube (`onPost`
// changes `stored` as the real postYoutube does on a 401: the token removed, lostToken written); `risk`: its answer
// to the risk read, or a function (ticked) -> the answer to a read (undefined) or a set; `stats`: the episode line's
// figures (the background's 'stats' answer), or null
async function openPopup(url, { answer = { status: 'ok', queued: 1 }, stored = { token: 'T' }, onPost = () => {}, risk = TICKED, stats = null, getFails = false, back = { status: 'ok' } } = {}) {
  const { document, els } = makeDom();
  let needed = 0;
  const sent = [], riskAsks = [], storageListeners = [], backs = [];
  const ctx = {
    document, console, Promise, Object, JSON, URL, setTimeout: () => {}, clearTimeout: () => {}, fetch: async () => { throw new Error('no network'); },
    chrome: {
      runtime: {
        id: 'x', openOptionsPage: () => {},
        sendMessage: async (m) => { sent.push(m); return m.type === 'stats' && stats ? (typeof stats === 'function' ? stats() : { status: 'ok', stats }) : null; },
      },
      tabs: { query: async () => [{ id: 1, url }] },
      storage: {
        local: { get: async (k) => getFails ? Promise.reject(new Error('Extension context invalidated.')) : Object.fromEntries([].concat(k).filter((x) => x in stored).map((x) => [x, stored[x]])) },
        session: { get: async () => ({}), set: async () => {} },
        onChanged: { addListener: (fn) => storageListeners.push(fn) },
      },
    },
    initPair: () => ({ need: () => { needed++; } }),
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  loadHint(ctx);
  vm.runInContext(read('src/youtube.js'), ctx, { filename: 'youtube.js' });
  vm.runInContext(read('src/stats.js'), ctx, { filename: 'stats.js' });
  ctx.SurasuraDelivery = {
    bounded: (p) => p,
    postYoutube: async () => { onPost(stored); return answer; },
    youtubeRisk: async (token, _f, ticked) => { riskAsks.push([token, ticked]); return typeof risk === 'function' ? risk(ticked) : risk; },
    putBack: async (token, video) => { backs.push([token, video]); return back; },
  };
  document.getElementById('yt').hidden = true; // as popup.html has it
  vm.runInContext(read('popup/words.js'), ctx, { filename: 'words.js' });
  vm.runInContext(read('popup/score.js'), ctx, { filename: 'score.js' });
  vm.runInContext(read('popup/popup.js'), ctx, { filename: 'popup.js' });
  await settle();
  const buttons = () => els.yt.children.filter((b) => b.tagName === 'button' && !b.hidden);
  const usable = () => buttons().filter((b) => !b.disabled);
  const tickRow = () => els.yt.children.find((c) => c.tagName === 'label');
  const whyLine = () => els.yt.children.find((c) => c.tagName === 'p');
  const msg = () => ({ textContent: words(els.msg.children[0]), hint: hintOf(els.msg.children[0]), className: els.msg.className });
  // a change of the token, as chrome.storage tells it (paired meanwhile, or a 401 took it)
  const tokenChanged = async (value) => {
    if (value) stored.token = value; else delete stored.token;
    for (const fn of storageListeners) fn({ token: { newValue: value } });
    await settle();
  };
  return { els, buttons, usable, tickRow, whyLine, msg, sent, riskAsks, backs, tokenChanged, needed: () => needed };
}

async function pressSend(url, answer, stored = { token: 'T' }, onPost = () => {}) {
  const p = await openPopup(url, { answer, stored, onPost });
  await p.buttons()[0].onclick();
  return { msg: p.msg(), needed: p.needed() };
}

test('ok: it says where the videos arrive, and no longer "a second press starts it again" (Surasura refuses it now)', async () => {
  const { msg } = await pressSend(VIDEO, { status: 'ok', queued: 1 });
  assert.strictEqual(msg.textContent, '✓ Sent to Surasura');
  assert.strictEqual(msg.hint, 'It reads the video in the background; the videos arrive in New arrivals (a playlist can take a few minutes).');
  assert.strictEqual(msg.className, 'ok');
});

test('a second press while the first run goes on: Surasura\'s 409 is shown as it says it', async () => {
  const { msg } = await pressSend(VIDEO, { status: 'refused', why: 'already reading these links' });
  assert.strictEqual(msg.textContent, '✗ Surasura said no');
  assert.strictEqual(msg.hint, 'already reading these links');
});

const lose = (s) => { delete s.token; s.lostToken = true; }; // a 401 for the token Ukai had

test('badtoken for a token Surasura no longer knows: "any more", and the Connect box comes up', async () => {
  const { msg, needed } = await pressSend(VIDEO, { status: 'badtoken' }, { token: 'T' }, lose);
  assert.strictEqual(msg.textContent, '🔗 Surasura doesn\'t know Ukai any more: press Connect');
  assert.strictEqual(msg.className, 'bad');
  assert.strictEqual(needed, 1);
});

// UKAI-TIDY: no Send before any pairing — the Connect box above is the one step (a Send there could only say so)
test('not paired (no token, or one lost): no Send at all, nothing asked of Surasura; paired meanwhile, they come', async () => {
  for (const stored of [{}, { lostToken: true }]) {
    const p = await openPopup(LIST, { stored });
    assert.deepStrictEqual(p.buttons(), [], 'no Send while not paired');
    assert.strictEqual(p.els.yt.hidden, true, 'an empty box is not drawn');
    assert.deepStrictEqual(p.riskAsks, [], 'nothing asked without a token');
    await p.tokenChanged('T'); // he pressed Connect and Allow
    assert.deepStrictEqual(p.buttons().map((b) => b.textContent), ['Send this video to Surasura', 'Send the whole playlist']);
    assert.strictEqual(p.els.yt.hidden, false);
  }
});

// Sonic (2026-12-17): "Send this video" beside "✓ Already in Surasura" is redundant — videos are added with no press
test('a video in Surasura shows no "Send this video", the whole playlist\'s stays', async () => {
  const stats = { in_library: true, language: 'ja', pct: 72, band: 'warn', score: 'words', new: 48, new_words: [], new_more: 0, young_words: [], young_more: 0, cards: 0, fresh: true, why: null };
  const p = await openPopup(LIST, { stats });
  assert.deepStrictEqual(p.buttons().map((b) => b.textContent), ['Send the whole playlist']);
  const only = await openPopup(VIDEO, { stats });
  assert.deepStrictEqual(only.buttons(), []);
  assert.strictEqual(only.els.yt.hidden, true, 'nothing left to press: no empty box');
  // still coming in (an automatic add's transcript downloading): in Surasura already, nothing to send
  const coming = await openPopup(VIDEO, { stats: { in_library: true, language: 'ja', pending: 'transcript', cards: 0 } });
  assert.deepStrictEqual(coming.buttons(), []);
});

test('a video not in Surasura: the line says so with no Send of its own (one place to send: the button)', async () => {
  const p = await openPopup(VIDEO, { stats: { in_library: false, language: 'ja' } });
  assert.deepStrictEqual(p.buttons().map((b) => b.textContent), ['Send this video to Surasura']);
  const line = p.els.stats.children[0];
  assert.strictEqual(line.className, 'line muted');
  assert.strictEqual(line.textContent, 'Not in Surasura');
  assert.ok(!line.children.some((c) => c.tagName === 'a'), 'no second Send on the line');
});

test('a video just sent: its button goes (a second press could only be refused while it runs)', async () => {
  const p = await openPopup(LIST);
  await p.buttons()[0].onclick();
  assert.deepStrictEqual(p.buttons().map((b) => b.textContent), ['Send the whole playlist']);
});

// Sonic (2026-12-17): the YouTube risk OK settable from Ukai — one setting, Surasura's own; the tick in place
test('Surasura\'s risk OK not given: its tick shows in place with Surasura\'s own words, the Send below it off until it is given', async () => {
  let held = false;
  const p = await openPopup(LIST, { risk: (ticked) => {
    if (typeof ticked === 'boolean') held = ticked;
    return held ? TICKED : UNTICKED;
  } });
  // Sonic (2026-12-17): the buttons stay in view under the tick (what the OK is for), off until it is given
  assert.deepStrictEqual(p.buttons().map((b) => b.textContent), ['Send this video to Surasura', 'Send the whole playlist']);
  assert.deepStrictEqual(p.usable(), [], 'a Send would only be refused');
  assert.ok(p.els.yt.children.indexOf(p.tickRow()) < p.els.yt.children.indexOf(p.buttons()[0]), 'the tick above them');
  const row = p.tickRow();
  assert.strictEqual(row.hidden, false);
  const [box, label] = row.children;
  assert.strictEqual(box.type, 'checkbox');
  assert.strictEqual(box.checked, false);
  assert.strictEqual(label.textContent, RISK_WORDS, 'Surasura\'s words, not a copy of Ukai\'s');
  assert.strictEqual(hintOf(row), RISK_TIP);
  box.checked = true;
  await box.onchange();
  assert.deepStrictEqual(p.riskAsks.at(-1), ['T', true], 'set in Surasura, with the token');
  assert.strictEqual(held, true);
  assert.strictEqual(p.tickRow().hidden, false, 'it stays where it was, ticked: nothing moves');
  assert.strictEqual(p.tickRow().children[0].checked, true);
  assert.deepStrictEqual(p.usable().map((b) => b.textContent), ['Send this video to Surasura', 'Send the whole playlist'], 'on at once');
  // taken back here: off again
  p.tickRow().children[0].checked = false;
  await p.tickRow().children[0].onchange();
  assert.strictEqual(held, false);
  assert.deepStrictEqual(p.usable(), []);
  // the videos Surasura refused for it today are asked again at their next open
  assert.ok(p.sent.some((m) => m.type === 'riskTicked'));
});

test('a tick Surasura didn\'t take is undone in the box and says why; the Send stays away', async () => {
  for (const [status, text] of [['offline', '⏳ Surasura isn\'t running'], ['busy', '⏳ Surasura is busy: try again in a moment'], ['rejected', '✗ Surasura didn\'t take it']]) {
    const p = await openPopup(VIDEO, { risk: (ticked) => (ticked === undefined ? UNTICKED : { status, why: 'no' }) });
    const box = p.tickRow().children[0];
    box.checked = true;
    await box.onchange();
    assert.strictEqual(box.checked, false);
    assert.strictEqual(p.msg().textContent, text);
    assert.deepStrictEqual(p.usable(), []);
    assert.ok(!p.sent.some((m) => m.type === 'riskTicked'));
  }
});

test('the OK taken back in Surasura after the popup opened: the refused send brings the tick, no words of "go to Surasura"', async () => {
  let ask = 0;
  const p = await openPopup(VIDEO, { answer: { status: 'refused', why: 'needs your OK: open Surasura', risk: true }, risk: () => (ask++ ? UNTICKED : TICKED) });
  await p.buttons()[0].onclick();
  assert.strictEqual(p.tickRow().hidden, false);
  assert.deepStrictEqual(p.usable(), []);
  assert.ok(!(p.els.msg && p.els.msg.children.length), 'the tick says it: no "open Surasura" words');
});

test('Surasura refusing YouTube for another reason (its downloader off): its words instead of a Send that would fail', async () => {
  const off = Object.assign({}, TICKED, { why: 'Surasura\'s YouTube downloader is off: turn on YouTube transcripts in Settings → Content.' });
  const p = await openPopup(LIST, { risk: off });
  assert.deepStrictEqual(p.buttons(), []);
  assert.strictEqual(p.tickRow().hidden, true);
  assert.strictEqual(p.whyLine().hidden, false);
  assert.strictEqual(p.whyLine().textContent, off.why);
  // no downloader at all (409)
  const none = await openPopup(VIDEO, { risk: { status: 'refused', why: 'This Surasura has no YouTube downloader.' } });
  assert.deepStrictEqual(none.buttons(), []);
  assert.strictEqual(none.whyLine().textContent, 'This Surasura has no YouTube downloader.');
});

test('an older Surasura (no risk call), or none answering: the buttons as before (their press says why)', async () => {
  for (const status of ['unsupported', 'offline', 'busy']) {
    const p = await openPopup(VIDEO, { risk: { status } });
    assert.deepStrictEqual(p.buttons().map((b) => b.textContent), ['Send this video to Surasura'], status);
    assert.strictEqual(p.tickRow().hidden, true);
  }
});

test('a token Surasura no longer knows, found by the risk read: no Send, the Connect box comes up', async () => {
  const p = await openPopup(VIDEO, { risk: { status: 'badtoken' } });
  assert.deepStrictEqual(p.buttons(), []);
  assert.strictEqual(p.needed(), 1);
});

test('the only button left is the main one: "Send the whole playlist" takes the accent once this video\'s goes', async () => {
  const stats = { in_library: true, language: 'ja', pct: 72, band: 'warn', score: 'words', new: 1, new_words: [], new_more: 0, young_words: [], young_more: 0, cards: 0, fresh: true, why: null };
  const p = await openPopup(LIST, { stats });
  assert.strictEqual(p.buttons()[0].className, 'primary');
  const both = await openPopup(LIST);
  assert.deepStrictEqual(both.buttons().map((b) => b.className), ['primary', '']);
});

test('a tick whose answer never came: the box reads again what Surasura holds (a set that landed late shows as ticked)', async () => {
  let held = false, sets = 0;
  const p = await openPopup(VIDEO, { risk: (ticked) => {
    if (typeof ticked === 'boolean') { sets++; held = ticked; return { status: 'busy' }; } // written, the answer late
    return held ? TICKED : UNTICKED;
  } });
  const box = p.tickRow().children[0];
  box.checked = true;
  await box.onchange();
  assert.strictEqual(sets, 1);
  assert.strictEqual(p.tickRow().children[0].checked, true, 'Surasura holds it: shown ticked');
  assert.deepStrictEqual(p.usable().map((b) => b.textContent), ['Send this video to Surasura']);
});

test('the token can\'t be read (the extension reloaded under the popup): read as not paired, the popup still draws', async () => {
  const p = await openPopup(VIDEO, { getFails: true });
  assert.ok(p.sent.some((m) => m.type === 'stats'), 'the rest of the popup still ran');
  assert.deepStrictEqual(p.buttons(), [], 'no Send: nothing to send it with');
  assert.deepStrictEqual(p.riskAsks, []);
});

// the races the reviews found (session 1, R1-R2): each answer applies only while it is the newest
const later = () => { let done; const p = new Promise((r) => { done = r; }); return Object.assign(p, { done }); };
const answers = (...list) => { const asks = list.slice(); return () => asks.shift(); }; // each ask takes the next answer

test('drawn once both first answers are in: the figures first never show a Send before the tick is known', async () => {
  const risk = later();
  const p = await openPopup(LIST, { risk: answers(risk), stats: { in_library: false, language: 'ja' } });
  assert.strictEqual(p.els.yt.hidden, true, 'nothing yet: the risk OK not known');
  risk.done(UNTICKED);
  await settle();
  assert.strictEqual(p.els.yt.hidden, false);
  assert.strictEqual(p.tickRow().hidden, false);
  assert.deepStrictEqual(p.usable(), []);
});

test('an older risk read answering after a newer one never puts the older state back', async () => {
  const first = later();
  const p = await openPopup(VIDEO, { risk: answers(first, TICKED) });
  await p.tokenChanged('T'); // a second read, answered at once: ticked
  first.done(UNTICKED); // the first, answering last
  await settle();
  assert.deepStrictEqual(p.usable().map((b) => b.textContent), ['Send this video to Surasura']);
});

test('a read sent while the tick was being set, answering after the set, never undoes the tick', async () => {
  const set = later(), read = later();
  const p = await openPopup(VIDEO, { risk: answers(UNTICKED, set, read) });
  const box = p.tickRow().children[0];
  box.checked = true;
  const ticking = box.onchange();
  await p.tokenChanged('T'); // a read goes out meanwhile
  set.done(TICKED);
  await ticking;
  read.done(UNTICKED); // it answers last, with what Surasura held before the set
  await settle();
  assert.deepStrictEqual(p.usable().map((b) => b.textContent), ['Send this video to Surasura']);
});

// UKAI-FOLLOW (Sonic's yes, 2026-12-17; CONTRACT.md v9): a video in his Removed shows ↩ Put back in Send's place —
// Surasura's own Put back (undoable there), never a second download of what Removed can bring back
const REMOVED = { in_library: false, removed: true, can_put_back: true, language: 'ja', pct: 72, band: 'warn', score: 'words',
  new: 48, new_words: [], new_more: 0, young_words: [], young_more: 0, cards: 0, fresh: true, why: null };

test('a video in his Removed: ↩ Put back in Send\'s place, the main button; the whole playlist\'s Send stays', async () => {
  const p = await openPopup(LIST, { stats: REMOVED });
  assert.deepStrictEqual(p.buttons().map((b) => b.textContent), ['↩ Put back', 'Send the whole playlist']);
  assert.strictEqual(p.buttons()[0].className, 'primary');
  assert.match(p.buttons()[0].dataset.hint, /Undo/);
  const only = await openPopup(VIDEO, { stats: REMOVED });
  assert.deepStrictEqual(only.buttons().map((b) => b.textContent), ['↩ Put back']);
});

test('↩ Put back asks Surasura with this video\'s id, says so, and goes (never "Removed" or a Send meanwhile)', async () => {
  const p = await openPopup(VIDEO, { stats: REMOVED });
  await p.buttons()[0].onclick();
  assert.deepStrictEqual(p.backs, [['T', 'abcDEF12345']]);
  assert.strictEqual(p.msg().textContent, '↩ Put back in Surasura');
  assert.strictEqual(p.msg().className, 'ok');
  assert.match(p.msg().hint, /Undo in Surasura/);
  assert.deepStrictEqual(p.buttons(), [], 'pressed: nothing left to press');
  assert.strictEqual(p.els.stats.hidden, true, 'the "Removed" line goes while it comes back');
  assert.ok(!p.sent.some((m) => m.type === 'send'), 'no download');
});

test('↩ Put back needs no risk OK: shown and usable while the tick is not given (nothing is downloaded)', async () => {
  const p = await openPopup(VIDEO, { stats: REMOVED, risk: UNTICKED });
  assert.deepStrictEqual(p.usable().map((b) => b.textContent), ['↩ Put back']);
});

test('an older Surasura (no `can_put_back` on its Removed line): Send as before', async () => {
  const old = Object.assign({}, REMOVED);
  delete old.can_put_back;
  const p = await openPopup(VIDEO, { stats: old });
  assert.deepStrictEqual(p.buttons().map((b) => b.textContent), ['Send this video to Surasura']);
});

test('not paired: no ↩ Put back either (the Connect box is the one step)', async () => {
  const p = await openPopup(VIDEO, { stats: REMOVED, stored: {} });
  assert.deepStrictEqual(p.buttons(), []);
  assert.deepStrictEqual(p.backs, []);
});

test('↩ Put back refused (put back or purged meanwhile): its words, and the line asked again', async () => {
  let asks = 0;
  const p = await openPopup(VIDEO, { stats: () => { asks++; return { status: 'ok', stats: REMOVED }; },
    back: { status: 'refused', why: 'This video isn\'t in Surasura\'s Removed any more.' } });
  const before = asks;
  await p.buttons()[0].onclick();
  assert.strictEqual(p.msg().textContent, '✗ Already out of Removed');
  assert.strictEqual(p.msg().hint, 'This video isn\'t in Surasura\'s Removed any more.');
  assert.ok(asks > before, 'what Surasura holds now');
});

test('↩ Put back while Surasura is busy or gone: said, and the button stays to press again', async () => {
  for (const [status, text] of [['busy', '⏳ Surasura is busy: try again in a moment'], ['offline', '⏳ Surasura isn\'t running']]) {
    const p = await openPopup(VIDEO, { stats: REMOVED, back: { status } });
    await p.buttons()[0].onclick();
    assert.strictEqual(p.msg().textContent, text);
    assert.deepStrictEqual(p.usable().map((b) => b.textContent), ['↩ Put back']);
  }
  const lost = await openPopup(VIDEO, { stats: REMOVED, back: { status: 'badtoken' } });
  await lost.buttons()[0].onclick();
  assert.strictEqual(lost.needed() >= 1, true, 'the Connect box comes up');
});
