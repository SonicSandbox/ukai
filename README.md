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
| One click sends the subtitles of the episode you are watching to Surasura, where it lands in the library like a YouTube transcript. | When Surasura picks lines for your Anki cards, Ukai records one short clip (picture + sound) of each line, muted, in the tab you press in, then brings it back. |
| **📚 A whole season** *(experimental, Netflix)* | **▶️ YouTube** |
| Walks your tab through the season's episodes and sends each one's subtitles, then brings you back. | On a video or a playlist, sends its link to Surasura. Nothing is recorded or downloaded. |

## Where it works

| Netflix | Disney+ | YouTube |
| :---: | :---: | :---: |
| Subtitles · clips · season, episode and cover from the player · the whole season *(experimental)* | Subtitles · clips *(not yet tried live)* · season and episode from the visible title | A video's or a playlist's link |

Text-based subtitles (TTML/IMSC, WebVTT, HLS subtitle segments) only.

## Get started

1. **Install it (unpacked).** Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
   **Load unpacked** → pick this folder. It should list no errors. After an update of that folder (Surasura puts a
   newer Ukai in it), Ukai reloads itself the next time it talks to Surasura or you open its menu: no browser restart.
2. **Pair it with Surasura.** With Surasura's window open, press **Connect** in Ukai's menu (or on its settings page ⚙), then **Allow** in
   Surasura. Nothing to copy or type. (The manifest's `"key"` gives every unpacked Ukai the same id, the one
   Surasura knows; it is a public key, not a permission. A Ukai loaded before the key came has another id: remove
   it in the extensions page and load this folder again — its options come back from Surasura; connect once.)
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

1. On a Netflix or Disney+ tab, press **Record now**: one press, and it starts. Opening Ukai on that tab is what
   Chrome needs to let Ukai record it, so there is no second window and no extra click.
2. That tab walks every waiting episode and records each picked line **muted** (only that tab: nothing it plays reaches
   your speakers; your other tabs keep their sound). Leave the tab open and don't click in it. You may switch to other
   tabs or windows, or minimize Chrome: a captured tab keeps playing for Ukai. Don't play Netflix in another tab
   meanwhile (one video at a time per account: Ukai says so before it starts if one already plays).
3. When it is done or stopped, the tab goes back to the address you pressed on (an episode page comes back paused), with
   its sound as you had it. Progress is in the popup when you reopen it ("🎬 1/2 · line 5/14 · ✓4 ✗1").
4. **Stop** ends it. The episode it was on is reported done at once, its lines not recorded marked "stopped", so
   Surasura makes the cards from the clips that arrived; those lines come back the next time you mine. If you go to
   another page in that tab, or close it, it stops the same way and never pulls you back. Netflix playing the next
   episode by itself at an episode's end is not you (only a click or key of yours in that tab right before a move makes
   it yours): the tab is taken back to the episode it records. If the tab's recording ends by itself, the run stops at
   once and the ? says so.
5. The result is one line in the mining box ("✓ 5 clips · 1 failed", the reasons behind its ?). The × puts it away;
   it goes by itself after 5 minutes. On an episode page of yours the mining box sits under the subtitle form.
