// U-5: the popup's words on a YouTube page, after "Send this video to Surasura".
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

// popup/popup.js on a YouTube tab, with Surasura answering `answer` to POST /v1/youtube
async function pressSend(url, answer) {
  const els = {};
  const mk = (tag) => {
    const e = { tagName: tag, children: [], hidden: true, className: '', textContent: '', disabled: false };
    e.appendChild = (c) => { e.children.push(c); };
    return e;
  };
  const document = { getElementById: (id) => (els[id] = els[id] || mk('div')), createElement: mk };
  let needed = 0;
  const ctx = {
    document, console, Promise, Object, JSON, URL, setTimeout: () => {}, fetch: async () => { throw new Error('no network'); },
    chrome: {
      runtime: { id: 'x', sendMessage: async () => null, openOptionsPage: () => {} },
      tabs: { query: async () => [{ id: 1, url }] },
      storage: { local: { get: async () => ({ token: 'T' }) }, session: { get: async () => ({}), set: async () => {} } },
    },
    initPair: () => ({ need: () => { needed++; } }),
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('src/youtube.js'), ctx, { filename: 'youtube.js' });
  ctx.SurasuraDelivery = { postYoutube: async () => answer };
  vm.runInContext(read('popup/popup.js'), ctx, { filename: 'popup.js' });
  await settle();
  const btn = els.yt.children.find((b) => b.tagName === 'button');
  await btn.onclick();
  return { msg: els.msg, needed };
}

test('ok: it says where the videos arrive, and no longer "a second press starts it again" (Surasura refuses it now)', async () => {
  const { msg } = await pressSend('https://www.youtube.com/watch?v=abcDEF12345', { status: 'ok', queued: 1 });
  assert.strictEqual(msg.textContent, 'Sent to Surasura. It reads the video in the background; the videos arrive in New arrivals when it is done (a playlist can take a few minutes).');
  assert.strictEqual(msg.className, 'ok');
});

test('a second press while the first run goes on: Surasura\'s 409 is shown as it says it', async () => {
  const { msg } = await pressSend('https://www.youtube.com/watch?v=abcDEF12345', { status: 'refused', why: 'already reading these links' });
  assert.strictEqual(msg.textContent, 'Surasura says: already reading these links');
});

test('badtoken: the words point at Connect, and the Connect box comes up', async () => {
  const { msg, needed } = await pressSend('https://www.youtube.com/watch?v=abcDEF12345', { status: 'badtoken' });
  assert.strictEqual(msg.textContent, 'Surasura doesn\'t know this extension any more. Press Connect.');
  assert.strictEqual(msg.className, 'bad');
  assert.strictEqual(needed, 1);
});
