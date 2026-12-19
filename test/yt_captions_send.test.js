// UKAI-CAPTIONS (CONTRACT.md v11): his Send and the automatic add carry the page's own captions for the one video, so
// Surasura writes its transcript with no download. Real YouTube-shaped json3 bodies made from real Japanese and
// Chinese subtitle lines (test/fixtures/yt_*.json3, the same files as Surasura's tests/Test Resources), read by the
// real parser and guessLanguage. Every case that isn't the video's own text in the library's language falls back to
// the link alone: today's route.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../src/yt_captions.js');
const P = require('../src/parsers.js');
const D = require('../src/delivery.js');

const fx = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
const V = 'dQw4w9WgXcQ';
const heardOf = (file, asr) => { const cues = P.parseYouTube(fx(file)).cues; return { lang: 'ja', asr, cues, script: P.guessLanguage(cues) }; };
const PAGE = { video: V, live: false, audio: 'ja', tracks: [{ lang: 'ja', asr: false }, { lang: 'ja', asr: true }],
  title: '文化祭の準備　第3回', channel: 'ゆる日本語ラジオ', published: '2026-12-01', seconds: 146 };

function env(o) {
  const store = {};
  const pages = (o.pages || [PAGE]).slice();
  return {
    asks: 0,
    page: async () => (pages.length > 1 ? pages.shift() : pages[0]),
    heard: async () => o.heard || null,
    ask: async function () { this.asks++; return o.ask || { asked: true, heard: o.answer || null, restored: true }; },
    get: async (k) => store[k], set: async (k, v) => { store[k] = v; }, now: () => 1e12,
  };
}

test('a manual Japanese track the page heard goes as the v11 body: its lines, the player\'s own facts, no ask', async () => {
  const e = env({ heard: heardOf('yt_manual_ja.json3', false) });
  const r = await C.forSend(e, V, 'ja', {});
  assert.ok(r.captions, JSON.stringify(r));
  const c = r.captions;
  assert.deepStrictEqual([c.schema, c.video, c.language, c.asr, c.source, c.title, c.channel, c.published, c.seconds],
    [1, V, 'ja', false, 'page', PAGE.title, PAGE.channel, '2026-12-01', 146]);
  assert.strictEqual(c.cues.length, 53);
  assert.strictEqual(e.asks, 0, 'his Send never asks the player again');
});

test('a Chinese library sends its Chinese track (zh)', async () => {
  const cues = P.parseYouTube(fx('yt_manual_zh.json3')).cues;
  const e = env({ heard: { lang: 'zh', asr: false, cues, script: P.guessLanguage(cues) },
    pages: [Object.assign({}, PAGE, { tracks: [{ lang: 'zh-Hant', asr: false }] })] });
  const r = await C.forSend(e, V, 'zh', {});
  assert.strictEqual(r.captions.language, 'zh');
});

test('English filed as Japanese never goes as Japanese: the link alone', async () => {
  const r = await C.forSend(env({ heard: heardOf('yt_english_as_ja.json3', false) }), V, 'ja', {});
  assert.strictEqual(r.none, 'not-ja');
});

test('a machine track heard while a manual one went unheard: no captions on a Send (the download takes the manual)', async () => {
  const r = await C.forSend(env({ heard: heardOf('yt_asr_ja.json3', true) }), V, 'ja', {});
  assert.strictEqual(r.none, 'not-heard');
  const only = env({ heard: heardOf('yt_asr_ja.json3', true), pages: [Object.assign({}, PAGE, { tracks: [{ lang: 'ja', asr: true }] })] });
  assert.strictEqual((await C.forSend(only, V, 'ja', {})).captions.asr, true, 'only a machine track: it goes, marked asr');
});

test('the automatic add asks the player once a video a day; the second open does not ask again', async () => {
  const e = env({ answer: heardOf('yt_manual_ja.json3', false) });
  const r = await C.forSend(e, V, 'ja', { ask: true });
  assert.strictEqual(r.captions.source, 'player');
  assert.strictEqual(e.asks, 1);
  const again = await C.forSend(e, V, 'ja', { ask: true });
  assert.strictEqual(again.none, 'not-heard');
  assert.strictEqual(e.asks, 1, 'once a video a day');
});

test('an ask the player could not make (an ad, no API) spends nothing of the day and sends the link alone', async () => {
  const e = env({ ask: { asked: false, why: 'ad' } });
  assert.strictEqual((await C.forSend(e, V, 'ja', { ask: true })).none, 'not-heard');
  e.ask = async () => ({ asked: true, heard: heardOf('yt_manual_ja.json3', false), restored: true });
  assert.ok((await C.forSend(e, V, 'ja', { ask: true })).captions, 'asked again after the ad');
});

