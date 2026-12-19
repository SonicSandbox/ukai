// UKAI-TIDY (Sonic, 2026-12-17: "do a sweep for anything that could be redundant like that again"): a control shows
// only when its press can do something, one place per action, and the YouTube risk OK is offered where he is.
// - the Netflix / Disney+ popup: an episode in Surasura already shows no send form (the season walk stays);
// - the episode line has no Send of its own (the form's / the YouTube box's button is the one place);
// - the mining box adds no second "press Connect" line under the Connect box;
// - the ⚙ page: Surasura's YouTube risk tick (CONTRACT.md v8), its words Surasura's own, shown only while Surasura
//   answers for it.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const { makeDom, loadHint, words, hintOf, all } = require('./fakedom.js');
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
const get = (o) => async (k) => Object.fromEntries([].concat(k).filter((x) => x in o).map((x) => [x, o[x]]));
// a storage area that keeps what is set (the kept port lives in session storage)
const area = (o = {}) => ({ get: get(o), set: async (v) => { Object.assign(o, v); }, remove: async (k) => { for (const x of [].concat(k)) delete o[x]; } });

// ---- the Netflix popup ----
const EP = { site: 'netflix', videoId: '81947283', url: 'https://www.netflix.com/watch/81947283', docTitle: 'The Confidence Man JP',
  info: {}, tracks: [{ key: 'ja', language: 'ja', count: 812 }] };
const META = { show: 'The Confidence Man JP', season: 1, episode: 3, title: 'The Confidence Man JP: Episode 3',
  episodes: [{ id: '81947281' }, { id: '81947282' }, { id: '81947283' }] };
const IN = { in_library: true, language: 'ja', pct: 81, band: 'ok', score: 'words', new: 12, new_words: ['詐欺'], new_more: 11,
  young_words: [], young_more: 0, cards: 3, fresh: true, why: null };

// `hello`: Surasura's hello (a Surasura before v10 by default: the line as it was, no score)
async function netflixPopup({ stats = null, meta = META, info = {}, hello = { app: 'surasura', contract: 9, languages: ['ja'] } } = {}) {
  const { document, els } = makeDom();
  const ctx = {
    document, console, Promise, Object, JSON, URL, setTimeout: () => {}, clearTimeout: () => {},
    fetch: async (url) => { if (hello && url.endsWith('/v1/hello')) return { ok: true, status: 200, json: async () => hello }; throw new Error('no network'); },
    chrome: {
      runtime: { id: 'x', openOptionsPage: () => {}, sendMessage: async (m) => (m.type === 'stats' && stats ? { status: 'ok', stats } : null) },
      tabs: {
        query: async () => [{ id: 1, url: EP.url }],
        sendMessage: async (_id, m) => (m.type === 'getState' ? Object.assign({}, EP, { info }) : m.type === 'getMeta' ? { meta } : null),
      },
      storage: { local: { get: get({ token: 'T' }) }, session: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {} } },
    },
    initPair: () => ({ need: () => {} }),
    initMining: async () => null,
  };
  ctx.self = ctx;
  document.getElementById('found').hidden = true; // as popup.html has them
  document.getElementById('seasonBtn').hidden = true;
  vm.createContext(ctx);
  loadHint(ctx);
  for (const f of ['src/youtube.js', 'src/stats.js', 'src/delivery.js', 'src/yt_captions.js']) vm.runInContext(read(f), ctx, { filename: f });
  vm.runInContext(read('popup/words.js'), ctx, { filename: 'words.js' });
  vm.runInContext(read('popup/score.js'), ctx, { filename: 'score.js' });
  vm.runInContext(read('popup/popup.js'), ctx, { filename: 'popup.js' });
  await settle();
  return els;
}

test('Netflix: an episode not in Surasura shows the form and its one Send; the line has no Send of its own', async () => {
  const els = await netflixPopup({ stats: { in_library: false, language: 'ja' } });
  assert.strictEqual(els.found.hidden, false);
  assert.strictEqual(els.sendParts.hidden, false);
  const line = els.stats.children[0];
  assert.strictEqual(line.textContent, 'Not in Surasura');
  assert.ok(!all(line).some((e) => e.tagName === 'a'), 'one place to send: the form\'s button');
});

test('Netflix: an episode in Surasura shows no send form, the season walk stays for the other episodes', async () => {
  const els = await netflixPopup({ stats: IN });
  assert.strictEqual(els.sendParts.hidden, true, 'nothing to send: it is in');
  assert.strictEqual(els.found.hidden, false);
  assert.strictEqual(els.seasonBtn.hidden, false);
  assert.match(els.seasonBtn.textContent, /Whole season \(3\)/);
});

test('Netflix: in Surasura and no season to walk (a film): no empty box, and no "check the title" with nothing to check', async () => {
  const els = await netflixPopup({ stats: IN, meta: null });
  assert.strictEqual(els.sendParts.hidden, true);
  assert.strictEqual(els.found.hidden, true, 'nothing left in it');
  assert.ok(!(els.msg && !els.msg.hidden && /check it/.test(words(els.msg.children[0] || { children: [] }))));
});

