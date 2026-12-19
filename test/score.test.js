// UKAI-SCORE (CONTRACT.md v10): the score before Send in Ukai's popup — for a video NOT in Surasura, how hard it is for
// this learner, New arrivals' own estimate, asked by itself at the popup's open; and ▶ Study this now. The line's words
// for each state (①–⑤), the door calls (POST then GET while pending, 60 s at most, stopped at the popup's close), and
// the popup end to end over a fake Surasura: YouTube's ladder, Netflix's chosen track (scored again on a change), an
// older Surasura, Surasura not running, the risk tick, the day's cap, ▶ (shown only with `study`, the press pauses the
// video, a 404 hides it). Ukai fetches nothing but 127.0.0.1.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../src/stats.js');
const D = require('../src/delivery.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const { makeDom, loadHint, words, hintOf, all } = require('./fakedom.js');
const plain = (x) => JSON.parse(JSON.stringify(x));

// Surasura's figure for a video not in the library (CONTRACT.md v10's example)
const FIG = { ok: true, pct: 91, band: 'ok', score: 'words', new: 23, new_words: ['怪我', '届く', '仕方', '迷惑', '約束', '勘違い', '確か', '偉い', '本当に', '頼む'],
  new_more: 13, lines: 412, partial: false, asr: false, fresh: true, why: null, study: true, source: 'page' };
const ok = (a) => ({ status: 'ok', answer: Object.assign({}, FIG, a) });
const line = (P) => P.lead + P.pct + P.tail;

// ---- the line's words ----
test('① scoring: dim, its ? says what Surasura is doing', () => {
  const P = S.scoreParts({ status: 'scoring' }, { language: 'ja', site: 'youtube' });
  assert.deepStrictEqual([line(P), P.cls, P.study], ['⏳ scoring…', 'muted', false]);
  assert.strictEqual(P.hint, 'Surasura is counting this video\'s words against yours.');
  assert.match(S.scoreParts({ status: 'pending', pending: 'transcript' }, { language: 'ja' }).hint, /fetching its Japanese captions' text/);
});

test('② the score: ~N new · the % in its band; the ? its two figures, the words (most used first, +N more), the lines read', () => {
  const P = S.scoreParts(ok(), { language: 'ja', site: 'youtube' });
  assert.strictEqual(line(P), '📊 ~23 new · 91% known');
  assert.deepStrictEqual([P.pct, P.band, P.study, P.press, P.tick], ['91%', 'ok', true, false, false]);
  assert.strictEqual(P.hint, 'If you watch it next: about 23 words you don\'t know yet. 91% of its words you know already.\n\n' +
    '怪我 · 届く · 仕方 · 迷惑 · 約束 · 勘違い · 確か · 偉い · 本当に · 頼む · +13 more\n\n' +
    'From 412 lines of its Japanese captions. Nothing is added until you Send it.');
  // the band as Surasura sends it; an unknown band is the plain ink
  assert.strictEqual(S.scoreParts(ok({ pct: 64, band: 'warn' }), { language: 'ja' }).band, 'warn');
  assert.strictEqual(S.scoreParts(ok({ band: 'odd' }), { language: 'ja' }).band, 'plain');
});

test('② with Known score = sentences: "sentences known", and the ? speaks of sentences', () => {
  const P = S.scoreParts(ok({ score: 'sentences', pct: 78 }), { language: 'ja', site: 'netflix' });
  assert.strictEqual(line(P), '📊 ~23 new · 78% sentences known');
  assert.match(P.hint, /78% of its sentences you know already\./);
  assert.match(P.hint, /From 412 lines of its Japanese subtitles\./, 'Netflix / Disney+ say subtitles');
});

test('② the lines read: "so far" while the track still fills, "automatic captions" from YouTube\'s speech recognition', () => {
  const P = S.scoreParts(ok({ partial: true, lines: 212, new: 1, new_words: ['怪我'], new_more: 0 }), { language: 'ja', site: 'disneyplus' });
  assert.strictEqual(line(P), '📊 ~1 new so far · 91% known');
  assert.match(P.hint, /about 1 word you don't know yet/);
  assert.match(P.hint, /\n\n怪我\n\nFrom 212 lines so far of its Japanese subtitles\./);
  assert.match(S.scoreParts(ok({ asr: true }), { language: 'ja', site: 'youtube' }).hint, /From 412 lines of its automatic Japanese captions\./);
  assert.match(S.scoreParts(ok({ lines: 1 }), { language: 'zh', site: 'youtube' }).hint, /From 1 line of its Chinese captions\./);
});

test('②′ no Generate yet: "91% known · — new", the ? says Generate once, no words and no ▶', () => {
  const P = S.scoreParts(ok({ new: null, new_words: [], new_more: 0, study: false, why: 'not counted: Generate first' }), { language: 'ja' });
  assert.strictEqual(line(P), '📊 91% known · — new');
  assert.match(P.hint, /^Generate in Surasura once to count its new words\. 91% of its words you know already\./);
  assert.strictEqual(P.study, false);
  // a `study: true` with no figure is never a ▶ (nothing to study)
  assert.strictEqual(S.scoreParts(ok({ new: null, study: true }), { language: 'ja' }).study, false);
  // not current: a dash, never an old figure as today's
  assert.strictEqual(S.scoreParts(ok({ fresh: false }), { language: 'ja' }).pct, '—');
});

test('③ YouTube with no captions from the page or the player and no risk tick: "Turn on … captions", the tick the way on', () => {
  const P = S.scoreParts({ status: 'refused', kind: 'risk', why: 'Surasura\'s YouTube downloader needs your OK first' }, { language: 'ja', site: 'youtube' });
  assert.strictEqual(line(P), '📊 Turn on Japanese captions to see how hard it is');
  assert.strictEqual(P.hint, 'Or tick the box: Surasura then fetches the captions\' text by itself.');
  assert.deepStrictEqual([P.tick, P.study], [true, false]);
  const cap = S.scoreParts({ status: 'refused', kind: 'cap', why: 'Surasura fetched 20 videos\' captions by itself today.' }, { language: 'ja', site: 'youtube' });
  assert.deepStrictEqual([cap.lead, cap.press, cap.hint], ['📊 How hard is it?', true, 'Surasura fetched 20 videos\' captions by itself today.']);
});

test('④ not available: a dash and the reason (no ▶)', () => {
  const t = (r, o = { language: 'ja', site: 'youtube' }) => { const P = S.scoreParts(r, o); assert.strictEqual(P.study, false); return line(P); };
  assert.strictEqual(t({ status: 'none', none: 'no-captions' }), '— No Japanese captions');
  assert.strictEqual(t({ status: 'nocc' }), '— No Japanese captions');
  assert.strictEqual(t({ status: 'none', none: 'no-words' }), '— No words to count in its captions');
  assert.strictEqual(t({ status: 'refused', kind: 'refused', why: 'YouTube is pausing downloads until 14:20' }), '— YouTube is pausing downloads until 14:20');
  assert.strictEqual(t({ status: 'refused', kind: 'refused', why: 'Your open library is Chinese' }), '— Your open library is Chinese');
  assert.strictEqual(t({ status: 'notrack' }, { language: 'ja', site: 'netflix' }), '— Turn on Japanese subtitles to see how hard it is');
  assert.strictEqual(t({ status: 'live' }), '— Live now: no captions to count yet');
});

test('⑤ Surasura not running: "Start Surasura to see how hard it is", dim; an older Surasura: today\'s "Not in Surasura"', () => {
  const P = S.scoreParts({ status: 'offline' }, {});
  assert.deepStrictEqual([line(P), P.cls, P.study], ['⏳ Start Surasura to see how hard it is', 'muted', false]);
  for (const st of ['unsupported', 'badtoken', 'rejected', 'unasked']) {
    const Q = S.scoreParts({ status: st }, { language: 'ja' });
    assert.deepStrictEqual([line(Q), Q.plain, Q.hint], ['Not in Surasura', true, ''], st);
  }
});

test('the toolbar badge never shows a score: only a video in Surasura has a mark', () => {
  assert.deepStrictEqual(S.badge(Object.assign({ in_library: false }, FIG)), { text: '' });
  assert.doesNotMatch(read('src/background.js'), /\/v1\/score|scoreParts|postScore/);
});

// ---- the door calls ----
test.beforeEach(() => D.keepPort(27631));
const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });

test('postScore / getScore / postStudy: the loopback door, the token, the site and id in the path, the body as sent', async () => {
  const calls = [];
  const f = async (url, opts) => { calls.push([url, opts]); return answer(200, FIG); };
  const body = { schema: 1, language: 'ja', title: '喫茶店で', source: 'page', cues: [[4.1, 7.3, '今日は駅前の喫茶店で']], partial: false, asr: false };
  assert.deepStrictEqual(plain(await D.postScore('t', 'youtube', 'dQw4w9WgXcQ', body, f)), { status: 'ok', answer: FIG });
  assert.strictEqual(calls[0][0], 'http://127.0.0.1:27631/v1/score/youtube/dQw4w9WgXcQ');
  assert.deepStrictEqual([calls[0][1].method, calls[0][1].headers['X-Surasura-Token'], JSON.parse(calls[0][1].body)], ['POST', 't', body]);
  await D.getScore('t', 'disneyplus', '1b2c3d4e-0000-4000-8000-000000000001', f);
  assert.deepStrictEqual([calls[1][0], calls[1][1].method], ['http://127.0.0.1:27631/v1/score/disneyplus/1b2c3d4e-0000-4000-8000-000000000001', undefined]);
  await D.postStudy('t', 'netflix', '81947281', f);
  assert.deepStrictEqual([calls[2][0], JSON.parse(calls[2][1].body)], ['http://127.0.0.1:27631/v1/study/netflix/81947281', { schema: 1 }]);
  for (const [u] of calls) assert.match(u, /^http:\/\/127\.0\.0\.1:2763[1-5]\//);
});

test('the answers, as Ukai reads them: pending, none, each 409 kind, an older Surasura\'s 404, none asked, busy, offline', async () => {
  const st = async (code, body) => plain(await D.postScore('t', 'youtube', 'dQw4w9WgXcQ', {}, async () => answer(code, body)));
  assert.deepStrictEqual(await st(200, { ok: true, pending: 'counting' }), { status: 'pending', pending: 'counting' });
  assert.deepStrictEqual(await st(200, { ok: true, none: 'no-captions' }), { status: 'none', none: 'no-captions' });
  assert.deepStrictEqual(await st(409, { why: 'needs your OK', kind: 'risk' }), { status: 'refused', kind: 'risk', why: 'needs your OK' });
  assert.deepStrictEqual(await st(409, { why: 'twenty today', kind: 'cap' }), { status: 'refused', kind: 'cap', why: 'twenty today' });
  assert.deepStrictEqual(await st(409, { why: 'Your open library is Chinese', kind: 'refused' }), { status: 'refused', kind: 'refused', why: 'Your open library is Chinese' });
  assert.deepStrictEqual(await st(404, { ok: false, why: 'no such route' }), { status: 'unsupported' });
  assert.deepStrictEqual(plain(await D.getScore('t', 'youtube', 'dQw4w9WgXcQ', async () => answer(404, { kind: 'none' }))), { status: 'unasked' });
  assert.deepStrictEqual(await st(400, { ok: false, why: 'a line not [num, num, str]' }), { status: 'rejected', why: 'a line not [num, num, str]' });
  assert.strictEqual((await st(503, { ok: false })).status, 'busy');
  assert.strictEqual((await st(500, null)).status, 'busy');
  assert.strictEqual((await D.postScore('t', 'youtube', 'dQw4w9WgXcQ', {}, async () => { throw new TypeError('Failed to fetch'); })).status, 'offline');
  assert.strictEqual(await D.keptPort(), null, 'the port forgotten: the next ask says hello first');
  await D.keepPort(27631);
  assert.deepStrictEqual(plain(await D.postStudy('t', 'youtube', 'dQw4w9WgXcQ', async () => answer(200, { ok: true, opened: true }))), { status: 'ok', answer: { ok: true, opened: true } });
  assert.deepStrictEqual(plain(await D.postStudy('t', 'youtube', 'dQw4w9WgXcQ', async () => answer(409, { why: 'no Generate yet', kind: 'no-plan' }))),
    { status: 'refused', kind: 'no-plan', why: 'no Generate yet' });
});

test('a 401 forgets the token (the Connect box comes up)', async (t) => {
  const mem = { token: 't' };
  const had = 'chrome' in globalThis, old = globalThis.chrome;
  globalThis.chrome = { storage: { local: { get: async (k) => ({ [k]: mem[k] }), set: async (v) => { Object.assign(mem, v); }, remove: async (k) => { delete mem[k]; } } } };
  t.after(() => { if (had) globalThis.chrome = old; else delete globalThis.chrome; });
  assert.strictEqual((await D.postScore('t', 'netflix', '81947281', {}, async () => answer(401, {}))).status, 'badtoken');
  assert.deepStrictEqual(mem, { lostToken: true });
});

// a clock the loop's sleeps move (no real waiting)
function clock() {
  let t = 0;
  const slept = [];
  return { now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; }, slept };
}

test('POST then GET every 2 s while pending, until the figure', async () => {
  const c = clock();
  const gets = [];
  const r = await D.untilDone(async () => ({ status: 'pending', pending: 'counting' }),
    async () => { gets.push(c.now()); return gets.length < 3 ? { status: 'pending', pending: 'counting' } : ok(); },
    { now: c.now, sleep: c.sleep });
  assert.strictEqual(r.status, 'ok');
  assert.deepStrictEqual(gets, [2000, 4000, 6000]);
});

test('the loop stops at the popup\'s close: no GET after it', async () => {
  const c = clock();
  let open = true, gets = 0;
  const r = await D.untilDone(async () => ({ status: 'pending', pending: 'transcript' }),
    async () => { gets++; open = false; return { status: 'pending', pending: 'transcript' }; },
    { now: c.now, sleep: c.sleep, open: () => open });
  assert.deepStrictEqual([r.status, gets], ['closed', 1]);
});

test('the loop gives up after 60 s, never asking past it', async () => {
  const c = clock();
  let gets = 0;
  const steps = [];
  const r = await D.untilDone(async () => ({ status: 'pending', pending: 'transcript' }),
    async () => { gets++; return { status: 'pending', pending: 'transcript' }; },
    { now: c.now, sleep: c.sleep, step: (p) => steps.push(p.pending) });
  assert.deepStrictEqual(plain(r), { status: 'late', pending: 'transcript' });
  assert.ok(c.now() <= 60000, 'waited ' + c.now());
  assert.strictEqual(gets, 30, 'the last at 60 s');
  assert.ok(c.slept.every((ms) => ms === 2000));
  assert.strictEqual(steps.length, 31, 'each pending answer drawn');
});

// ---- the popup, end to end over a fake Surasura ----
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const VID = 'dQw4w9WgXcQ';
const NF = 'https://www.netflix.com/watch/81947283';
const NOT_IN = { ok: true, in_library: false, language: 'ja' };
const RISK_OK = { ok: true, ticked: true, words: 'I understand the risks', tip: 'For your own study only.', why: null };
const CUES = [[4.1, 7.3, '今日は駅前の喫茶店で友達と待ち合わせです'], [10.6, 13.2, 'ホットコーヒーを二つください']];
const settle = async (n = 60) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const later = async (ms = 60) => { await new Promise((r) => setTimeout(r, ms)); await settle(); };

// popup/popup.js with Surasura answering `score(method, body, calls)` / `study()` on the door; `stats` the episode line
// (or a status like 'offline'); `page` the YouTube tab's answers (ytPage / ytHeard / ytAsk) or Netflix's state
function popup(url, {
  stats = NOT_IN, hello = { app: 'surasura', contract: 10, languages: ['ja', 'zh'] }, risk = RISK_OK,
  score = () => [200, FIG], study = () => [200, { ok: true, opened: true }], yt = {}, nf = {}, store = {}, title = '駅前の喫茶店 - YouTube',
} = {}) {
  const { document, els } = makeDom();
  const door = [], tabMsgs = [], logs = [];
  let tickedNow = risk && risk.ticked;
  const local = Object.assign({ token: 'T' }, store);
  const session = {};
  const area = (o) => ({
    get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in o).map((x) => [x, o[x]])),
    set: async (v) => { Object.assign(o, v); }, remove: async (k) => { for (const x of [].concat(k)) delete o[x]; },
  });
  const fetchFn = async (u, opts = {}) => {
    const p = u.replace(/^http:\/\/127\.0\.0\.1:\d+/, '');
    door.push({ url: u, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : undefined });
    if (!/^http:\/\/127\.0\.0\.1:2763[1-5]\//.test(u)) throw new Error('not loopback: ' + u);
    if (p === '/v1/hello') { if (!hello) throw new TypeError('Failed to fetch'); return answer(200, hello); }
    if (p === '/v1/youtube/risk') {
      if (opts.method === 'POST') tickedNow = JSON.parse(opts.body).ticked;
      return risk ? answer(200, Object.assign({}, risk, { ticked: tickedNow, why: tickedNow ? null : 'needs your OK' })) : answer(404, {});
    }
    if (p.startsWith('/v1/score/')) { const [c, b] = score(opts.method || 'GET', opts.body ? JSON.parse(opts.body) : null, door); return answer(c, b); }
    if (p.startsWith('/v1/study/')) { const [c, b] = study(door); return answer(c, b); }
    if (p === '/v1/youtube') return answer(200, { ok: true, queued: 1 });
    return answer(404, { why: 'no such route' });
  };
  const ytAnswers = Object.assign({ page: { video: VID, live: false, audio: 'ja', tracks: [{ lang: 'ja', asr: true }] }, heard: null,
    ask: { asked: true, heard: { lang: 'ja', asr: true, cues: CUES }, restored: true } }, yt);
  const EP = Object.assign({ site: 'netflix', videoId: '81947283', url: NF, docTitle: 'The Confidence Man JP', info: {},
    tracks: [{ key: 'ja-key', language: 'ja', count: 2 }, { key: 'en-key', language: 'en', count: 1 }] }, nf.state || {});
  const nfCues = Object.assign({ 'ja-key': CUES, 'en-key': [[1, 2, 'Good morning']] }, nf.cues || {});
  const realSet = setTimeout;
  const ctx = {
    document, console, Promise, Object, JSON, URL, Date, Array, String, Number, Error, AbortController, encodeURIComponent,
    setTimeout: (f, ms) => (f.name === 'queueLoop' ? 0 : realSet(f, Math.min(ms || 0, 5))), clearTimeout,
    fetch: fetchFn,
    chrome: {
      runtime: {
        id: 'x', openOptionsPage: () => {},
        sendMessage: async (m) => {
          if (m.type === 'runLog') { logs.push(m); return { ok: true }; }
          if (m.type === 'stats') return typeof stats === 'string' ? { status: stats } : { status: 'ok', stats: typeof stats === 'function' ? stats() : stats };
          return { ok: true };
        },
      },
      tabs: {
        query: async () => [{ id: 1, url, title }],
        sendMessage: async (_id, m) => {
          tabMsgs.push(m);
          if (m.type === 'ytPage') return { page: ytAnswers.page };
          if (m.type === 'ytHeard') return { heard: typeof ytAnswers.heard === 'function' ? ytAnswers.heard() : ytAnswers.heard };
          if (m.type === 'ytAsk') return ytAnswers.ask;
          if (m.type === 'getState') return EP;
          if (m.type === 'getMeta') return { meta: null };
          if (m.type === 'getCues') return { cues: nfCues[m.key] };
          return { ok: true };
        },
      },
      storage: { local: area(local), session: area(session), onChanged: { addListener: () => {} } },
    },
    initPair: () => ({ need: () => {} }),
    initMining: async () => null,
  };
  ctx.self = ctx;
  document.getElementById('found').hidden = true; // as popup.html has them
  document.getElementById('seasonBtn').hidden = true;
  document.getElementById('yt').hidden = true;
  document.getElementById('track').value = 'ja-key'; // (a select shows its first option)
  vm.createContext(ctx);
  loadHint(ctx);
  for (const f of ['src/youtube.js', 'src/stats.js', 'src/delivery.js', 'src/yt_captions.js', 'popup/score.js', 'popup/popup.js']) {
    vm.runInContext(read(f), ctx, { filename: f });
  }
  // the line's words in reading order (its ? left out)
  const text = (el) => el.children.map((c) => (c.nodeType === 3 ? c.textContent : c.className === 'q' ? '' : text(c))).join('');
  const statsLine = () => (els.stats.children[0] ? text(els.stats.children[0]) : '');
  const scorePosts = () => door.filter((d) => d.url.includes('/v1/score/') && d.method === 'POST').map((d) => d.body);
  const ytButtons = () => els.yt.children.filter((b) => b.tagName === 'button' && !b.hidden).map((b) => b.textContent);
  const studyYt = () => els.yt.children.find((b) => b.className === 'study');
  const studyNf = () => els.sendParts.children.find((b) => b.className === 'study');
  return { els, door, tabMsgs, logs, local, statsLine, scorePosts, ytButtons, studyYt, studyNf };
}

