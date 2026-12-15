// U-5: the popup's words on a YouTube page, after "Send this video to Surasura".
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const { makeDom, loadHint, words, hintOf } = require('./fakedom.js');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

// popup/popup.js on a YouTube tab, with Surasura answering `answer` to POST /v1/youtube; `stored`: chrome.storage.local
// (`onPost` changes it as the real postYoutube does on a 401: the token removed, lostToken written)
async function pressSend(url, answer, stored = { token: 'T' }, onPost = () => {}) {
  const { document, els } = makeDom();
  let needed = 0;
  const ctx = {
    document, console, Promise, Object, JSON, URL, setTimeout: () => {}, fetch: async () => { throw new Error('no network'); },
    chrome: {
      runtime: { id: 'x', sendMessage: async () => null, openOptionsPage: () => {} },
      tabs: { query: async () => [{ id: 1, url }] },
      storage: { local: { get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in stored).map((x) => [x, stored[x]])) }, session: { get: async () => ({}), set: async () => {} } },
    },
    initPair: () => ({ need: () => { needed++; } }),
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  loadHint(ctx);
  vm.runInContext(read('src/youtube.js'), ctx, { filename: 'youtube.js' });
  ctx.SurasuraDelivery = { postYoutube: async () => { onPost(stored); return answer; } };
  vm.runInContext(read('popup/popup.js'), ctx, { filename: 'popup.js' });
  await settle();
  const btn = els.yt.children.find((b) => b.tagName === 'button');
  await btn.onclick();
  const m = els.msg;
  // the message is one short line, its details behind a ?
  return { msg: { textContent: words(m.children[0]), hint: hintOf(m.children[0]), className: m.className }, needed };
}

test('ok: it says where the videos arrive, and no longer "a second press starts it again" (Surasura refuses it now)', async () => {
  const { msg } = await pressSend('https://www.youtube.com/watch?v=abcDEF12345', { status: 'ok', queued: 1 });
  assert.strictEqual(msg.textContent, '✓ Sent to Surasura');
  assert.strictEqual(msg.hint, 'It reads the video in the background; the videos arrive in New arrivals (a playlist can take a few minutes).');
  assert.strictEqual(msg.className, 'ok');
});

test('a second press while the first run goes on: Surasura\'s 409 is shown as it says it', async () => {
  const { msg } = await pressSend('https://www.youtube.com/watch?v=abcDEF12345', { status: 'refused', why: 'already reading these links' });
  assert.strictEqual(msg.textContent, '✗ Surasura said no');
  assert.strictEqual(msg.hint, 'already reading these links');
});

const lose = (s) => { delete s.token; s.lostToken = true; }; // a 401 for the token Ukai had

test('badtoken for a token Surasura no longer knows: "any more", and the Connect box comes up', async () => {
  const { msg, needed } = await pressSend('https://www.youtube.com/watch?v=abcDEF12345', { status: 'badtoken' }, { token: 'T' }, lose);
  assert.strictEqual(msg.textContent, '🔗 Surasura doesn\'t know Ukai any more: press Connect');
  assert.strictEqual(msg.className, 'bad');
  assert.strictEqual(needed, 1);
});

// Sonic on #22: "any more" only after a lost token; before any pairing, not connected yet
test('badtoken before any pairing (no token, none lost): "Not connected to Surasura yet", and the Connect box comes up', async () => {
  const { msg, needed } = await pressSend('https://www.youtube.com/watch?v=abcDEF12345', { status: 'badtoken' }, {});
  assert.strictEqual(msg.textContent, '🔗 Not connected: press Connect');
  assert.strictEqual(msg.className, 'bad');
  assert.strictEqual(needed, 1);
});

test('badtoken with a token lost earlier and no pairing since: still "any more"', async () => {
  const { msg } = await pressSend('https://www.youtube.com/watch?v=abcDEF12345', { status: 'badtoken' }, { lostToken: true });
  assert.strictEqual(msg.textContent, '🔗 Surasura doesn\'t know Ukai any more: press Connect');
});