test('no page, another video, a live stream, no track in the language, the page changed mid-read: the link alone', async () => {
  const h = heardOf('yt_manual_ja.json3', false);
  assert.strictEqual((await C.forSend(env({ heard: h, pages: [null] }), V, 'ja', {})).none, 'no-page');
  assert.strictEqual((await C.forSend(env({ heard: h, pages: [Object.assign({}, PAGE, { video: 'AAAAAAAAAAA' })] }), V, 'ja', {})).none, 'no-page');
  assert.strictEqual((await C.forSend(env({ heard: h, pages: [Object.assign({}, PAGE, { live: true })] }), V, 'ja', {})).none, 'live');
  assert.strictEqual((await C.forSend(env({ heard: h, pages: [Object.assign({}, PAGE, { tracks: [{ lang: 'en', asr: false }] })] }), V, 'ja', {})).none, 'no-captions');
  const moved = env({ heard: h, pages: [PAGE, Object.assign({}, PAGE, { video: 'BBBBBBBBBBB' })] });
  assert.strictEqual((await C.forSend(moved, V, 'ja', {})).none, 'page-changed');
});

test('a title past 300 characters is cut, a day or a length the page lacks is null', async () => {
  const page = Object.assign({}, PAGE, { title: '文'.repeat(400), published: null, seconds: null });
  const r = await C.forSend(env({ heard: heardOf('yt_manual_ja.json3', false), pages: [page] }), V, 'ja', {});
  assert.strictEqual(r.captions.title.length, 300);
  assert.strictEqual(r.captions.published, null);
  assert.strictEqual(r.captions.seconds, null);
});

test('postYoutube sends the captions; a 400 sends the link alone once; the answer says where it came from', async () => {
  const bodies = [];
  const answers = [[400, { ok: false, why: 'captions: cues must be 1 to 20000 lines' }], [200, { ok: true, queued: 1 }]];
  const fetchFn = async (url, o) => {
    if (url.endsWith('/v1/hello')) return { status: 200, ok: true, json: async () => ({ app: 'surasura', contract: 11 }) };
    bodies.push(JSON.parse(o.body));
    const [status, j] = answers.shift();
    return { status, ok: status === 200, json: async () => j };
  };
  const caps = { schema: 1, video: V, language: 'ja', asr: false, cues: [[1, 2, 'あと三日しかないよ']] };
  const r = await D.postYoutube('t', ['https://www.youtube.com/watch?v=' + V], fetchFn, false, caps);
  assert.deepStrictEqual(r, { status: 'ok', queued: 1 });
  assert.deepStrictEqual(bodies.map((b) => !!b.captions), [true, false]);
  answers.push([200, { ok: true, queued: 1, added: 1, from: 'captions', asr: true }]);
  assert.deepStrictEqual(await D.postYoutube('t', ['https://www.youtube.com/watch?v=' + V], fetchFn, true, caps),
    { status: 'ok', queued: 1, removed: false, from: 'captions', added: 1, asr: true, hear: false });
  answers.push([200, { ok: true, queued: 0, added: 0, in: true }]);
  assert.strictEqual((await D.postYoutube('t', ['https://www.youtube.com/watch?v=' + V], fetchFn, false, caps)).in, true);
});

test('the two copies of yt_captions.js stay byte for byte equal', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f));
  assert.ok(read('yt_captions.js').equals(read('yt_captions_ukai.js')));
});

test('a long title is cut by whole characters: never half an emoji (Surasura could write no file with it)', async () => {
  const title = '文'.repeat(C.MAX_TEXT - 1) + '🎌 第3回';
  const e = env({ heard: heardOf('yt_manual_ja.json3', false), pages: [Object.assign({}, PAGE, { title })] });
  const t = (await C.forSend(e, V, 'ja', {})).captions.title;
  assert.strictEqual(Array.from(t).length, C.MAX_TEXT);
  assert.ok(t.endsWith('🎌') && !/[\ud800-\udbff](?![\udc00-\udfff])|(?:^|[^\ud800-\udbff])[\udc00-\udfff]/.test(t), t);
});

test('a length past a day (a broken page figure) goes as null, never a length Surasura refuses', async () => {
  const e = env({ heard: heardOf('yt_manual_ja.json3', false), pages: [Object.assign({}, PAGE, { seconds: 86401 })] });
  assert.strictEqual((await C.forSend(e, V, 'ja', {})).captions.seconds, null);
});
