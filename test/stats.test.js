// The episode line (CONTRACT.md v4): which video a tab is on, the line's words and colour, the icon's mark, the figures
// kept per video, and GET /v1/stats as src/delivery.js asks it. Nothing here counts a figure: Surasura's row's are shown.
const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/stats.js');
const D = require('../src/delivery.js');

// Surasura's answer for an episode in the library, as its route gives it (real words from its Japanese test library)
const IN = {
  ok: true, in_library: true, language: 'ja', pct: 72, band: 'warn', score: 'words', new: 48,
  new_words: ['喫茶店', '注文', '珈琲', '常連', '看板', '開店', '店長', '会計', '伝票', '砂糖'], new_more: 38,
  young_words: ['約束', '先輩'], young_more: 0, cards: 12, fresh: true, why: null,
};

test('a tab\'s address gives the video it plays on the three sites, and nothing elsewhere', () => {
  assert.deepStrictEqual(S.videoOf('https://www.netflix.com/watch/81947281?trackId=1'), { site: 'netflix', id: '81947281' });
  assert.deepStrictEqual(S.videoOf('https://www.netflix.com/jp/watch/81947281'), { site: 'netflix', id: '81947281' });
  const dp = '3f2b9c1e-7a4d-4e8f-9b0a-1c2d3e4f5a6b';
  assert.deepStrictEqual(S.videoOf('https://www.disneyplus.com/play/' + dp), { site: 'disneyplus', id: dp });
  assert.deepStrictEqual(S.videoOf('https://www.disneyplus.com/ja-jp/video/' + dp), { site: 'disneyplus', id: dp });
  assert.deepStrictEqual(S.videoOf('https://www.youtube.com/watch?v=k3GuCkTa3V4&t=42'), { site: 'youtube', id: 'k3GuCkTa3V4' });
  assert.deepStrictEqual(S.videoOf('https://m.youtube.com/watch?v=k3GuCkTa3V4'), { site: 'youtube', id: 'k3GuCkTa3V4' });
  assert.deepStrictEqual(S.videoOf('https://youtu.be/k3GuCkTa3V4'), { site: 'youtube', id: 'k3GuCkTa3V4' });
  assert.deepStrictEqual(S.videoOf('https://www.youtube.com/shorts/k3GuCkTa3V4'), { site: 'youtube', id: 'k3GuCkTa3V4' });
  for (const url of ['https://www.netflix.com/browse', 'https://www.netflix.com/title/81947281',
    'https://www.netflix.com.example.org/watch/81947281', 'https://example.org/watch/81947281',
    'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/playlist?list=PLjfPBTv1Zr1J8',
    'https://www.disneyplus.com/browse/entity-1', 'chrome://extensions', 'not a url', '', undefined]) {
    assert.strictEqual(S.videoOf(url), null, String(url));
  }
});

test('the line: the % in its band, N new and the cards; the ? lists the new words then the young ones', () => {
  const p = S.parts(IN);
  assert.deepStrictEqual([p.pct, p.band, p.known, p.rest], ['72%', 'warn', 'known', '48 new · 🃏 12 cards']);
  // each part its heading, its words on the line below, a blank line between the two (Sonic: "too condensed")
  assert.strictEqual(p.hint, '🆕 New\n喫茶店 · 注文 · 珈琲 · 常連 · 看板 · 開店 · 店長 · 会計 · 伝票 · 砂糖 · +38 more\n\n🌱 Young\n約束 · 先輩');
  // one card, none, a figure not current, no young word, Known sentences as the score shown, a band Ukai doesn't know
  assert.strictEqual(S.parts(Object.assign({}, IN, { cards: 1 })).rest, '48 new · 🃏 1 card');
  assert.strictEqual(S.parts(Object.assign({}, IN, { cards: 0 })).rest, '48 new');
  const stale = S.parts(Object.assign({}, IN, { new: null, new_words: [], new_more: 0, fresh: false, why: 'stale: x' }));
  assert.strictEqual(stale.rest, '— new · 🃏 12 cards');
  // not current: no % (a dash, never the last figure as today's), no colour, and the line says only "In Surasura"
  assert.deepStrictEqual([stale.pct, stale.band, stale.bare, stale.cards], ['—', 'plain', true, '🃏 12 cards']);
  assert.deepStrictEqual(S.badge(Object.assign({}, IN, { fresh: false })), { text: '' });
  assert.strictEqual(S.parts(IN).bare, false);
  assert.ok(stale.hint.startsWith('🆕 New\nGenerate in Surasura'));
  const none = S.parts(Object.assign({}, IN, { pct: null, band: 'plain', new: 0, new_words: [], new_more: 0, young_words: [] }));
  assert.deepStrictEqual([none.pct, none.hint], ['—', '🆕 New\nnone']);
  assert.strictEqual(S.parts(Object.assign({}, IN, { score: 'sentences' })).known, 'sentences known');
  assert.strictEqual(S.parts(Object.assign({}, IN, { band: 'purple' })).band, 'plain');
});

test('an episode out of the learning order says why it has no new count, never "Generate"', () => {
  const p = S.parts(Object.assign({}, IN, { new: null, new_words: [], new_more: 0, fresh: true, why: 'not in the learning order' }));
  assert.strictEqual(p.rest, '— new · 🃏 12 cards');
  assert.ok(!p.hint.includes('Generate') && p.hint.startsWith('🆕 New\nCounted for episodes in your learning order'), p.hint);
});

