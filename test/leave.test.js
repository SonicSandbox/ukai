// Leave the player for him (src/leave.js, the `leave` op in src/bridge.js and src/sites/netflix_page.js): on his press,
// Ukai presses the player's own back arrow in his tab and waits for the player to be gone; else today's words.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../src/leave.js');
const H = require('../src/hosts.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const WATCH = 'https://www.netflix.com/watch/80000001';
const BROWSE = 'https://www.netflix.com/browse';

// his tabs; `goneAfter[id]`: looks after the press until the address leaves /watch/ (Infinity: never)
function world(opts = {}) {
  const w = { clock: 0, did: [], slept: 0, url: {}, looks: {} };
  w.env = {
    press: async (id) => {
      w.did.push(['press', id]);
      if (opts.throws) throw new Error('boom');
      return (opts.answer && opts.answer(id)) || { ok: true };
    },
    stillPlayer: async (id) => {
      w.looks[id] = (w.looks[id] || 0) + 1;
      return w.looks[id] <= ((opts.goneAfter || {})[id] ?? 1);
    },
    sleep: async (ms) => { w.clock += ms; w.slept += ms; },
    now: () => w.clock,
  };
  return w;
}

test('Netflix\'s back arrow pressed, the player goes: on, after a moment for the site to let the video go', async () => {
  const w = world({ goneAfter: { 7: 2 } });
  assert.deepStrictEqual(await L.leavePlayers([{ id: 7, url: WATCH }], w.env), { ok: true });
  assert.deepStrictEqual(w.did, [['press', 7]]);
  assert.ok(w.slept >= L.SETTLE_MS);
});

test('two of his tabs hold a player: each is left, in turn', async () => {
  const w = world();
  assert.ok((await L.leavePlayers([{ id: 7, url: WATCH }, { id: 8, url: WATCH }], w.env)).ok);
  assert.deepStrictEqual(w.did, [['press', 7], ['press', 8]]);
});

test('a Disney+ player among them: nothing is pressed at all (his Netflix video is not left for nothing)', async () => {
  const w = world();
  const r = await L.leavePlayers([{ id: 7, url: WATCH }, { id: 8, url: 'https://www.disneyplus.com/play/abc' }], w.env);
  assert.deepStrictEqual(r, { ok: false, why: 'Ukai can press the back arrow only on Netflix, not on Disney+' });
  assert.deepStrictEqual(w.did, []);
});

test('no back control in the page: not ok, with its reason, and nothing waited for', async () => {
  const w = world({ answer: () => ({ ok: false, why: 'Ukai knows no back control on this site' }) });
  assert.deepStrictEqual(await L.leavePlayers([{ id: 7, url: WATCH }], w.env), { ok: false, why: 'Ukai knows no back control on this site' });
  assert.strictEqual(w.slept, 0);
});

test('the first tab cannot be left: the second is not touched', async () => {
  const w = world({ answer: (id) => (id === 7 ? { ok: false, why: 'Netflix\'s back arrow was not found' } : null) });
  assert.strictEqual((await L.leavePlayers([{ id: 7, url: WATCH }, { id: 8, url: WATCH }], w.env)).ok, false);
  assert.deepStrictEqual(w.did, [['press', 7]]);
});

test('pressed, but the player stays: not ok after 10 s (today\'s words follow)', async () => {
  const w = world({ goneAfter: { 7: Infinity } });
  assert.deepStrictEqual(await L.leavePlayers([{ id: 7, url: WATCH }], w.env), { ok: false, why: 'the player did not close' });
  assert.ok(w.clock > L.GONE_MS && w.clock < L.GONE_MS + 1000);
});

test('the page throws, or nothing to leave', async () => {
  assert.strictEqual((await L.leavePlayers([{ id: 7, url: WATCH }], world({ throws: true }).env)).why, 'boom');
  const w = world();
  assert.deepStrictEqual(await L.leavePlayers([], w.env), { ok: true });
  assert.strictEqual(w.slept, 0);
});

test('the popup\'s env: the page\'s answer, a page with no content script, and the address telling when it has gone', async () => {
  const replies = { 1: { result: { ok: true } }, 2: { error: 'the page did not answer' }, 3: null };
  const urls = { 1: WATCH, 2: BROWSE };
  const chrome = {
    tabs: {
      sendMessage: async (id, m) => {
        assert.deepStrictEqual(m, { type: 'player', op: 'leave' });
        if (id === 4) throw new Error('Could not establish connection. Receiving end does not exist.');
        return replies[id];
      },
      get: async (id) => { if (!(id in urls)) throw new Error('No tab with id'); return { id, url: urls[id] }; },
    },
  };
  const env = L.chromeEnv(chrome, H);
  assert.deepStrictEqual(await env.press(1), { ok: true });
  assert.deepStrictEqual(await env.press(2), { ok: false, why: 'the page did not answer' });
  assert.deepStrictEqual(await env.press(3), { ok: false, why: 'no answer from the page' });
  assert.deepStrictEqual(await env.press(4), { ok: false, why: 'no answer from the page' });
  assert.strictEqual(await env.stillPlayer(1), true);
  assert.strictEqual(await env.stillPlayer(2), false);
  assert.strictEqual(await env.stillPlayer(9), false); // closed: gone too
});

// src/sites/netflix_page.js in a fake page. `controls`: the move that makes the player's controls appear (0: there
// already; Infinity: never). The back arrow is a button inside a [data-uia] wrapper, as Netflix draws it.
function netflixPage(controls, wrapperIsButton) {
  let moves = 0;
  const clicked = [];
  const button = { tag: 'button', matches: (s) => s === 'button', click: () => clicked.push('button') };
  const wrapper = wrapperIsButton ? button : {
    tag: 'div', matches: () => false, querySelector: (s) => (s === 'button' ? button : null), click: () => clicked.push('wrapper'),
  };
  const video = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    dispatchEvent: (e) => { if (e.type === 'mousemove') moves++; },
  };
  const document = {
    body: video,
    querySelector: (s) => {
      if (s === 'video') return video;
      if (s.includes('control-nav-back')) return moves >= controls ? wrapper : null;
      return null;
    },
  };
  const ctx = { document, console: { log() {} }, setTimeout: (f) => setImmediate(f), Promise };
  ctx.window = ctx;
  ctx.MouseEvent = function (type, init) { this.type = type; Object.assign(this, init); };
  vm.createContext(ctx);
  vm.runInContext(read('src/sites/netflix_page.js'), ctx, { filename: 'netflix_page.js' });
  return { leave: () => ctx.window.__surasuraPlayer.leave(), clicked, moves: () => moves };
}

