const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../src/parsers.js');
const fx = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');

test('TTML: ticks, clock, offset-time, dur, ruby and markup', () => {
  const r = P.parseTTML(fx('sample.ttml'));
  assert.strictEqual(r.language, 'ja');
  assert.deepStrictEqual(r.cues, [
    [1.234, 1.502, 'こんにちは、元気？'],
    [20.5, 22, 'ええ、元気です。'],
    [30, 32.5, 'Tom & Jerry!'],
  ]);
});

test('TTML2/IMSC ruby (Netflix): the reading goes, by style or on the span, its base stays', () => {
  const r = P.parseTTML(fx('ruby-imsc.ttml'));
  assert.deepStrictEqual(r.cues, [
    [10, 12, '黒沼さん おはよう'],
    [13, 15, '駅前で待ってて'],
    [16, 18, '（友達）今日は早いね'],
  ]);
});

test('VTT: short/long timestamps, tags, entities, multi-line, notes, empty cues', () => {
  const r = P.parseVTT(fx('sample.vtt'));
  assert.deepStrictEqual(r.cues, [
    [1, 3.5, 'おはようございます'],
    [10, 11, '今日はいい天気'],
    [3723.25, 3725, 'Hello there General Kenobi <3'],
  ].sort((a, b) => a[0] - b[0]));
  assert.match(r.timestampMap, /MPEGTS:900000/);
});

test('sniff and parseAny', () => {
  assert.strictEqual(P.sniff(fx('sample.ttml')), 'ttml');
  assert.strictEqual(P.sniff('﻿WEBVTT\n'), 'vtt');
  assert.strictEqual(P.sniff('{"a":1}'), null);
  assert.strictEqual(P.sniff('<html><body></body></html>'), null);
  assert.strictEqual(P.parseAny('hello'), null);
  assert.strictEqual(P.parseAny(fx('sample.vtt')).cues.length, 3);
});

test('guessLanguage', () => {
  assert.strictEqual(P.guessLanguage(P.parseVTT(fx('sample.vtt')).cues), 'ja');
  assert.strictEqual(P.guessLanguage([[0, 1, '你好，今天天气很好，我们去公园玩吧']]), 'zh');
  assert.strictEqual(P.guessLanguage([[0, 1, 'This is plainly an English sentence.']]), 'en');
});

test('normLang', () => {
  assert.strictEqual(P.normLang('ja-JP'), 'ja');
  assert.strictEqual(P.normLang('zh-Hant'), 'zh');
  assert.strictEqual(P.normLang(''), null);
});

test('subtitle playlist', () => {
  const m3u = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="en",URI="a.m3u8"\n' +
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",LANGUAGE="ja",NAME="日本語",URI="sub/ja/playlist.m3u8"\n';
  assert.strictEqual(P.sniff(m3u), 'm3u8-subs');
  assert.deepStrictEqual(P.parseSubtitlePlaylist(m3u), [{ language: 'ja', uri: 'sub/ja/playlist.m3u8', name: '日本語' }]);
});

test('episode info', () => {
  assert.deepStrictEqual(P.parseEpisodeInfo(['E3', 'The title']), { season: null, episode: 3, title: 'The title' });
  assert.deepStrictEqual(P.parseEpisodeInfo(['S2:E10', 'Another']), { season: 2, episode: 10, title: 'Another' });
  assert.deepStrictEqual(P.parseEpisodeInfo(['Season 1: Episode 3 The title']), { season: 1, episode: 3, title: 'The title' });
  assert.deepStrictEqual(P.parseEpisodeInfo([]), { season: null, episode: null, title: null });
});

// ---- YouTube timedtext (UKAI-SCORE: CONTRACT.md v10, rung 1 and 2's captions) ----
test('YouTube json3 (a manual Japanese track): its events\' segs joined into lines, music marks kept, empty lines gone', () => {
  const r = P.parseYouTube(fx('sample.json3'));
  assert.strictEqual(r.format, 'json3');
  assert.deepStrictEqual(r.cues, [
    [1.2, 4.04, '♪～'], // (a music mark is text: Surasura's tokenizer decides)
    [4.1, 7.3, '今日は駅前の喫茶店で友達と待ち合わせです'], // two physical lines, no space between Japanese
    [7.4, 9.5, '（店員）いらっしゃいませ'],
    [10.6, 13.2, 'ホットコーヒーを二つください'], // two segs, one line
    [13.3, 15.1, '[音楽]'],
  ]); // the window-setup event (no segs) and the "\n"-only event are no lines
});

test('YouTube srv3 (automatic captions, word by word): each <p> one line, its <s> words joined, entities decoded', () => {
  const r = P.parseYouTube(fx('sample.srv3'));
  assert.strictEqual(r.format, 'srv3');
  assert.deepStrictEqual(r.cues, [
    [0.32, 3.8, 'えっと今日は雨が降ってますね'],
    [3.8, 7.92, '傘を持ってくればよかった'],
    [8, 10, '[音楽]'],
    [10.1, 12.6, 'トム&ジェリーが好き'],
  ]); // the appended blank <p a="1"> is no line
});

test('YouTube: a fmt=vtt answer reads as WebVTT; anything else (JSON of another shape, a page, broken JSON) is nothing', () => {
  assert.deepStrictEqual(P.parseYouTube('WEBVTT\n\n00:01.000 --> 00:02.500\nこんにちは\n').cues, [[1, 2.5, 'こんにちは']]);
  assert.strictEqual(P.parseYouTube('{"responseContext": {}}'), null);
  assert.strictEqual(P.parseYouTube('{"events": '), null);
  assert.strictEqual(P.parseYouTube('<html><body>YouTube</body></html>'), null);
  assert.strictEqual(P.parseYouTube(''), null);
  // CRLF inside a seg, a seg with no text, an event with no duration
  const r = P.parseYouTube('{"events":[{"tStartMs":500,"segs":[{"utf8":"また\\r\\n明日"},{}]}]}');
  assert.deepStrictEqual(r.cues, [[0.5, 0.5, 'また明日']]);
});