test('YouTube ① then ②: the popup opens, the line says scoring, then the score; ▶ beside Send', async () => {
  let answer = null;
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } }, score: () => answer || [200, { ok: true, pending: 'counting' }] });
  await later(3);
  assert.strictEqual(p.statsLine(), '⏳ scoring…', 'at once, by itself');
  assert.strictEqual(p.els.stats.children[0].className, 'line muted');
  assert.ok(!p.ytButtons().includes('▶ Study this now'));
  answer = [200, FIG];
  await later();
  assert.strictEqual(p.statsLine(), '📊 ~23 new · 91% known');
  const band = all(p.els.stats).find((e) => e.tagName === 'b');
  assert.deepStrictEqual([band.className, band.textContent], ['band-ok', '91%']);
  assert.match(hintOf(p.els.stats.children[0]), /^If you watch it next: about 23 words/);
  assert.deepStrictEqual(p.ytButtons(), ['Send this video to Surasura', '▶ Study this now']);
  assert.notStrictEqual(p.studyYt().className, 'primary', 'Send stays the main button');
});

test('YouTube rung 1: the captions the page loaded are sent as cues (source page); the player is never asked', async () => {
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } } });
  await later();
  assert.deepStrictEqual(p.scorePosts(), [{ schema: 1, language: 'ja', title: '駅前の喫茶店', source: 'page', cues: CUES, partial: false, asr: false }]);
  assert.ok(!p.tabMsgs.some((m) => m.type === 'ytAsk'));
  const log = p.logs.find((l) => l.ev === 'score');
  assert.deepStrictEqual([log.data.site, log.data.rung, log.data.source, log.data.lines, log.data.status], ['youtube', 1, 'page', 2, 'ok'],
    'the run log says which rung answered');
});