test('Netflix: the back arrow showing is pressed (the button, not its wrapper)', async () => {
  const p = netflixPage(0, false);
  assert.deepStrictEqual(plain(await p.leave()), { ok: true });
  assert.deepStrictEqual(p.clicked, ['button']);
  assert.strictEqual(p.moves(), 0);
});

test('Netflix: controls hidden: a mouse move over the video wakes them, then the arrow is pressed', async () => {
  const p = netflixPage(2, true);
  assert.deepStrictEqual(plain(await p.leave()), { ok: true });
  assert.deepStrictEqual(p.clicked, ['button']);
  assert.strictEqual(p.moves(), 2);
});

test('Netflix: no back arrow after 2 s of trying: not ok, nothing pressed', async () => {
  const p = netflixPage(Infinity, false);
  assert.deepStrictEqual(plain(await p.leave()), { ok: false, why: 'Netflix\'s back arrow was not found' });
  assert.deepStrictEqual(p.clicked, []);
  assert.strictEqual(p.moves(), 20);
});

// src/bridge.js after a site file: the `leave` command from the content script, answered by postMessage
async function bridgeLeave(site) {
  let onMsg = null;
  const posted = [];
  const ctx = { console: { log() {} }, document: { querySelectorAll: () => [] }, Promise, String, Array };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.__surasuraPlayer = site;
  ctx.addEventListener = (t, f) => { onMsg = f; };
  ctx.postMessage = (m) => posted.push(m);
  vm.createContext(ctx);
  vm.runInContext(read('src/bridge.js'), ctx, { filename: 'bridge.js' });
  // the page's own window, as the script sees it (inside the context, not the sandbox object)
  await onMsg({ source: vm.runInContext('window', ctx), data: { source: 'surasura-cmd', id: 1, op: 'leave' } });
  return plain(posted[0]);
}

test('Disney+ (its page file has no back control): the bridge says so, and the popup keeps today\'s words', async () => {
  const r = await bridgeLeave({});
  assert.deepStrictEqual(r.result, { ok: false, why: 'Ukai knows no back control on this site' });
  const n = await bridgeLeave({ leave: async () => ({ ok: true }) });
  assert.deepStrictEqual(n.result, { ok: true });
});

test('only the popup presses it: the background and the recorders never send the leave command', () => {
  for (const f of ['src/background.js', 'offscreen/offscreen.js', 'src/walk.js', 'src/season.js', 'src/auto.js']) {
    assert.ok(!/'leave'|leavePlayers/.test(read(f)), f);
  }
  assert.ok(!/leave/.test(read('src/sites/disneyplus_page.js')), 'Disney+ has no back control yet');
});
