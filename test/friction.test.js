// FRICTION-UKAI (CONTRACT.md v12): Ukai's popup with no hold sentence (YouTube's wait is one small ⏳ whose tip says it),
// a link sent in the wait kept by Surasura, the line back after a Send (W5), where a title is (W1 / W8 / W10), the
// icon's mark (W2 / W3a / W13), the score that never gives up while the popup is open (W14), and ✓ Known on a new word
// (ANTICIPATE a). Real words: 蜘蛛の糸's (Test Resources/ja) and the night market's (Test Resources/zh).
const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/stats.js');
const D = require('../src/delivery.js');
const { all, hintOf, words } = require('./fakedom.js');
const { popup, FIG, YT, RISK_OK, later } = require('./popuphost.js');

const JA = [['極楽', 'ゴクラク'], ['御釈迦様', 'オシャカサマ'], ['蓮池', 'ハスイケ']];
const IN = { ok: true, in_library: true, language: 'ja', pct: 88, band: 'ok', score: 'words', new: 3, new_words: JA.map((p) => p[0]),
  new_more: 0, new_list: JA, new_list_more: 0, young_words: [], young_more: 0, cards: 0, fresh: true, why: null, tier: 'now' };
const HOLD = { until: 1797700000, tip: 'YouTube says wait: in by itself after Sat 19:32' };
const SENTENCE = /keeps nothing|send it again|prove|bot/i; // the hold's old sentence, never on screen again
const text = (el) => el.children.map((c) => (c.nodeType === 3 ? c.textContent : c.className === 'q' ? '' : text(c))).join('');
const f = (status, body, seen) => async (url, opts) => { if (seen) seen.push([url, opts]); return { status, json: async () => body }; };

// ---- the line's parts (src/stats.js) ----

test('W1: a Finished title shows its % and 🏁 Finished in the line, never "— new" nor "learning order"', () => {
  const p = S.parts(Object.assign({}, IN, { tier: 'graduated', new: null, new_list: [], new_words: [], why: 'not in the order' }));
  assert.strictEqual(`${p.pct} ${p.known} · ${p.rest}`, '88% known · 🏁 Finished');
  assert.ok(!p.hint.includes('learning order'), p.hint);
  assert.strictEqual(p.bare, false);
  // no figure (its estimate failed): the line still says where it is, and nothing asks again (no `pending`)
  const bare = S.parts(Object.assign({}, IN, { tier: 'graduated', pct: null, new: null, new_list: [] }));
  assert.deepStrictEqual([bare.bare, bare.finished, bare.pending], [true, true, '']);
});

test('W8 + ANTICIPATE (e): the ✓\'s tip names the tier, and the % when it came in once it moved', () => {
  assert.strictEqual(S.where(IN), 'In Surasura · NOW');
  assert.strictEqual(S.where(Object.assign({}, IN, { tier: 'arrivals' })), 'In Surasura · 🆕 New arrivals');
  assert.strictEqual(S.where(Object.assign({}, IN, { tier: 'goal', since: { pct: 71, day: 'Nov 3' } })), 'In Surasura · 6+ Months\n↑ 71% → 88% since Nov 3');
  assert.strictEqual(S.where(Object.assign({}, IN, { since: { pct: 90, day: 'Nov 3' } })), 'In Surasura · NOW\n↓ 90% → 88% since Nov 3');
  // unchanged, a tier Ukai doesn't know, his Removed, a `since` that isn't the contract's: no extra words
  assert.strictEqual(S.where(Object.assign({}, IN, { since: { pct: 88, day: 'Nov 3' } })), 'In Surasura · NOW');
  assert.strictEqual(S.where(Object.assign({}, IN, { tier: 'attic' })), 'In Surasura');
  assert.strictEqual(S.where(Object.assign({}, IN, { removed: true, in_library: false })), 'In Surasura\'s Removed');
  assert.strictEqual(S.where(Object.assign({}, IN, { since: { pct: '71', day: 'Nov 3' } })), 'In Surasura · NOW');
  assert.strictEqual(S.parts(IN).where, 'In Surasura · NOW');
});

