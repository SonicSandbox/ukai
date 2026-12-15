<div align="center">

<img src="icons/icon-512.png" width="96" height="96" alt="Ukai">

# 鵜 Ukai

![Chrome · Edge](https://img.shields.io/badge/Chrome%20%C2%B7%20Edge-extension-f5b73b) ![Manifest V3](https://img.shields.io/badge/Manifest-V3-a06818) ![Local only](https://img.shields.io/badge/sends%20only%20to-127.0.0.1-03dac6) ![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg) [![Works with Surasura](https://img.shields.io/badge/works%20with-Surasura-22c3c9)](https://github.com/SonicSandbox/surasura)

**Surasura's watch companion.**

**Watch Netflix or Disney+ as you always do. The subtitles, and short clips of the lines you study, come home to your local Surasura.**

</div>

鵜飼 is cormorant fishing: the cormorant fishes the river at night by torchlight and brings each fish home to the boat.
Ukai brings the subtitles and clips of what you watch home to your local Surasura. Its gem is citrine, `#f5b73b`.

## What it does

| 📥 Subtitles into your library | 🎬 Clips for your cards |
| :---: | :---: |
| One click sends the subtitles of the episode you are watching to Surasura, where it lands in the library like a YouTube transcript. | When Surasura picks lines for your Anki cards, Ukai records one short clip (picture + sound) of each line, in a window of its own. |
| **📚 A whole season** *(experimental, Netflix)* | **▶️ YouTube** |
| Walks your tab through the season's episodes and sends each one's subtitles, then brings you back. | On a video or a playlist, sends its link to Surasura. Nothing is recorded or downloaded. |

## Where it works

| Netflix | Disney+ | YouTube |
| :---: | :---: | :---: |
| Subtitles · clips · season, episode and cover from the player · the whole season *(experimental)* | Subtitles · clips *(not yet tried live)* · season and episode from the visible title | A video's or a playlist's link |

Text-based subtitles (TTML/IMSC, WebVTT, HLS subtitle segments) only.

## Get started

1. **Install it (unpacked).** Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
   **Load unpacked** → pick this folder. It should list no errors.
2. **Pair it with Surasura.** In Surasura, copy the extension token. In the extension's **Token / settings** (the
   popup's link, or *Details → Extension options*) paste it and Save.
3. **Watch as usual.** Open a video on netflix.com or disneyplus.com, turn on subtitles in the language you study and let
   it play a few seconds. (Pages that were already open when you installed the extension must be reloaded once.)

## Use

### Send the subtitles

1. Click the extension icon. It shows the subtitle tracks it found (language, cue count) and the title, show, season
   and episode it read from the player. Fix them if needed.
2. **Send to Surasura.** The result in plain words: added, already in the library, Surasura not running, wrong token.
   A subtitle that could not be delivered is kept in the browser and sent automatically (checked every minute) once
   Surasura answers.

*Tip: Netflix and Disney+ only show the title while the player controls are visible; move the mouse over the video
once.*

### Record clips for your cards

Surasura queues an episode, picks its words and waits for one short video clip (picture + sound, webm) per line. The
popup then shows "🎬 N episodes · M lines" (the ? beside it says how it works). What you do:

1. Press **Record now**. Netflix and Disney+ play one video at a time, so a second player would just spin: if one of
   your tabs still holds a Netflix player, Ukai presses the player's own back arrow there first (no reload: you are back
   where you were in the menu), waits for the player to close, then goes on. That is the only time it touches your tab,
   and only on your press. On Disney+, or when the arrow can't be found, the popup asks you to go back yourself.
2. Ukai opens a small window **of its own** on the episode (muted, paused); its page says only what to click.
   **Click the Ukai icon in that window once: that click starts the recording.** Chrome only lets an extension capture
   a tab after you invoke the extension on that tab, and nothing fakes it: the Record now press was in your own tab, so
   it can't count for Ukai's window. (Shortcut: **Alt+Shift+S**, changeable at `chrome://extensions/shortcuts`.)
3. Ukai records each picked line **silently** (nothing is played to your speakers), walks through every waiting
   episode in the same window, keeps the window **small**, and closes it when done. The popup can be closed; progress
   is in the popup when you reopen it ("🎬 1/2 · line 5/14 · ✓4 ✗1"). **Stop** ends it; clips already sent stay, lines
   not done stay waiting. Don't start a video on Netflix while it runs.