test('YouTube rung 2: the player asked once (source player); the next popup the same day asks no more and Surasura fetches it', async () => {
  const store = {};
  const p = popup(YT, { store });
  await later();
  assert.strictEqual(p.tabMsgs.filter((m) => m.type === 'ytAsk').length, 1);
  assert.deepStrictEqual(plain(p.scorePosts()[0]).source, 'player');
  assert.strictEqual(p.scorePosts()[0].asr, true);
  assert.ok(p.local.ytScore && p.local.ytScore[VID] > 0, 'the day\'s ask kept beside ytAuto');
  const again = popup(YT, { store: { ytScore: p.local.ytScore } });
  await later();
  assert.strictEqual(again.tabMsgs.filter((m) => m.type === 'ytAsk').length, 0);
  assert.deepStrictEqual(again.scorePosts(), [{ schema: 1, language: 'ja', title: '駅前の喫茶店' }], 'rung 3: no cues, Surasura\'s fetch');
  assert.strictEqual(again.logs.find((l) => l.ev === 'score').data.source, 'download');
});

test('YouTube rung 3 without the risk tick: ③ "Turn on Japanese captions", the tick in place; ticked, the score comes by itself', async () => {
  const p = popup(YT, {
    yt: { ask: { asked: false, why: 'no player API' } }, risk: Object.assign({}, RISK_OK, { ticked: false }),
    score: (m, body, door) => (door.some((d) => d.url.endsWith('/v1/youtube/risk') && d.method === 'POST') ? [200, FIG] : [409, { kind: 'risk', why: 'needs your OK' }]),
  });
  await later();
  assert.strictEqual(p.statsLine(), '📊 Turn on Japanese captions to see how hard it is');
  assert.strictEqual(hintOf(p.els.stats.children[0]), 'Or tick the box: Surasura then fetches the captions\' text by itself.');
  const tickRow = p.els.yt.children.find((c) => c.tagName === 'label');
  assert.strictEqual(tickRow.hidden, false, 'the v8 tick, in place above Send');
  assert.ok(!p.ytButtons().includes('▶ Study this now'));
  const box = tickRow.children[0];
  box.checked = true;
  await box.onchange();
  await later();
  assert.strictEqual(p.scorePosts().length, 2, 'asked again by itself');
  assert.strictEqual(p.statsLine(), '📊 ~23 new · 91% known');
});