test('held: a video kept through YouTube\'s wait reads "⏳ after YouTube\'s wait", never the hold\'s sentence', () => {
  const p = S.parts({ in_library: true, language: 'ja', pct: null, band: 'plain', new: null, fresh: true, pending: 'held' });
  assert.strictEqual(p.pending, '⏳ after YouTube\'s wait');
  assert.ok(!SENTENCE.test(p.hint) && !SENTENCE.test(p.pending));
});

test('W2 / W13 / W3a: the mark shows the % stale too, for a Removed video, and a kept score\'s for one not in Surasura', () => {
  assert.strictEqual(S.badge(Object.assign({}, IN, { fresh: false })).text, '88%');
  assert.strictEqual(S.badge(Object.assign({}, IN, { in_library: false, removed: true })).text, '88%');
  const notIn = { in_library: false, language: 'ja' };
  assert.strictEqual(S.badge(notIn).text, '');
  assert.strictEqual(S.badge(notIn, FIG).text, '91%');
  assert.strictEqual(S.badge(notIn, FIG).color, S.BAND.ok);
  assert.strictEqual(S.badge(notIn, Object.assign({}, FIG, { pct: null })).text, '', 'no figure: never guessed');
  assert.strictEqual(S.badge(notIn, Object.assign({}, FIG, { fresh: false })).text, '', 'as the score line: a stale score shows a dash');
  assert.strictEqual(S.badge(IN, { pct: 12, band: 'warn' }).text, '88%', 'in Surasura: its own %, never the score\'s');
});

test('W14: no score state tells him to open Ukai again or press again; the ones that can change are asked again', () => {
  for (const st of ['scoring', 'pending', 'none', 'nocc', 'live', 'notrack', 'captions', 'offline', 'busy', 'late', 'unsupported']) {
    const P = S.scoreParts({ status: st }, { language: 'ja', site: 'youtube' });
    assert.ok(!/open Ukai again|press again/i.test(P.lead + ' ' + P.hint), st + ': ' + P.lead + ' / ' + P.hint);
  }
  const held = S.scoreParts({ status: 'refused', kind: 'held', why: 'YouTube says wait: in by itself after Sat 19:32' }, { language: 'ja', site: 'youtube' });
  assert.strictEqual(held.lead, '📊 Turn on Japanese captions to see how hard it is');
  assert.ok(!held.hint.includes('YouTube says wait'), 'the wait is the risk box\'s ⏳, never a sentence here');
  assert.deepStrictEqual(['offline', 'busy', 'late', 'captions', 'notrack', 'live'].map((s) => S.again({ status: s })), [true, true, true, true, true, true]);
  assert.strictEqual(S.again({ status: 'refused', kind: 'held' }), true);
  assert.deepStrictEqual(['ok', 'none', 'nocc', 'unsupported', 'badtoken'].map((s) => S.again({ status: s })), [false, false, false, false, false]);
  assert.strictEqual(S.again({ status: 'refused', kind: 'risk' }), false, 'the tick is his: its own again() asks after it');
});

// ---- the door's v12 fields (src/delivery.js) ----

test('v12: the Send\'s `held`, a 409\'s kind, the risk read\'s `hold`, the subtitle\'s `tier`', async () => {
  D.keepPort(27631);
  assert.deepStrictEqual(await D.postYoutube('t', ['u'], f(200, { ok: true, queued: 1, held: true })), { status: 'ok', queued: 1, held: true });
  assert.strictEqual((await D.postYoutube('t', ['u'], f(409, { ok: false, why: 'wait', kind: 'held' }))).kind, 'held');
  const risk = Object.assign({}, RISK_OK, { hold: HOLD });
  assert.deepStrictEqual((await D.youtubeRisk('t', f(200, risk))).hold, HOLD);
  assert.strictEqual((await D.youtubeRisk('t', f(200, Object.assign({}, risk, { hold: { until: 1 } })))).hold, null, 'no tip: no mark');
  assert.strictEqual((await D.post({}, 't', f(200, { ok: true, added: true, item: 4, tier: 'arrivals' }))).tier, 'arrivals');
  assert.ok(!('tier' in (await D.post({}, 't', f(200, { ok: true, added: true, item: 4 })))), 'an older Surasura: no tier');
});