4. The result is one line in the mining box ("✓ 5 clips · 1 failed", the reasons behind its ?). The × puts it away;
   it goes by itself after 5 minutes. On an episode page of yours the mining box sits under the subtitle form.

**Record by itself** *(an option in Ukai's settings ⚙, off by default; Surasura's Settings can turn it on or off
for Ukai, and then the box shows "set in Surasura")*: when episodes wait, Ukai opens its small window
by itself on the first one, without taking the focus, and its page says what to do: **click the Ukai icon in that
window's toolbar once** (Alt+Shift+S works too once you click into that window). That one click records every waiting episode, then the window closes. It never opens
while one of your tabs holds a Netflix or Disney+ player; if you start a video while its window waits, the window closes,
and a run that has started stops (its lines stay waiting). Close the window to skip: Ukai asks again after 30 minutes,
then 2 hours, then every 8 hours, until a run records everything. A window nobody clicks closes after 10 minutes.

<details>
<summary>How a clip is recorded</summary>

- **Per line**, it seeks to `start - pad_before` with the player's own API, waits until the frame is really showing and
  the video is playing, records (VP9/VP8 + Opus, 720p max, ~1.5 Mbit/s) until `end + pad_after`, pauses, and posts the
  clip with the real first-frame time.
- **Play** is tried three times, each bounded: the player's play; then its play again (or, playing but not moving, a
  fresh seek); last, the video element's own play, whose refusal is named in the failure.
- **A line the player failed** (seek or play timeout, "still watching" screen, stalled) gets one more try at the end
  of the episode, then is listed in `done`. 3 such failures in a row open the episode again (twice at most); a player
  that still won't play, or an episode that won't open, leaves its lines **waiting** (no `done`: Surasura keeps them
  for the next run, and makes cards from its clips once a later run finishes it) and Ukai goes on with the next
  episode. If Surasura stops answering, the batch stops.
- **A clip that is exact silence or a black picture** (typical when hardware acceleration is on) is not sent: the line
  is reported as failed, with that advice; 3 in a row skip the rest of that episode with the same words.
- **The page:** from before the seek until the clip is done, everything on the page except the video is made invisible
  (one attribute-based rule, black background, scrollbars hidden too; no class names guessed) and restored afterwards,
  also on failure or Stop.
- **Silent:** the captured sound is not played back (Chrome takes a captured tab's sound from the speakers), and the
  window is muted until the capture is live.
- **Put back where it began:** after each episode Ukai seeks back to the point the episode opened at (Netflix resumes at
  yours), plays a moment so the site saves it, and pauses, so *Continue watching* is not left at the last recorded line.
- Ukai's own window is closed afterwards.
- Only what plays in Ukai's own window is recorded; the stream itself is never downloaded or saved, and clips go only to
  your Surasura on `127.0.0.1` (port 27631, or 27632–27635 when another program holds it).

</details>

### Send the whole season *(experimental, Netflix)*

Netflix only delivers an episode's subtitle file when that episode's page plays. So the walk plays each episode of the
season in **a window of Ukai's own**, muted, about 20–30 seconds each (roughly 10 minutes for 24 episodes), lets the
player load the subtitles in the language you chose, and posts each one. It never walks your own tab (it only leaves its player for you, on your press).

1. In an episode, press **Plan the whole season**. (Switch subtitles on once for the show so Netflix remembers the language.)
2. Netflix plays one video at a time, so Ukai leaves the video for you: it presses the player's own back arrow (no
   reload) and shows **Start the season walk** in the same popup. If it can't, go back to the browse page yourself and
   open Ukai again.
3. Press **Start the season walk**. Ukai's window opens, walks the episodes and closes. Progress and Stop are
   in the popup; an episode without that language is reported and skipped.

Not yet tried against a live account.

### YouTube

On a watch page the popup offers **Send this video to Surasura**, and on a playlist (or a watch page inside one) **Send
the whole playlist**. Only the link goes to `POST /v1/youtube`; nothing is recorded or downloaded here. If Surasura
answers 409, its words are shown. The `youtube.com` host permission is used only to read the tab's address for that
popup.

<details>
<summary>Season, episode and cover: where they come from</summary>