test('YouTube past the day\'s 20 fetches: a 📊 press, and its press asks with "press": true', async () => {
  const p = popup(YT, { yt: { ask: { asked: true, heard: null, restored: true } },
    score: (m, body) => (body && body.press ? [200, FIG] : [409, { kind: 'cap', why: 'Surasura fetched 20 videos\' captions by itself today.' }]) });
  await later();
  const b = all(p.els.stats).find((e) => e.tagName === 'button');
  assert.strictEqual(b.textContent, '📊 How hard is it?');
  await b.onclick();
  await later();
  assert.deepStrictEqual(p.scorePosts().map((x) => x.press), [undefined, true]);
  assert.strictEqual(p.statsLine(), '📊 ~23 new · 91% known');
});

test('pending: the line stays "scoring" and asks GET until the figure', async () => {
  let gets = 0;
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } },
    score: (m) => (m === 'POST' ? [200, { ok: true, pending: 'counting' }] : ++gets < 3 ? [200, { ok: true, pending: 'counting' }] : [200, FIG]) });
  await later(40);
  await later(80);
  assert.strictEqual(gets, 3);
  assert.strictEqual(p.statsLine(), '📊 ~23 new · 91% known');
});

test('an older Surasura (contract before 10): today\'s "Not in Surasura", no ▶, and the player is never asked', async () => {
  const p = popup(YT, { hello: { app: 'surasura', contract: 9, languages: ['ja'] } });
  await later();
  assert.strictEqual(p.statsLine(), 'Not in Surasura');
  assert.deepStrictEqual(p.scorePosts(), []);
  assert.ok(!p.tabMsgs.some((m) => /^yt/.test(m.type)), 'nothing asked of the page');
  assert.deepStrictEqual(p.ytButtons(), ['Send this video to Surasura']);
});