test('ANTICIPATE (a): markWord / undoMark post the journey\'s own marks; an older Surasura is "unsupported"', async () => {
  D.keepPort(27631);
  const seen = [];
  assert.deepStrictEqual(await D.markWord('t', 'ja', '極楽', f(200, { ok: true, done: 1, undo_id: 'ab12.3' }, seen)), { status: 'ok', undo_id: 'ab12.3' });
  assert.strictEqual(seen[0][0], 'http://127.0.0.1:27631/v1/words/mark');
  assert.deepStrictEqual(JSON.parse(seen[0][1].body), { schema: 1, lang: 'ja', word: '極楽', mark: 'known' });
  assert.strictEqual(seen[0][1].headers['X-Surasura-Token'], 't');
  assert.deepStrictEqual(await D.undoMark('t', 'zh', 'ab12.3', f(200, { ok: true, done: 1 }, seen)), { status: 'ok' });
  assert.deepStrictEqual(JSON.parse(seen[1][1].body), { schema: 1, lang: 'zh', undo_id: 'ab12.3' });
  assert.strictEqual((await D.markWord('t', 'ja', '極楽', f(404, {}))).status, 'unsupported');
  assert.strictEqual((await D.markWord('t', 'ja', '極楽', f(503, {}))).status, 'busy');
  assert.deepStrictEqual(await D.undoMark('t', 'ja', 'x.1', f(400, { ok: false, why: 'That Undo is from before Surasura was opened again.' })),
    { status: 'refused', why: 'That Undo is from before Surasura was opened again.' });
  assert.strictEqual((await D.markWord('t', 'ja', '極楽', async () => { throw new Error('x'); })).status, 'offline');
});

// ---- the popup ----

const ytBox = (p) => p.els.yt;
const holdOf = (p) => all(ytBox(p)).find((e) => e.className === 'hold');

test('the hold: one small ⏳ beside Send, its tip the few words; no sentence anywhere in the popup', async () => {
  const p = popup(YT, { risk: Object.assign({}, RISK_OK, { hold: HOLD }) });
  await later();
  const h = holdOf(p);
  assert.ok(h && !h.hidden, 'the ⏳ shows');
  assert.strictEqual(h.textContent, '⏳');
  assert.strictEqual(h.dataset.hint, HOLD.tip);
  assert.ok(p.ytButtons().includes('Send this video to Surasura'), 'Send stays: the video is kept, not refused');
  assert.strictEqual(ytBox(p).children[ytBox(p).children.length - 1], h, 'after the buttons, never a line of its own');
  assert.ok(!SENTENCE.test(text(p.document.body)), text(p.document.body));
  // no wait: no ⏳
  const q = popup(YT);
  await later();
  assert.ok(!holdOf(q) || holdOf(q).hidden);
});

test('a Send in the wait: "✓ Sent to Surasura" + ⏳ (its tip), then the line comes back as "⏳ after YouTube\'s wait" (W5)', async () => {
  let sent = false, landed = false;
  const p = popup(YT, {
    risk: Object.assign({}, RISK_OK, { hold: HOLD }),
    stats: () => (landed ? IN : sent ? { ok: true, in_library: true, language: 'ja', pct: null, band: 'plain', new: null, fresh: true, pending: 'held' }
      : { ok: true, in_library: false, language: 'ja' }),
    send: () => { sent = true; return [200, { ok: true, queued: 1, held: true }]; },
  });
  await later();
  p.els.yt.children.find((b) => b.tagName === 'button' && b.textContent === 'Send this video to Surasura').onclick();
  await later(200);
  const line = p.els.msg.children[0];
  assert.strictEqual(words(line), '✓ Sent to Surasura');
  assert.strictEqual(hintOf(line), null, 'no explainer');
  const mark = line.children.find((c) => c.className === 'hold');
  assert.strictEqual(mark.dataset.hint, HOLD.tip);
  assert.strictEqual(p.statsLine(), '✓ In Surasura · ⏳ after YouTube\'s wait');
  assert.ok(!SENTENCE.test(text(p.document.body)));
  landed = true; // (the wait ended, the video came in: the line's ask-again stops)
  await later(100);
});

