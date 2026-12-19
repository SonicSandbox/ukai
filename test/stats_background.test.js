// The % on Ukai's icon, wired in src/background.js (CONTRACT.md v4): set for a tab that moves to a video Surasura holds,
// from the figures kept per video (one ask per five minutes), never over Ukai's own window's ▶, off by the setting.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
const NF = 'https://www.netflix.com/watch/81947281';
const STATS = { ok: true, in_library: true, language: 'ja', pct: 72, band: 'warn', score: 'words', new: 48, new_words: ['喫茶店'],
  new_more: 47, young_words: [], young_more: 0, cards: 12, fresh: true, why: null };

function store(init) {
  const o = Object.assign({}, init);
  return { o, get: async (k) => (k == null ? Object.assign({}, o) : Object.fromEntries([].concat(k).filter((x) => x in o).map((x) => [x, o[x]]))),
    set: async (v) => { Object.assign(o, JSON.parse(JSON.stringify(v))); }, remove: async (k) => { [].concat(k).forEach((x) => delete o[x]); } };
}
// a chrome event as Chrome makes it: a filter argument throws
function event(on, name) {
  const fs_ = [];
  on[name] = (...a) => fs_.slice().map((f) => f(...a))[0];
  return { addListener: (f, ...rest) => { if (rest.length) throw new TypeError('This event does not support filters'); fs_.push(f); },
    removeListener: (f) => { const i = fs_.indexOf(f); if (i >= 0) fs_.splice(i, 1); } };
}

// `answer(url)`: Surasura's door ({status, body} or an Error: not running)
function load({ local = { token: 'T' }, session = {}, tabs = [{ id: 7, url: NF }], answer = () => ({ status: 200, body: STATS }) } = {}) {
  const on = {}, badges = {}, asked = [];
  const tabOf = (id) => { const t = tabs.find((x) => x.id === id); if (!t) throw new Error('No tab with id: ' + id); return t; };
  const badge = (key) => async (o) => { tabOf(o.tabId); (badges[o.tabId] = badges[o.tabId] || {})[key] = o.text !== undefined ? o.text : o.color; };
  const chrome = {
    storage: { local: store(local), session: store(session), onChanged: event(on, 'storage') },
    runtime: { getManifest: () => ({ version: '0.2.0', host_permissions: [], content_scripts: [] }), onMessage: event(on, 'message'),
      onStartup: event(on, 'startup'), getContexts: async () => [], sendMessage: async () => ({ ok: true }) },
    alarms: { create: () => {}, clear: async () => {}, onAlarm: event(on, 'alarm') },
    tabs: { query: async () => tabs.slice(), get: async (id) => Object.assign({}, tabOf(id)), update: async () => {}, sendMessage: async () => ({}),
      onUpdated: event(on, 'updated'), onRemoved: event(on, 'tabRemoved') },
    windows: { create: async () => ({}), get: async () => { throw new Error('No window'); }, update: async () => {}, remove: async () => {}, onRemoved: event(on, 'removed') },
    action: { setBadgeText: badge('text'), setBadgeBackgroundColor: badge('color'), setBadgeTextColor: badge('ink') },
    commands: { getAll: async () => [] },
  };
  const door = async (url) => {
    if (!url.startsWith('http://127.0.0.1:27631/')) throw new Error('refused');
    if (url.endsWith('/v1/hello')) { const a = answer(url); if (a instanceof Error) throw a; return { ok: true, status: 200, json: async () => ({ app: 'surasura', contract: 4 }) }; }
    asked.push(url);
    const a = await answer(url); // (a promise: Surasura answering late)
    if (a instanceof Error) throw a;
    return { ok: a.status === 200, status: a.status, json: async () => a.body };
  };
  const ctx = { chrome, console: { log() {} }, TextEncoder, URL, encodeURIComponent, JSON, Promise, Date, Object, Array, Set, Map, String, Number, Error,
    setTimeout, clearTimeout, fetch: door, AbortController };
  ctx.self = ctx;
  ctx.importScripts = (...names) => names.forEach((n) => vm.runInContext(read('src/' + n), ctx, { filename: n }));
  vm.createContext(ctx);
  vm.runInContext(read('src/background.js'), ctx, { filename: 'background.js' });
  const send = (m) => new Promise((resolve) => { if (!on.message(m, {}, (r) => resolve(JSON.parse(JSON.stringify(r))))) resolve(undefined); });
  return { chrome, on, badges, asked, send, tabs };
}

test('a tab moving to an episode in Surasura shows its % in its band, asked once per five minutes', async () => {
  const bg = load();
  bg.on.updated(7, { url: NF });
  await settle();
  assert.deepStrictEqual(bg.badges[7], { color: '#e7bf72', ink: '#04060a', text: '72%' });
  assert.deepStrictEqual(bg.asked, ['http://127.0.0.1:27631/v1/stats/netflix/81947281']);
  bg.on.updated(7, { url: NF + '?t=10' }); // the same video again (a seek): the kept figures, no second ask
  bg.on.alarm({ name: 'flush' });
  await settle();
  assert.strictEqual(bg.asked.filter((u) => u.includes('/v1/stats/')).length, 1);
});

