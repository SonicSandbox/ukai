// popup/popup.js run over a small DOM with a fake Surasura on the door and a fake tab (no browser): the harness the
// popup's end-to-end tests share (moved out of score.test.js for UKAI-POPUP's words.test.js; unchanged).
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { makeDom, loadHint } = require('./fakedom.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });
// Surasura's figure for a video not in the library (CONTRACT.md v10's example)

const FIG = { ok: true, pct: 91, band: 'ok', score: 'words', new: 23, new_words: ['怪我', '届く', '仕方', '迷惑', '約束', '勘違い', '確か', '偉い', '本当に', '頼む'],
  new_more: 13, lines: 412, partial: false, asr: false, fresh: true, why: null, study: true, source: 'page' };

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
  again = false, words = null, send = () => [200, { ok: true, queued: 1 }], finish = null,
} = {}) {
  const { document, els } = makeDom();
  const door = [], tabMsgs = [], logs = [], bg = [];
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
    if (p === '/v1/youtube') { const [c, b] = send(JSON.parse(opts.body)); return answer(c, b); }
    if (p.startsWith('/v1/words/') && words) { const [c, b] = words(p, JSON.parse(opts.body)); return answer(c, b); }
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
    // (the queue's loop never runs here; the score's asks again by itself, W14, only where a test turns `again` on)
    setTimeout: (f, ms) => (f.name === 'queueLoop' || (f.name === 'scoreAgain' && !again) ? 0 : realSet(f, Math.min(ms || 0, 5))), clearTimeout,
    fetch: fetchFn,
    chrome: {
      runtime: {
        id: 'x', openOptionsPage: () => {},
        sendMessage: async (m) => {
          if (m.type === 'runLog') { logs.push(m); return { ok: true }; }
          if (m.type === 'ytStudied') { bg.push(m); return { ok: true }; }
          if (m.type === 'ytFinishState') { bg.push(m); return { state: typeof finish === 'function' ? finish(m) : finish }; }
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
  for (const f of ['src/youtube.js', 'src/stats.js', 'src/build.js', 'src/delivery.js', 'src/yt_captions.js', 'popup/words.js', 'popup/score.js', 'popup/popup.js']) {
    vm.runInContext(read(f), ctx, { filename: f });
  }
  // the line's words in reading order (its ? left out)
  const text = (el) => el.children.map((c) => (c.nodeType === 3 ? c.textContent : c.className === 'q' ? '' : text(c))).join('');
  const statsLine = () => (els.stats.children[0] ? text(els.stats.children[0]) : '');
  const scorePosts = () => door.filter((d) => d.url.includes('/v1/score/') && d.method === 'POST').map((d) => d.body);
  const ytButtons = () => els.yt.children.filter((b) => b.tagName === 'button' && !b.hidden).map((b) => b.textContent);
  const studyYt = () => els.yt.children.find((b) => b.className === 'study');
  const studyNf = () => els.sendParts.children.find((b) => b.className === 'study');
  return { els, document, door, tabMsgs, logs, bg, local, statsLine, scorePosts, ytButtons, studyYt, studyNf };
}

module.exports = { popup, FIG, YT, VID, NF, NOT_IN, RISK_OK, CUES, settle, later };