6. **Something went wrong?** ⚙ → **Copy run log** copies what the last runs did, step by step (each line's start, stop
   and reason, the recording's state, each address change of the tab and what Ukai made of it), to paste to whoever
   helps. It is kept only in this browser (the last 3000 steps), with episode ids and Netflix / Disney+ paths only.

**Record by itself** *(an option in Ukai's settings ⚙, off by default; the same in Surasura's Settings, the Ukai row:
change it in either, the last change wins; an older Surasura's say shows as "set in Surasura")*: when episodes wait, Ukai opens its small window
by itself on the first one, without taking the focus, and its page says what to do: **click the Ukai icon in that
window's toolbar once** (Alt+Shift+S works too once you click into that window). That one click records every waiting episode, then the window closes. It never opens
while one of your tabs holds a Netflix or Disney+ player; if you start a video while its window waits, the window closes,
and a run that has started stops (as Stop does). Close the window to skip: Ukai asks again after 30 minutes,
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
  episode. An episode that fails to open 3 times across runs (removed, not in your region) is reported `done` with
  every line failed ("couldn't open the episode"), so it is not tried for good. If Surasura stops answering, the batch
  stops.
- **A clip that is exact silence or a black picture** (typical when hardware acceleration is on) is not sent: the line
  is reported as failed, with that advice; 3 in a row skip the rest of that episode with the same words.
- **The page:** from before the seek until the clip is done, everything on the page except the video is made invisible
  (one attribute-based rule, black background, scrollbars hidden too; no class names guessed) and restored afterwards,
  also on failure or Stop.
- **Silent:** the captured sound is not played back (Chrome takes a captured tab's sound from the speakers). Ukai's own
  window (Record by itself) is muted until the capture is live; your tab is muted again before the capture lets go.
- **Not tied to focus:** the capture is held for the whole run, which keeps the page playing in a background tab, a
  minimized window or one covered by another (measured on Edge with a test video; Chrome + Netflix is the live check).
- **Put back where it began:** after each episode Ukai seeks back to the point the episode opened at (Netflix resumes at
  yours), plays a moment so the site saves it, and pauses, so *Continue watching* is not left at the last recorded line.
- Afterwards your tab goes back where you pressed; Ukai's own window (Record by itself) closes.
- Only what plays in the tab you pressed in (or Ukai's own window) is recorded, only during that run; the stream itself
  is never downloaded or saved, and clips go only to your Surasura on `127.0.0.1` (port 27631, or 27632–27635 when
  another program holds it).

</details>

### Send the whole season *(experimental, Netflix)*

Netflix only delivers an episode's subtitle file when that episode's page plays. So the walk plays each episode of the
season **in the tab you press in**, muted, about 20–30 seconds each (roughly 10 minutes for 24 episodes), lets the
player load the subtitles in the language you chose, and posts each one.

1. In an episode, press **📺 Whole season · β**: one press, and the walk starts in that tab. (Switch subtitles on once
   for the show so Netflix remembers the language.)
2. Leave the tab open and don't click in it; other tabs and windows are fine. Progress and Stop are in the popup; an
   episode without that language is reported and skipped.
3. When it ends, the tab goes back to the episode you pressed on, paused. Going elsewhere in the tab, or closing it,
   stops the walk.

Not yet tried against a live account.

### YouTube

On a watch page the popup offers **Send this video to Surasura** (until the video is in Surasura), and on a playlist (or
a watch page inside one) **Send the whole playlist**. Only the link goes to `POST /v1/youtube`; nothing is recorded or
downloaded here. If Surasura answers 409, its words are shown. A button shows only when its press can do something:
connected, and Surasura would take it. Before Surasura's YouTube risk OK is given, the popup shows that tick, with
Surasura's own words, right above the buttons, which stay off until it is ticked; ticking it there is ticking it in
Surasura (one setting, not a copy). The same tick is on Ukai's settings page ⚙, under YouTube, with Surasura's line of
what it is for, while Surasura answers for it.

**Add YouTube videos I open** *(an option in Ukai's settings ⚙, off by default; the same in Surasura's Settings, as
Record by itself)*: a video you open whose audio YouTube's own page data says is Japanese (its
auto-captions, or its default audio track; Japanese subtitles alone don't count) goes to Surasura by itself, as if you
pressed Send, only while Surasura's library is Japanese and the video isn't in it yet. When you leave it, Ukai tells
Surasura once how long you watched it (playing, ads not counted) and whether to its end: Surasura takes a video you left
within 2 minutes out again (its own rule, to Removed, undoable). A video in Removed you open again is never added or
removed again by itself (its line says *Removed*); watch it past those minutes and Surasura puts it back. The
`youtube.com` permission is used for the popup's address and, on watch pages, this option's page data and watch time;
nothing is put on YouTube's page.

**Watch time** *(while paired; nothing shown yet)*: how long you watch each Japanese video (YouTube by its audio as
above, Netflix and Disney+ by a Japanese subtitle or audio), sent once you leave it to your Surasura only, which keeps
it for a later immersion time. Measured from the video's own play and pause events: no timer runs while you watch.

<details>
<summary>Season, episode and cover: where they come from</summary>

- **Season / episode** are read as numbers from Netflix's own player metadata (`videoMetadata`), not from page text.
  The popup shows what was detected and you can still edit it. A film sends no `show`. On Disney+ no player data source
  is known yet, so its numbers still come from the visible title text.
- **Cover:** the title's own artwork from the same metadata (boxart), fetched by the page, at most 400 KB, sent with
  the first episode. If the player data has none, no cover is sent (the page's generic site image is never used).

</details>

<details>
<summary>The capture probe (developers only)</summary>

A developer test, hidden from the popup and left out of the store zip. To show it in a source build, run
`chrome.storage.local.set({devProbe: true})` in the popup's console (right-click the popup, Inspect). **Run capture
probe** records 5 s of the tab's audio and takes one picture of the video while it plays, shows both in the popup, and
says whether each picture is black and whether the audio was silent. Nothing is saved or sent.

</details>

## 🔒 What it does and does not do

- Reads only the subtitle text the page already receives (TTML/IMSC, WebVTT, HLS subtitle segments) by watching the
  page's own responses. The one thing it asks Netflix for itself is the title's cover image (once, from the player's
  own artwork link); nothing else is ever requested from Netflix/Disney+.
- Never downloads, saves or decrypts the stream. Nothing to do with DRM. Audio/picture are recorded only in the mining
  batch above (the tab you press Record now in, one short clip per line) and the developers' probe.
- Sends only to your Surasura on `http://127.0.0.1`, port 27631 (or 27632–27635 when another program holds 27631).
  Permissions: Netflix and Disney+ pages, YouTube pages (the address, and on watch pages the player's own data and watch time), those five loopback ports, storage, alarms, `activeTab` and `tabCapture` (probe and mining) and `offscreen` (keeps
  the recorder alive when the popup closes).

## ⚠️ Known limits

- Text-based subtitles only; image-based subtitle tracks cannot be read.
- Cue times of Disney+ segments are stored as written in the files (`X-TIMESTAMP-MAP` offsets are logged, not applied).
- On Disney+, season and episode come from the visible title text (no player data source is known yet).
- *Send the whole season* has not yet been tried against a live account, nor have Disney+ clips (its player control
  is written from public knowledge).
- With hardware acceleration on, clips can come out black; those lines are reported as failed, not sent.
- When Ukai reloads itself after an update, a page already open is read again once it is reloaded (or the next page).
- Recording in your own tab while you are in another tab or window was measured on Edge with a test video, not yet on
  Chrome + Netflix. The episodes a run opened stay in that tab's back history.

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
`src/background.js`, `src/build.js` (a stale worker reloads itself), `src/walk.js` (mining state machine), `src/bridge.js` + `src/sites/*_page.js` (page-world player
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