test('Netflix: Surasura not answering: the form as before (its Send keeps the subtitle until Surasura runs)', async () => {
  const els = await netflixPopup({ stats: null });
  assert.strictEqual(els.found.hidden, false);
  assert.strictEqual(els.sendParts.hidden, false);
});

// ---- the mining box ----
test('mining box: not paired (or a token Surasura forgot): no second "press Connect" line, the Connect box asks', async () => {
  const { document, els } = makeDom();
  let needed = 0;
  const ctx = {
    document, console, Promise, Object, JSON, Date, URL, setTimeout: () => {}, clearTimeout: () => {},
    fetch: async (url) => ({ ok: url.endsWith('/v1/hello'), status: url.endsWith('/v1/hello') ? 200 : 401, json: async () => ({ app: 'surasura' }) }),
    chrome: {
      runtime: { id: 'x', getManifest: () => ({ host_permissions: ['*://*.netflix.com/*'] }), sendMessage: async (m) => (m.to === 'offscreen' ? { state: 'idle' } : { ok: true }) },
      storage: { local: area(), session: area() },
      tabs: { query: async () => [] },
    },
  };
  ctx.self = ctx;
  ctx.ukaiPair = { need: () => { needed++; } };
  vm.createContext(ctx);
  loadHint(ctx);
  for (const f of ['src/delivery.js', 'src/hosts.js', 'src/auto.js']) vm.runInContext(read(f), ctx, { filename: f });
  ctx.toBackground = (m) => ctx.chrome.runtime.sendMessage(m);
  ctx.bgWhy = (e) => String(e);
  const tab = { id: 7, windowId: 1, url: 'https://www.netflix.com/browse' };
  vm.runInContext(read('popup/mining.js') + '\nself.box = initMining(self.tab, null);', Object.assign(ctx, { tab }), { filename: 'mining.js' });
  await ctx.box;
  await settle();
  assert.ok(needed >= 1, 'the Connect box at the top asks');
  assert.strictEqual(els.mining.hidden, true, 'nothing of its own to say');
  assert.ok(!all(els.mining).some((e) => /Connect/.test(e.textContent || '')));
});

// ---- the ⚙ page's risk tick ----
const RISK = { ok: true, ticked: false, words: 'I understand the risks', tip: 'Rate limits; for your own study only.\n• YouTube links wait until this is ticked',
  note: 'YouTube links wait until this is ticked', why: 'needs your OK' };

function optionsPage({ local = { token: 'T' }, risk = RISK, status = 200, down = false } = {}) {
  const dom = makeDom();
  const posts = [], sent = [], docListeners = {};
  let held = risk && risk.ticked;
  let staleGet = null; // a read held back until this promise settles, then answering what Surasura held before
  const answer = (code, body) => ({ ok: code === 200, status: code, json: async () => body });
  const fetchFn = async (url, opts = {}) => {
    if (down) throw new TypeError('Failed to fetch');
    if (url.endsWith('/v1/hello')) return answer(200, { app: 'surasura', contract: 8 });
    if (url.endsWith('/v1/youtube/risk')) {
      if (opts.headers['X-Surasura-Token'] !== 'T') return answer(401, {});
      if (opts.method === 'POST') {
        posts.push(JSON.parse(opts.body));
        if (status !== 200) return answer(status, { ok: false, why: 'no' });
        held = JSON.parse(opts.body).ticked;
      }
      if (!risk) return answer(404, {});
      if (staleGet && opts.method !== 'POST') {
        const [wait, was] = staleGet;
        staleGet = null;
        await wait;
        return answer(200, Object.assign({}, risk, { ticked: was, why: was ? null : risk.why }));
      }
      return answer(200, Object.assign({}, risk, { ticked: held, why: held ? null : risk.why }));
    }
    return answer(404, {});
  };
  const chrome = {
    storage: { local: area(local), session: area(), onChanged: { addListener: () => {} } },
    runtime: { getManifest: () => ({ version: '0.2.0' }), sendMessage: async (m) => { sent.push(m); return { ok: true }; } },
  };
  dom.document.addEventListener = (ev, fn) => { docListeners[ev] = fn; };
  dom.document.visibilityState = 'visible';
  const ctx = { chrome, document: dom.document, console: { log() {} }, Promise, Object, JSON, Date, String, Array, Number,
    setTimeout, clearTimeout, navigator: {}, fetch: fetchFn, AbortController };
  ctx.self = ctx;
  vm.createContext(ctx);
  loadHint(ctx);
  for (const f of ['src/delivery.js', 'src/stats.js', 'popup/pair.js', 'options/options.js']) vm.runInContext(read(f), ctx, { filename: f });
  return { els: dom.els, posts, sent, docListeners, setRisk: (r) => { held = r; }, staleNextGet: (wait) => { staleGet = [wait, held]; } };
}