- **Season / episode** are read as numbers from Netflix's own player metadata (`videoMetadata`), not from page text.
  The popup shows what was detected and you can still edit it. A film sends no `show`. On Disney+ no player data source
  is known yet, so its numbers still come from the visible title text.
- **Cover:** the title's own artwork from the same metadata (boxart), fetched by the page, at most 400 KB, sent with
  the first episode. If the player data has none, no cover is sent (the page's generic site image is never used).

</details>

<details>
<summary>The capture probe (by hand)</summary>

The popup has **Run capture probe**: it records 5 s of the tab's audio and takes one picture of the video while it
plays, shows both in the popup, and says whether each picture is black and whether the audio was silent. Nothing is
saved or sent. It only tells you whether mining can work on your machine. Start the video first, then click it.

</details>

## 🔒 What it does and does not do

- Reads only the subtitle text the page already receives (TTML/IMSC, WebVTT, HLS subtitle segments) by watching the
  page's own responses. The one thing it asks Netflix for itself is the title's cover image (once, from the player's
  own artwork link); nothing else is ever requested from Netflix/Disney+.
- Never downloads, saves or decrypts the stream. Nothing to do with DRM. Audio/picture are recorded only in the mining
  batch above (your own tab, one short clip per line) and the hand-run probe.
- Sends only to your Surasura on `http://127.0.0.1`, port 27631 (or 27632–27635 when another program holds 27631).
  Permissions: Netflix and Disney+ pages, YouTube pages (the tab's address only), those five loopback ports, storage, alarms, `activeTab` and `tabCapture` (probe and mining) and `offscreen` (keeps
  the recorder alive when the popup closes).

## ⚠️ Known limits

- Text-based subtitles only; image-based subtitle tracks cannot be read.
- Cue times of Disney+ segments are stored as written in the files (`X-TIMESTAMP-MAP` offsets are logged, not applied).
- On Disney+, season and episode come from the visible title text (no player data source is known yet).
- *Send the whole season* has not yet been tried against a live account, nor have Disney+ clips (its player control
  is written from public knowledge).
- With hardware acceleration on, clips can come out black; those lines are reported as failed, not sent.

<details>
<summary>🛠️ Development</summary>

Version 0.2. Plain JavaScript, Manifest V3, no build step. The wire format between Ukai and Surasura is in
[CONTRACT.md](CONTRACT.md).

```
node --test test/                 # parser, delivery and hook tests (fixtures are hand-written, no real show content)
python tools/mock_surasura.py     # mock receiver per CONTRACT.md (--token, --port, --busy)
node tools/e2e_send.js            # simulated popup: fixture -> payload -> mock receiver
node tools/pack.js                # the store zip, dist/ukai-<version>.zip, WITHOUT the developer capture probe
```

**Try mining without Surasura:** `python tools/mock_surasura.py --job-url https://www.netflix.com/watch/<id>` (lines via
`--job-lines 60-63,120-124`); clips land in the system temp folder, in `mock_surasura_clips`.

Console messages start with `[surasura]` (the page console for the content script; `chrome://extensions` → *service
worker* for sending).

**Layout:** `src/hook.js` (page side, listens to responses), `src/parsers.js`, `src/sites/netflix.js` and
`src/sites/disneyplus.js` (one small adapter each), `src/content.js`, `src/delivery.js` (HTTP + retry queue),
`src/background.js`, `src/walk.js` (mining state machine), `src/bridge.js` + `src/sites/*_page.js` (page-world player
control), `offscreen/` (recorder), `popup/`, `options/`.

</details>

## 🙏 Credits

Ukai was created by [Mattias](https://github.com/mattias) as *surasura-browser-extension*; his fork lives on at
[mattias/ukai](https://github.com/mattias/ukai). It is now part of Surasura's family of tools, Houseki.

## 📜 Licence and scope

GPL-3.0-or-later; see [LICENSE](LICENSE).

This is a personal study tool and is not affiliated with Netflix, Disney or Surasura's authors. It reads the
subtitle text the player has already loaded and, for mining, records short clips of what plays in your own tab
through the capture you grant in the browser. It downloads no video, removes no protection and talks only to
Surasura on your own computer (`127.0.0.1`). Whether this fits a service's terms of use is for you to check.