test('UKAI-CAPTIONS\' explainer is gone: a page without captions sends as "✓ Sent to Surasura", nothing behind a ?', async () => {
  const p = popup(YT, { hello: { app: 'surasura', contract: 12, languages: ['ja'] }, yt: { page: { video: 'dQw4w9WgXcQ', live: false, audio: 'ja', tracks: [] }, ask: null } });
  await later();
  p.els.yt.children.find((b) => b.tagName === 'button' && b.textContent === 'Send this video to Surasura').onclick();
  await later(100);
  const line = p.els.msg.children[0];
  assert.strictEqual(words(line), '✓ Sent to Surasura');
  assert.strictEqual(hintOf(line), null);
  assert.ok(!/downloads them|no Japanese captions/.test(text(p.document.body)));
});

test('W5: a plain Send brings the line back by itself: the run\'s "getting its transcript" once Surasura has the link, then its %', async () => {
  let asks = 0, done = false;
  const p = popup(YT, { stats: () => (done ? IN : ++asks > 3 ? { ok: true, in_library: true, language: 'ja', pct: null, band: 'plain', new: null, fresh: true, pending: 'transcript' }
    : { ok: true, in_library: false, language: 'ja' }) });
  await later();
  p.els.yt.children.find((b) => b.tagName === 'button' && b.textContent === 'Send this video to Surasura').onclick();
  await later(300);
  assert.strictEqual(p.statsLine(), '✓ In Surasura · ⏳ getting its transcript');
  assert.ok(!p.els.stats.hidden);
  done = true; // counted: the line's own ask-again carries it to the % (and stops)
  await later(100);
  assert.strictEqual(p.statsLine(), '✓ 88% known · 3 new ›');
});

test('W8: the ✓\'s tip is "In Surasura · NOW"', async () => {
  const p = popup(YT, { stats: IN });
  await later();
  const ok = all(p.els.stats).find((e) => e.className === 'ok');
  assert.strictEqual(ok.dataset.hint, 'In Surasura · NOW');
});

test('W14: a score that met YouTube\'s wait is asked again by itself while the popup is open, then shows its figure', async () => {
  let n = 0;
  const p = popup(YT, { again: true, score: () => (++n === 1 ? [409, { ok: false, kind: 'held', why: HOLD.tip }] : [200, FIG]) });
  await later(200);
  assert.ok(n >= 2, 'asked again with nothing pressed');
  assert.ok(p.statsLine().startsWith('📊 ~23 new'), p.statsLine());
});

test('ANTICIPATE (a): ✓ on a new word marks it Known in Surasura, its ↩ takes it back; an older Surasura shows none', async () => {
  const posts = [];
  const p = popup(YT, { stats: IN, hello: { app: 'surasura', contract: 12, languages: ['ja'] },
    words: (route, body) => { posts.push([route, body]); return [200, route.endsWith('/mark') ? { ok: true, done: 1, undo_id: 's1.4' } : { ok: true, done: 1 }]; } });
  await later();
  const marks = all(p.els.stats).filter((e) => e.tagName === 'button' && e.className === 'mark');
  assert.strictEqual(marks.length, 3, 'one ✓ a new word');
  const b = marks[0];
  assert.strictEqual(b.dataset.hint, 'I know it');
  await b.onclick();
  assert.deepStrictEqual(posts[0], ['/v1/words/mark', { schema: 1, lang: 'ja', word: '極楽', mark: 'known' }]);
  assert.strictEqual(b.textContent, '↩');
  const li = all(p.els.stats).find((e) => e.tagName === 'li' && e.children.includes(b));
  assert.strictEqual(li.className, 'known');
  await b.onclick();
  assert.deepStrictEqual(posts[1], ['/v1/words/undo', { schema: 1, lang: 'ja', undo_id: 's1.4' }]);
  assert.strictEqual(b.textContent, '✓');
  assert.strictEqual(li.className, '');
  const old = popup(YT, { stats: IN }); // contract 10
  await later();
  assert.strictEqual(all(old.els.stats).filter((e) => e.className === 'mark').length, 0);
});

test('ANTICIPATE (a): a mark Surasura couldn\'t write keeps the ✓ and says why in its tip', async () => {
  const p = popup(YT, { stats: IN, hello: { app: 'surasura', contract: 12, languages: ['ja'] },
    words: () => [503, { ok: false, why: 'busy' }] });
  await later();
  const b = all(p.els.stats).find((e) => e.tagName === 'button' && e.className === 'mark');
  await b.onclick();
  assert.strictEqual(b.textContent, '✓');
  assert.strictEqual(b.dataset.hint, 'Not marked: Surasura is busy');
});