test('⚙: Surasura\'s risk tick, with its own words and ?, set from here as Surasura\'s one setting', async () => {
  const p = optionsPage();
  await settle();
  assert.strictEqual(p.els.riskRow.hidden, false);
  assert.strictEqual(p.els.risk.checked, false);
  assert.strictEqual(words(p.els.riskLabel), 'I understand the risks');
  assert.match(hintOf(p.els.riskLabel), /^Rate limits; for your own study only\.\n• YouTube links wait until this is ticked\nThe same tick as Surasura's YouTube downloader/);
  p.els.risk.checked = true;
  await p.els.risk.onchange();
  assert.deepStrictEqual(p.posts, [{ schema: 1, ticked: true }]);
  assert.strictEqual(p.els.risk.checked, true);
  assert.ok(p.sent.some((m) => m.type === 'riskTicked'), 'the adds Surasura refused for it are asked again');
  // and back: the downloader's own ⋯ menu takes it back too
  p.els.risk.checked = false;
  await p.els.risk.onchange();
  assert.deepStrictEqual(p.posts[1], { schema: 1, ticked: false });
  assert.strictEqual(p.els.risk.checked, false);
});

test('⚙: a tick Surasura didn\'t keep goes back to what it holds, and says why', async () => {
  const p = optionsPage({ status: 503 });
  await settle();
  p.els.risk.checked = true;
  await p.els.risk.onchange();
  assert.strictEqual(p.els.risk.checked, false);
  assert.match(words(p.els.riskMsg), /didn't take it/);
  assert.ok(!p.sent.some((m) => m.type === 'riskTicked'));
});

test('⚙: no row while Surasura can\'t answer for it — not paired, not running, an older Surasura', async () => {
  for (const opts of [{ local: {} }, { down: true }, { risk: null }]) {
    const p = optionsPage(opts);
    await settle();
    assert.strictEqual(p.els.riskRow.hidden, true, JSON.stringify(opts));
  }
});

test('⚙: changed in Surasura meanwhile: the box reads it again when the page comes back into view (no timer)', async () => {
  const p = optionsPage();
  await settle();
  assert.strictEqual(p.els.risk.checked, false);
  p.setRisk(true); // ticked in Surasura's downloader window
  p.docListeners.visibilitychange();
  await settle();
  assert.strictEqual(p.els.risk.checked, true);
  assert.ok(!/setInterval\(|setTimeout\(\s*showRisk/.test(read('options/options.js')));
});

test('⚙: a read that set out while a tick was being set, answering after it, never puts the old state back', async () => {
  const p = optionsPage();
  await settle();
  let release;
  p.staleNextGet(new Promise((r) => { release = r; }));
  p.els.risk.checked = true;
  const setting = p.els.risk.onchange();
  p.docListeners.visibilitychange(); // he looked away and back while the set ran: a read goes out
  await setting;
  release();
  await settle();
  assert.strictEqual(p.els.risk.checked, true, 'the set\'s answer is the newer');
});

// Sonic (2026-12-17): the tick never stands alone — one line of what it is for, Surasura's own (its tip's line)
test('⚙: under the tick, Surasura\'s own line of what the OK lets through; none sent, no line', async () => {
  const p = optionsPage();
  await settle();
  assert.strictEqual(p.els.riskNote.hidden, false);
  assert.strictEqual(p.els.riskNote.textContent, RISK.note, 'as sent, not Ukai\'s wording');
  const bare = optionsPage({ risk: Object.assign({}, RISK, { note: null }) });
  await settle();
  assert.strictEqual(bare.els.riskNote.hidden, true);
  const gone = optionsPage({ local: {} });
  await settle();
  assert.strictEqual(gone.els.riskNote.hidden, true, 'no tick, no line');
});

// UKAI-TIDY Q5 (Sonic's yes): Connect from the ⚙ page — the popup's own box, not "open Ukai and press Connect"
test('⚙ not connected: the popup\'s Connect box is here and its press asks Surasura; connected, the box goes', async () => {
  const p = optionsPage({ local: {} });
  await settle();
  assert.strictEqual(p.els.state.hidden, true, 'the box says it once');
  assert.strictEqual(p.els.pair.hidden, false);
  const connect = all(p.els.pair).find((e) => e.tagName === 'button' && e.textContent === 'Connect');
  assert.ok(connect, 'its Connect button');
  assert.ok(!/Open Ukai/.test(all(p.els.pair).map((e) => e.textContent).join(' ')));
  connect.onclick();
  await settle();
  assert.ok(p.sent.some((m) => m.type === 'pair'), 'the ask runs in the background, as from the popup');
  const paired = optionsPage();
  await settle();
  assert.strictEqual(paired.els.pair.hidden, true);
  assert.strictEqual(paired.els.state.hidden, false);
  assert.match(words(paired.els.state), /Connected/);
});