test('no mark: an episode not in Surasura, no figure, Surasura not running, not connected, a page with no video', async () => {
  for (const [answer, local, url] of [
    [() => ({ status: 200, body: { ok: true, in_library: false, language: 'ja' } }), undefined, NF],
    [() => ({ status: 200, body: Object.assign({}, STATS, { pct: null }) }), undefined, NF],
    [() => new TypeError('Failed to fetch'), undefined, NF],
    [() => ({ status: 404, body: { ok: false } }), undefined, NF],
    [undefined, {}, NF],
    [undefined, undefined, 'https://www.netflix.com/browse'],
  ]) {
    const bg = load({ answer, local, tabs: [{ id: 7, url }] });
    bg.on.updated(7, { url });
    await settle();
    assert.strictEqual(bg.badges[7].text, '', url);
  }
});

test('the setting off: no mark and no ask; turned on again, the mark comes back', async () => {
  const bg = load({ local: { token: 'T', badge: false } });
  bg.on.updated(7, { url: NF });
  await settle();
  assert.deepStrictEqual([bg.badges[7].text, bg.asked.length], ['', 0]);
  await bg.chrome.storage.local.set({ badge: true });
  bg.on.storage({ badge: { oldValue: false, newValue: true } }, 'local');
  await settle();
  assert.strictEqual(bg.badges[7].text, '72%');
});

test('Ukai\'s own window keeps its ▶, and a tab closed meanwhile throws nothing', async () => {
  const bg = load({ session: { own: { 7: 90 } } });
  bg.on.updated(7, { url: NF });
  await settle();
  assert.strictEqual(bg.badges[7], undefined);
  const gone = load({ tabs: [] }); // Chrome throws "No tab with id" for a tab closed under the ask
  gone.on.updated(9, { url: NF });
  await settle();
  assert.deepStrictEqual(gone.badges, {});
});

test('the popup\'s line asks afresh through the background (one ask, the icon from it); a Send drops the kept figures', async () => {
  const bg = load();
  const r = await bg.send({ type: 'stats', tabId: 7, url: NF, fresh: true });
  assert.deepStrictEqual(r, { status: 'ok', stats: STATS });
  assert.strictEqual(bg.badges[7].text, '72%');
  assert.strictEqual(bg.asked.length, 1);
  assert.ok(bg.chrome.storage.session.o.stats['netflix:81947281']);
  assert.deepStrictEqual(await bg.send({ type: 'stats', tabId: 7, url: 'https://www.netflix.com/browse', fresh: true }), { status: 'none' });
});

test('a tab that becomes Ukai\'s own window while its figures are asked keeps its ▶', async () => {
  let release;
  const bg = load({ answer: (url) => (url.includes('/v1/stats/') ? new Promise((r) => { release = r; }) : { status: 200, body: STATS }) });
  bg.on.updated(7, { url: NF });
  await settle();
  await bg.chrome.storage.session.set({ own: { 7: 90 } }); // openOwnWindow saved it while the ask was out
  release({ status: 200, body: STATS });
  await settle();
  assert.strictEqual(bg.badges[7], undefined);
});

test('a late answer for the video the tab left never marks the next one', async () => {
  let release;
  const bg = load({ answer: (url) => (url.includes('/v1/stats/') ? new Promise((r) => { release = r; }) : { status: 200, body: STATS }) });
  bg.on.updated(7, { url: NF });
  await settle();
  bg.tabs[0].url = 'https://www.netflix.com/browse';
  release({ status: 200, body: STATS });
  await settle();
  assert.strictEqual(bg.badges[7], undefined);
});

test('figures not current: the % still (W2); Surasura too old for the line: asked once, then quiet', async () => {
  const stale = load({ answer: () => ({ status: 200, body: Object.assign({}, STATS, { fresh: false, why: 'stale: x' }) }) });
  stale.on.updated(7, { url: NF });
  await settle();
  assert.strictEqual(stale.badges[7].text, STATS.pct + '%');
  const old = load({ answer: () => ({ status: 404, body: { ok: false } }) });
  old.on.updated(7, { url: NF });
  await settle();
  old.on.alarm({ name: 'flush' });
  old.on.updated(7, { status: 'complete' });
  await settle();
  assert.strictEqual(old.asked.length, 1);
});

test('a page load clears its mark: set again from the kept figures when it completes', async () => {
  const bg = load();
  bg.on.updated(7, { url: NF });
  await settle();
  bg.badges[7].text = ''; // Chrome's reset at the page's commit
  bg.on.updated(7, { status: 'complete' });
  await settle();
  assert.deepStrictEqual([bg.badges[7].text, bg.asked.length], ['72%', 1]);
});
