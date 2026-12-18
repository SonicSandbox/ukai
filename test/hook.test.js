// Runs hook.js and content.js against a stubbed page: a subtitle response must arrive as a track in the popup state.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
const fx = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');

test('fetch response with TTML -> hook -> content script -> state/cues', async () => {
  const listeners = [];
  const win = {
    postMessage(m) { setImmediate(() => listeners.forEach((l) => l({ source: win, data: m }))); },
    addEventListener(t, l) { if (t === 'message') listeners.push(l); },
  };
  const ttml = fx('sample.ttml');
  win.fetch = async () => ({
    url: 'https://x.nflxvideo.net/sub?o=1',
    headers: { get: (h) => ({ 'content-type': 'application/octet-stream', 'content-length': String(ttml.length) }[h]) },
    clone() { return { arrayBuffer: async () => new TextEncoder().encode(ttml).buffer }; },
  });
  win.XMLHttpRequest = function () {}; win.XMLHttpRequest.prototype.open = function () {};
  let onMsg;
  const ctx = vm.createContext({
    window: win, XMLHttpRequest: win.XMLHttpRequest, JSON, TextDecoder, Uint8Array, console: { log() {}, warn() {} },
    setInterval() {}, setImmediate, Date, Object, Array, Set, Map, JSON_: JSON,
    document: { title: 'Netflix', querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    location: { href: 'https://www.netflix.com/watch/81234567?x=1', hostname: 'www.netflix.com' },
    chrome: { runtime: { onMessage: { addListener(f) { onMsg = f; } } } },
  });
  ctx.self = ctx;
  vm.runInContext(src('hook.js'), ctx);
  for (const f of ['parsers.js', 'sites/netflix.js', 'watch_log.js', 'content.js']) vm.runInContext(src(f), ctx);
  await win.fetch('https://x.nflxvideo.net/sub?o=1');
  await new Promise((r) => setTimeout(r, 30));
  let st; onMsg({ type: 'getState' }, null, (s) => (st = s));
  assert.strictEqual(st.videoId, '81234567');
  assert.strictEqual(st.tracks.length, 1);
  assert.strictEqual(st.tracks[0].language, 'ja');
  assert.strictEqual(st.tracks[0].count, 3);
  let c; onMsg({ type: 'getCues', key: st.tracks[0].key }, null, (r) => (c = r));
  assert.strictEqual(c.cues[0][2], 'こんにちは、元気？');
});

// ---- YouTube (UKAI-SCORE, CONTRACT.md v10): the hook hears the player's own caption answers, and nothing else there ----
const J3 = fx('sample.json3');
const TT = 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=ja&fmt=json3&pot=abc';
function youtubePage() {
  const posted = [];
  let clones = 0;
  const listeners = [];
  const win = {
    postMessage(m) { posted.push(m); setImmediate(() => listeners.forEach((l) => l({ source: win, data: m }))); },
    addEventListener(t, l) { if (t === 'message') listeners.push(l); },
    location: { href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', hostname: 'www.youtube.com', origin: 'https://www.youtube.com' },
  };
  const pageFetches = [];
  win.fetch = async (u) => {
    pageFetches.push(String(u));
    const body = String(u).includes('/api/timedtext') ? J3 : String(u).includes('ttml') ? fx('sample.ttml') : '{"responseContext":{}}';
    return {
      url: String(u), ok: true, status: 200,
      headers: { get: (h) => ({ 'content-type': 'application/json; charset=UTF-8', 'content-length': String(body.length) }[h]) },
      clone() { clones++; return { text: async () => body, arrayBuffer: async () => new TextEncoder().encode(body).buffer }; },
    };
  };
  const xhrs = [];
  win.XMLHttpRequest = function () { this.l = {}; xhrs.push(this); };
  win.XMLHttpRequest.prototype.open = function (m, u) { this.u = u; };
  win.XMLHttpRequest.prototype.addEventListener = function (t, f) { this.l[t] = f; };
  const parsed = [];
  const ctx = vm.createContext({
    window: win, XMLHttpRequest: win.XMLHttpRequest, location: win.location, URL, TextDecoder, Uint8Array,
    JSON: Object.assign(Object.create(JSON), { parse: (...a) => { parsed.push(1); return JSON.parse(...a); } }), console,
  });
  ctx.self = ctx;
  vm.runInContext(src('hook.js'), ctx);
  return { win, ctx, posted, xhrs, clones: () => clones, pageFetches, listeners };
}

test('YouTube: the player\'s /api/timedtext answer (fetch) is handed on as `timedtext` with its address; nothing else is cloned', async () => {
  const p = youtubePage();
  await p.win.fetch('https://www.youtube.com/youtubei/v1/player?key=x'); // the page's own JSON traffic
  await p.win.fetch('https://www.youtube.com/s/player/abc/ttml-sample'); // TTML elsewhere on YouTube: not its rule there
  assert.strictEqual(p.clones(), 0, 'nothing but a caption answer is read');
  await p.win.fetch(TT);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(p.clones(), 1);
  assert.deepStrictEqual(p.posted.map((m) => [m.source, m.kind, m.url]), [['surasura-hook', 'timedtext', TT]]);
  assert.strictEqual(p.posted[0].body, J3);
  assert.deepStrictEqual(p.pageFetches, ['https://www.youtube.com/youtubei/v1/player?key=x', 'https://www.youtube.com/s/player/abc/ttml-sample', TT],
    'the hook never fetches anything itself');
});

test('YouTube: an XHR caption answer (a relative address) is heard; an XHR elsewhere gets no listener at all', () => {
  const p = youtubePage();
  const other = new p.win.XMLHttpRequest();
  other.open('POST', '/youtubei/v1/log_event');
  assert.deepStrictEqual(Object.keys(other.l), [], 'no listener on the page\'s other requests');
  const cc = new p.win.XMLHttpRequest();
  cc.open('GET', '/api/timedtext?v=dQw4w9WgXcQ&lang=ja&kind=asr&fmt=srv3');
  Object.assign(cc, { responseType: '', status: 200, responseText: fx('sample.srv3'), responseURL: '' });
  cc.l.load();
  assert.strictEqual(p.posted.length, 1);
  assert.strictEqual(p.posted[0].kind, 'timedtext');
  assert.strictEqual(p.posted[0].url, 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=ja&kind=asr&fmt=srv3');
});

test('YouTube: the Netflix manifest reader (JSON.parse) is not put on YouTube\'s page', () => {
  const p = youtubePage();
  assert.ok(p.ctx.JSON.parse.toString().includes('parsed.push'), 'JSON.parse left as the page had it');
});

test('elsewhere the timedtext rule does nothing: a json3 body on Netflix is no subtitle (its TTML / WebVTT sniff unchanged)', async () => {
  const posted = [];
  const win = { postMessage(m) { posted.push(m); }, addEventListener() {}, location: { href: 'https://www.netflix.com/watch/1', hostname: 'www.netflix.com' } };
  win.fetch = async (u) => ({
    url: u, ok: true, status: 200, headers: { get: (h) => ({ 'content-type': 'application/octet-stream', 'content-length': String(J3.length) }[h]) },
    clone() { return { arrayBuffer: async () => new TextEncoder().encode(J3).buffer }; },
  });
  win.XMLHttpRequest = function () {}; win.XMLHttpRequest.prototype.open = function () {};
  const ctx = vm.createContext({ window: win, XMLHttpRequest: win.XMLHttpRequest, location: win.location, URL, JSON, TextDecoder, Uint8Array });
  vm.runInContext(src('hook.js'), ctx);
  await win.fetch('https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=ja'); // (an address alone makes nothing a subtitle)
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(posted, []);
});