test('a v10 hello whose POST still answers 404 (no such route): "Not in Surasura", no ▶, no error', async () => {
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } }, score: () => [404, { ok: false, why: 'no such route' }] });
  await later();
  assert.strictEqual(p.statsLine(), 'Not in Surasura');
  assert.ok(!p.ytButtons().includes('▶ Study this now'));
  assert.ok(!p.els.msg || p.els.msg.hidden !== false, 'no error said');
});

test('⑤ Surasura not running: "Start Surasura to see how hard it is"; nothing asked of the page', async () => {
  const p = popup(YT, { stats: 'offline', hello: null });
  await later();
  assert.strictEqual(p.statsLine(), '⏳ Start Surasura to see how hard it is');
  assert.strictEqual(p.els.stats.children[0].className, 'line muted');
  assert.ok(!p.tabMsgs.some((m) => /^yt/.test(m.type)));
});

test('a video in Surasura: no score asked (its line is the figure); ▶ under the line only when it says `study`', async () => {
  const IN = { ok: true, in_library: true, language: 'ja', pct: 72, band: 'warn', score: 'words', new: 48, new_words: ['詐欺'], new_more: 47,
    young_words: [], young_more: 0, cards: 12, fresh: true, why: null };
  const p = popup(YT, { stats: Object.assign({ study: true }, IN) });
  await later();
  assert.deepStrictEqual(p.scorePosts(), []);
  const b = p.els.stats.children[1];
  assert.deepStrictEqual([b.tagName, b.textContent, b.className], ['button', '▶ Study this now', 'study']);
  assert.ok(!p.ytButtons().includes('▶ Study this now'), 'one ▶, under the line');
  const old = popup(YT, { stats: IN });
  await later();
  assert.strictEqual(old.els.stats.children.length, 1, 'no `study` (an older Surasura): no ▶');
});