test('the icon\'s mark: the % in Surasura\'s band colour, nothing without a figure', () => {
  assert.deepStrictEqual(S.badge(IN), { text: '72%', color: '#e7bf72', ink: '#04060a' });
  assert.strictEqual(S.badge(Object.assign({}, IN, { pct: 98, band: 'ok' })).color, '#7fcf9f');
  assert.strictEqual(S.badge(Object.assign({}, IN, { pct: 100, band: 'ok' })).text, '100%');
  for (const s of [null, undefined, { ok: true, in_library: false, language: 'ja' }, Object.assign({}, IN, { pct: null })]) {
    assert.deepStrictEqual(S.badge(s), { text: '' });
  }
});

test('the badge setting is on unless turned off', () => {
  assert.strictEqual(S.badgeOn({}), true);
  assert.strictEqual(S.badgeOn({ badge: true }), true);
  assert.strictEqual(S.badgeOn({ badge: false }), false);
});

function session(init) {
  const o = Object.assign({}, init);
  return { o, get: async (k) => (k in o ? { [k]: o[k] } : {}), set: async (v) => { Object.assign(o, JSON.parse(JSON.stringify(v))); } };
}

test('figures are kept per video for five minutes, the latest few only, and dropped after a send', async () => {
  const s = session();
  const v = { site: 'netflix', id: '81947281' };
  await S.keep(s, v, IN, 1000);
  assert.deepStrictEqual(await S.kept(s, v, 1000 + S.TTL - 1), IN);
  assert.strictEqual(await S.kept(s, v, 1000 + S.TTL), null);
  assert.strictEqual(await S.kept(s, { site: 'disneyplus', id: '81947281' }, 1000), null); // another site's same id
  for (let i = 0; i < S.KEPT + 5; i++) await S.keep(s, { site: 'youtube', id: 'k3GuCkTa3V' + String.fromCharCode(65 + i) }, IN, 2000 + i);
  assert.strictEqual(Object.keys(s.o.stats).length, S.KEPT);
  assert.strictEqual(await S.kept(s, v, 2000), null); // the oldest went first
  const w = { site: 'youtube', id: 'k3GuCkTa3V' + String.fromCharCode(65 + S.KEPT + 4) };
  await S.drop(s, w);
  assert.strictEqual(await S.kept(s, w, 2000), null);
  // storage that throws (the worker's storage gone under it): nothing kept, nothing thrown
  const broken = { get: async () => { throw new Error('No storage'); }, set: async () => { throw new Error('No storage'); } };
  assert.strictEqual(await S.kept(broken, v, 0), null);
  await S.keep(broken, v, IN, 0);
  await S.drop(broken, v);
});

// GET /v1/stats as delivery asks it: Surasura already found on 27631
test.beforeEach(() => D.keepPort(27631));
const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });

test('getStats asks the loopback door with the token, the site and the id in the path', async () => {
  const calls = [];
  const r = await D.getStats('t', 'netflix', '81947281', async (url, opts) => { calls.push([url, opts]); return answer(200, IN); });
  assert.deepStrictEqual(r, { status: 'ok', stats: IN });
  assert.strictEqual(calls[0][0], 'http://127.0.0.1:27631/v1/stats/netflix/81947281');
  assert.strictEqual(calls[0][1].headers['X-Surasura-Token'], 't');
  assert.strictEqual(calls[0][1].method, undefined); // a GET: no body, no Origin to check
});

test('getStats: an older Surasura, busy, a refused token, no answer, a slow one, a body that isn\'t the contract\'s', async () => {
  assert.strictEqual((await D.getStats('t', 'youtube', 'k3GuCkTa3V4', async () => answer(404, { ok: false }))).status, 'unsupported');
  assert.strictEqual((await D.getStats('t', 'youtube', 'k3GuCkTa3V4', async () => answer(503, { ok: false, kind: 'busy' }))).status, 'busy');
  assert.strictEqual((await D.getStats('t', 'youtube', 'k3GuCkTa3V4', async () => answer(200, { ok: true }))).status, 'busy');
  assert.strictEqual((await D.getStats('t', 'youtube', 'k3GuCkTa3V4', async () => answer(200, null))).status, 'busy');
  assert.strictEqual((await D.getStats('t', 'youtube', 'k3GuCkTa3V4', async () => { throw new TypeError('Failed to fetch'); })).status, 'offline');
  assert.strictEqual(await D.keptPort(), null); // the port forgotten: the next ask says hello first
  await D.keepPort(27631);
  assert.strictEqual((await D.getStats('t', 'youtube', 'k3GuCkTa3V4', () => new Promise(() => {}), 30)).status, 'busy');
  const slowJson = { ok: true, status: 200, json: () => new Promise(() => {}) };
  assert.strictEqual((await D.getStats('t', 'youtube', 'k3GuCkTa3V4', async () => slowJson, 30)).status, 'busy');
});

test('getStats: a 401 forgets the token it was sent with', async (t) => {
  const mem = { token: 't' };
  const had = 'chrome' in globalThis;
  const old = globalThis.chrome;
  globalThis.chrome = { storage: { local: {
    get: async (k) => ({ [k]: mem[k] }), set: async (v) => { Object.assign(mem, v); }, remove: async (k) => { delete mem[k]; },
  } } };
  t.after(() => { if (had) globalThis.chrome = old; else delete globalThis.chrome; });
  assert.strictEqual((await D.getStats('t', 'netflix', '81947281', async () => answer(401, { ok: false }))).status, 'badtoken');
  assert.deepStrictEqual(mem, { lostToken: true });
});