test('a video in his Removed is not scored (its line has its figures)', async () => {
  const p = popup(YT, { stats: { ok: true, in_library: false, removed: true, can_put_back: true, language: 'ja', pct: 70, band: 'warn', score: 'words',
    new: 3, new_words: [], new_more: 0, young_words: [], young_more: 0, cards: 0, fresh: true, why: null } });
  await later();
  assert.deepStrictEqual(p.scorePosts(), []);
});

test('▶ Study this now: the press pauses the video, reads "Opening…", asks Surasura, then says where its words open', async () => {
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } }, study: () => [200, { ok: true, opened: true }] });
  await later();
  const b = p.studyYt();
  const pressing = b.onclick();
  assert.deepStrictEqual([b.textContent, b.disabled], ['⏳ Opening…', true]);
  await pressing;
  assert.deepStrictEqual(plain(p.tabMsgs.filter((m) => m.type === 'ytPause')), [{ type: 'ytPause' }]);
  assert.deepStrictEqual(p.door.filter((d) => d.url.includes('/v1/study/')).map((d) => [d.url.replace(/:\d+/, ''), d.body]),
    [['http://127.0.0.1/v1/study/youtube/dQw4w9WgXcQ', { schema: 1 }]]);
  assert.strictEqual(words(p.els.msg.children[0]), '▶ Its words open in your browser; close that tab to come back.');
  assert.strictEqual(b.textContent, '▶ Study this now');
});

test('▶ pressed on an older Surasura (404): ▶ goes; a 409 says its words; pending asks again', async () => {
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } }, study: () => [404, { why: 'no such route' }] });
  await later();
  await p.studyYt().onclick();
  await settle();
  assert.ok(!p.ytButtons().includes('▶ Study this now'));
  const q = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } }, study: () => [409, { kind: 'no-plan', why: 'Generate in Surasura first' }] });
  await later();
  await q.studyYt().onclick();
  assert.strictEqual(words(q.els.msg.children[0]), '✗ Generate in Surasura first');
  let n = 0;
  const r = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } }, study: () => (++n < 2 ? [200, { ok: true, pending: 'counting' }] : [200, { ok: true, opened: true }]) });
  await later();
  await r.studyYt().onclick();
  assert.strictEqual(n, 2);
  assert.match(words(r.els.msg.children[0]), /open in your browser/);
});

test('no ▶ without `study` in the score (no plan) and none for ④ / ⑤', async () => {
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } }, score: () => [200, Object.assign({}, FIG, { study: false })] });
  await later();
  assert.ok(!p.ytButtons().includes('▶ Study this now'));
  const none = popup(YT, { yt: { page: { video: VID, live: false, audio: 'other', tracks: [{ lang: 'en', asr: true }] } } });
  await later();
  assert.strictEqual(none.statsLine(), '— No Japanese captions');
  assert.deepStrictEqual(none.scorePosts(), []);
  assert.ok(!none.ytButtons().includes('▶ Study this now'));
  const live = popup(YT, { yt: { page: { video: VID, live: true, audio: null, tracks: [{ lang: 'ja', asr: true }] } } });
  await later();
  assert.strictEqual(live.statsLine(), '— Live now: no captions to count yet');
  assert.ok(!live.tabMsgs.some((m) => m.type === 'ytAsk'));
});

test('Send this video: the score stops and ▶ goes (the video is on its way in)', async () => {
  const p = popup(YT, { yt: { heard: { lang: 'ja', asr: false, cues: CUES } } });
  await later();
  const send = p.els.yt.children.find((b) => b.textContent === 'Send this video to Surasura');
  await send.onclick();
  await settle();
  assert.strictEqual(p.els.stats.hidden, true);
  assert.deepStrictEqual(p.ytButtons(), []);
});

// ---- Netflix / Disney+: the chosen track ----
test('Netflix ⑥: the chosen Japanese track\'s cues are scored at the open; ▶ beside Send', async () => {
  const p = popup(NF);
  await later();
  assert.deepStrictEqual(p.scorePosts(), [{ schema: 1, language: 'ja', title: 'The Confidence Man JP', source: 'page', cues: CUES, partial: false, asr: false }]);
  assert.strictEqual(p.statsLine(), '📊 ~23 new · 91% known');
  assert.match(hintOf(p.els.stats.children[0]), /From 412 lines of its Japanese subtitles\./);
  const b = p.studyNf();
  assert.strictEqual(b.hidden, false);
  await b.onclick();
  assert.deepStrictEqual(plain(p.tabMsgs.filter((m) => m.type === 'player')), [{ type: 'player', op: 'pause' }], 'the bridge pauses it');
  assert.ok(p.door.some((d) => d.url.endsWith('/v1/study/netflix/81947283')));
});

test('Netflix: another track picked is scored again; a track in a language with no library sends no cues', async () => {
  const p = popup(NF, { nf: { state: { tracks: [{ key: 'ja-key', language: 'ja', count: 2 }, { key: 'ja-cc', language: 'ja', count: 3 }, { key: 'en-key', language: 'en', count: 1 }] },
    cues: { 'ja-cc': CUES.concat([[20, 22, '（ドアの音）']]) } } });
  await later();
  p.els.track.value = 'ja-cc';
  p.els.track.onchange();
  await later();
  assert.deepStrictEqual(p.scorePosts().map((b) => b.cues.length), [2, 3]);
  p.els.track.value = 'en-key';
  p.els.track.onchange();
  await later();
  assert.strictEqual(p.scorePosts().length, 2, 'English cues never sent');
  assert.strictEqual(p.statsLine(), '— Turn on Japanese subtitles to see how hard it is');
  assert.strictEqual(p.studyNf().hidden, true);
});

test('Netflix: the open library is Chinese, the track Japanese: no cues sent; a language Surasura has no library for: none either', async () => {
  const zh = popup(NF, { stats: { ok: true, in_library: false, language: 'zh' } });
  await later();
  assert.deepStrictEqual(zh.scorePosts(), []);
  assert.strictEqual(zh.statsLine(), '— Turn on Chinese subtitles to see how hard it is');
  const noLib = popup(NF, { hello: { app: 'surasura', contract: 10, languages: ['zh'] } });
  await later();
  assert.deepStrictEqual(noLib.scorePosts(), []);
  assert.strictEqual(noLib.statsLine(), 'Not in Surasura');
});

test('every request the popup made in these flows went to 127.0.0.1 (the door\'s ports)', async () => {
  const p = popup(YT, { store: {} });
  await later();
  const q = popup(NF);
  await later();
  await q.studyNf().onclick();
  for (const d of p.door.concat(q.door)) assert.match(d.url, /^http:\/\/127\.0\.0\.1:2763[1-5]\//);
  assert.ok(p.door.length && q.door.length);
});
