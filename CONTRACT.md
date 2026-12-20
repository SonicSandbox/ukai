# Surasura browser extension ⇄ Surasura: the local contract (v1, draft)

Both sides build against this file. Change it only together (say so in your report).

Surasura listens on loopback only: `http://127.0.0.1:27631`, or the first of 27632–27635 that is free when another
program holds 27631. The extension finds it with `GET /v1/hello` (tried on 27631 … 27635 in order; the first `200` with
`"app": "surasura"` is kept) and sends everything else to that port only. Nothing else is ever contacted.

## GET /v1/hello
→ `200 {"app": "surasura", "version": "<x.y.z>", "contract": 1, "languages": ["ja", "zh"]}`

Optional (since Ukai's *Record by itself*): `"auto_record": true | false | null`. Surasura's own Settings decide the
option for Ukai: `true` on, `false` off; `null` or a missing field leaves it to Ukai's own setting. Ukai keeps the last
answer it heard (also over a browser restart), shows its box as "set in Surasura" while it is `true` / `false`, and
starts its back-off afresh when it turns `true`. No new call: Ukai asks `hello` on each popup (every 2 s while it is
open), on its ⚙ page, and before sending a waiting subtitle.
Since v5 also `"youtube_add"` the same way (§ *Surasura's say*). Since v6 also `"settings"`: both ways (§ *Both ways*,
at the end); a v6 Ukai reads that and no longer locks its boxes.
Since UKAI-STALE (2026-12-19; no new number, an added field) also `"ukai_build": "<version>" | null`: the version of
the Ukai this Surasura put in the learner's folder (each vendoring stamps a higher one: `0.2.0.<commits>`), null when
it put none there. Ukai keeps it (`surasuraBuild`); a worker running an older build than its own folder now holds
reloads itself (`chrome.runtime.reload()`, src/build.js) — only unpacked, never under a run, once a build at most.
The folder's own manifest decides when it can be read (a Ukai loaded from another folder never reloads for it).

## Pairing (replaces copying a token)
`POST /v1/pair` (body `{"version": "<manifest version>"}`, no token) → `{"pair": "<id>", "wait_s": 600}` (before v7
also `"code"`: § *v7*); Surasura's window asks *Allow Ukai to send to Surasura?*. The extension looks at
`GET /v1/pair/<id>` about every second: `{"state": "waiting"}` · `{"state": "denied"}` (once) ·
`{"state": "allowed", "token": "<token>"}` (once; the extension keeps it as `X-Surasura-Token`) · `404` gone/expired ·
`409` Surasura is asking about another extension · `403`. A new Allow replaces the pairing: the old token gets `401`,
and the extension then offers Connect again.

## POST /v1/online-subtitle
Header: `X-Surasura-Token: <token>` (from the pairing above).
Body (JSON, UTF-8):
```json
{
  "schema": 1,
  "site": "netflix" | "disneyplus",
  "video_id": "81234567",
  "url": "https://www.netflix.com/watch/81234567",
  "language": "ja",
  "title": "Episode title, or the film's title",
  "show": {"title": "Show name", "season": 1, "episode": 3},
  "cues": [[12.34, 15.02, "text of the cue"], ...]
}
```
`show` is omitted for a film. `cues` are [start seconds, end seconds, text], in order, plain text (no markup).

Responses:
- `200 {"ok": true, "added": true|false, "item": <id>}` — `added: false`: already in the library (same site + video_id).
- `401` wrong or missing token · `400 {"ok": false, "why": "..."}` bad body · `503` Surasura busy: try again later.

The extension keeps a subtitle it couldn't deliver and tries again when Surasura answers `hello`.

## Out of scope for v1
No video or audio is ever downloaded or sent. Mining (recording clips while a line plays) is a later version.

---

# v2: mining after the fact (draft)

Connect queues an episode's job as usual. For a `netflix` / `disneyplus` item it picks its words, then waits for the
extension to record each picked line in the browser. Surasura then gives each clip to Anki Miner as it gives any
video (one short video per line), so the cards are the same as all others. No video is downloaded: only what plays
in the user's own tab is recorded, one short clip per line.

All calls carry `X-Surasura-Token`, as v1. `hello` answers `"contract": 2` once these exist.

## GET /v1/jobs
→ `200 {"jobs": [{"job": 412, "site": "netflix", "video_id": "81234567", "url": "https://www.netflix.com/watch/81234567",
   "title": "Show S01E03", "pad_before": 1.0, "pad_after": 1.0,
   "lines": [{"n": 0, "start": 705.29, "end": 708.84}, {"n": 1, "start": 912.0, "end": 915.5}]}]}`
Only jobs waiting for clips, oldest first. Times are seconds in the video, as the subtitle sent in v1 had them.
`lines` holds only the lines still missing a clip.

## POST /v1/jobs/<job>/clips/<n>
Body: the clip's bytes, `Content-Type: video/webm` (video + audio, as `MediaRecorder` writes it). At most 40 MB.
Headers: `X-Clip-Start: <seconds>` — the video time at the clip's first frame (so `start - pad_before`, as actually
recorded), `X-Clip-End: <seconds>`.
→ `200 {"ok": true}` · `404` no such job or line (dropped meanwhile: skip it) · `413` too large · `401` · `503` busy.

## POST /v1/jobs/<job>/done
Body: `{"failed": [{"n": 1, "why": "seek failed"}], "rev": 2}` (`failed` empty when every line was recorded).
→ `200 {"ok": true}`. Surasura makes the cards from the clips it has; a failed line is said plainly on the job.
`rev` (optional): the job's `rev` as `GET /v1/jobs` listed it. Surasura may add lines to a waiting job (a new pick);
each addition raises `rev`. A `done` whose `rev` is older closes only the lines it knew: the job stays listed with the
new lines. Without `rev` Surasura closes the job only once every line has a clip or is in `failed`.

`GET /v1/jobs` lists each job's `"rev": <int>` beside its `lines`.

Ukai posts `done` in two more cases (no change to the call): after a **Stop** (or the tab gone) once it sent at least
one clip of the episode, with every line not recorded in `failed` as `"stopped"` (or `"stopped (you left the tab)"`,
`"stopped (the tab was closed)"`, `"stopped (the tab loaded a page Ukai didn't open)"`, `"stopped (the tab's recording ended by
itself)"`, `"stopped (a video started in another tab)"`), so the cards come from the clips that arrived; and for an episode that **would not
open 3 times** across runs, with every line `"couldn't open the episode (tried 3 times)"`. A Stop before any clip of an
episode posts nothing: its lines stay listed.

## Optional in v1's POST /v1/online-subtitle
`"cover": "<base64 JPEG or PNG, at most 400 KB>"` — the show's artwork as the page shows it. Surasura may ignore it.

---

# v3 additions (draft)

## POST /v1/youtube
YouTube needs no recording: Surasura's own transcript downloader takes links. The extension only hands them over.
Body: `{"schema": 1, "urls": ["https://www.youtube.com/watch?v=…", "https://www.youtube.com/playlist?list=…"]}`
(1 to 50 links; a video, a list or a playlist, exactly what the downloader's own window takes).
→ `200 {"ok": true, "queued": <n>}` — the downloader runs them as if pasted in its window; the transcripts arrive in
the library as usual · `409 {"ok": false, "why": "..."}` when the downloader is off or its risk tick isn't given
(the words say which) · `400` bad links · `401` · `503` busy.

## The cover (v1's optional `cover`)
Surasura stores it as the title's cover when the title has none of its own. The extension sends it with the first
episode of a title it posts (and may send it with each).

## A whole season
No new call: the extension posts each episode with `POST /v1/online-subtitle`, one after another, slowest first
(`503` → wait and retry). `show.season` and `show.episode` are numbers read from the player's own data.

---

# v4: the episode line (draft)

`hello` answers `"contract": 4`. Ukai's popup shows one line for the video its tab is on, and its icon the %: the
figures Surasura's own row shows for that episode, never counted in Ukai.

## GET /v1/stats/<site>/<id>
`<site>`: `netflix`, `disneyplus` or `youtube`; `<id>`: the video's id as Ukai sends it (Netflix's digits, Disney+'s
id, YouTube's eleven characters). Carries `X-Surasura-Token`, as every paired call. Only the library open in Surasura
is asked; nothing is generated or read anew for it.
→ `200 {"ok": true, "in_library": false, "language": "ja"}` — not in the library.
→ `200 {"ok": true, "in_library": true, "language": "ja", "pct": 72, "band": "warn", "score": "words", "new": 48,
   "new_words": ["…"], "new_more": 38, "young_words": ["…"], "young_more": 0, "cards": 12, "fresh": true,
   "why": null}`
- `pct`: *% known* as the row shows it, rounded (`score` `"sentences"`: *Known sentences*); `null` with no figure.
- `band`: its colour, `ok` · `warn` · `plain` (Surasura's bands).
- `new`: *N new*; `null` while the figures aren't current (`fresh` false, `why` says why: no plan, stale) or the
  episode is out of the learning order (`why` `"not in the learning order"`). `new_words`: at most 10, the episode's
  most used first; `new_more` the rest.
- `young_words`: the episode's words on cards still being learned in Anki, at most 10, most used first;
  `young_more` the rest.
- Since Surasura 3.0.29 (UKAI-POPUP; no new contract number: fields an older Ukai ignores): `new_list`
  `[["極楽", "ゴクラク"], …]` — every new word, at most 200, in `new_words`' order (it starts with them), each with the
  reading Surasura's plan keys it by (Japanese: katakana; Chinese: `""`, none kept); `new_list_more` the rest
  (`len(new_list) + new_list_more == new`, except as `new_words`: empty, 0, for an episode in New arrivals, v5). Ukai lists them behind the line's *48 new ›*; from an older Surasura
  (no `new_list`) it lists `new_words` without readings.
- `cards`: the cards made from it (the row's ✓ count).
- In v5 (no new contract number: fields a v4 Ukai ignores): `removed: true` with `in_library` false — the episode is in
  Surasura's Removed (any site), its figures still given. `arrival: true` — the episode waits in New arrivals: `pct`
  and `new` are New arrivals' own estimate (its N new if started next), `new_words` empty until it has a place.
  `pending` — Surasura is still bringing it in, no figure yet (never a 0 %): `"transcript"` (an automatic add's
  transcript still downloading; `in_library` true) or `"counting"` (in New arrivals, its estimate not come yet). Ukai
  keeps a pending answer only briefly and asks again.
→ `401` · `404` no such route (a Surasura before v4: Ukai shows no line) · `503` busy or no library open.

---

# v5: YouTube videos he opens (draft)

`hello` answers `"contract": 5`. With *Add YouTube videos I open* on (Ukai's own box, off by default, or Surasura's say:
§ *Surasura's say*), a YouTube video a tab opens goes to Surasura by itself, and Ukai reports once how long he watched
it. Only a video whose **audio** YouTube's own page data names Japanese: its auto-caption (speech recognition) track's
language, or its default audio track's. Japanese subtitles alone never qualify; a stream live now never does. Read
from the page's own player data in the tab: no request of Ukai's. Only when the open library is Japanese (`GET
/v1/stats/youtube/<id>`'s `language`) and the video isn't in it already (its `in_library`).

## POST /v1/youtube with `"auto": true`
v3's call, one more field: `{"schema": 1, "urls": ["https://www.youtube.com/watch?v=<11>"], "auto": true}` — exactly
one video's watch link (no `list`), else `400`. The same switch and risk tick as v3 (`409` past them), the same
downloader run (no video is downloaded). Surasura marks what it adds as Ukai's own.
→ `200 {"ok": true, "queued": 1}` · `200 {"ok": true, "queued": 0, "removed": true}` — the video is in Surasura's
Removed (his Remove, or the short watch below): nothing runs, and Ukai follows it as one it added: its watch report
below can bring it back · `409` (also while Surasura's own say is Off, or its open library isn't Japanese) · `400` ·
`401` · `503`.
Ukai asks once per video: a `409` or an `in` (queued 0) is not asked again for a day; `removed` is asked at each open
(each open is followed); `503` / not answering: the next open asks.

## POST /v1/youtube/watched
`{"schema": 1, "video": "<11>", "seconds": <seconds he watched: playing, no ad, heard>, "ended": true|false}` — once,
when no tab shows a video Ukai follows (added by itself, or in Removed) any more: its page said he left it, or its tab
closed or went to another site. `ended`: he watched it to its end.
→ `200 {"ok": true, "removed": true|false, "why": null | "<the reason it stays>"}`, plus `"put_back": true` when a video
in Removed came back: watched at least the same minutes (2 while the rule is off), or to its end, → Surasura's own Put
back (undoable); a shorter watch leaves it in Removed, and nothing is ever removed again by an open. Surasura's rule (its own setting,
2 minutes by default, 0 = never): watched less than that, not to the end, and nothing of his on it since it came in
(moved, ordered, pinned, marked, mined, linked to cards; a video he added himself is never touched) → to Removed
(undoable). `ended` is Surasura's *watched to the end*.
→ `503` busy: no library open, or the video's transcript is still coming — Ukai sends it again at its next minute's
look, for a day at most · `400` a body it can't take · `401` · `404` (an older Surasura): Ukai lets the report go.

## POST /v1/watch-log
Watch time, for a later immersion time in Surasura (nothing shown yet). `{"schema": 1, "sessions": [{"site":
"youtube"|"netflix"|"disneyplus", "video": "<id as GET /v1/stats takes it>", "language": "ja", "start": <ms since 1970,
the session's start>, "seconds": <watched: playing, no ad, heard>}]}` — 1 to 100 sessions, each of a video in the
library's language (Japanese now: YouTube's audio by v5's rule, Netflix / Disney+ by a Japanese subtitle the page
loaded or Japanese audio as Netflix's player says), whether or not it is in the library and whatever *Add YouTube videos
I open* says; only while paired; a session under 10 s is not sent. Measured from the video element's own events (no
timer); a session is sent once he leaves it, with anything else waiting, in one report.
→ `200 {"ok": true, "kept": <n>, "skipped": <n>}` (a session of a language with no library there is let go; a session
it can't take — a clock gone wrong, a bad id — is skipped, never the report's others) · `400` a body that isn't a report
(another schema, no sessions, more than 100) · `401` · `503` busy: Ukai sends them again, waiting 1, 2, 4 … up to 60
minutes between tries, a week at most. Surasura keeps one row per session (site, video and start: a report sent twice
counts once), locally only, never in Send report. A session's word after Ukai ended it (its tab's last word late, a
pause of hours) is its next part, its start a millisecond later: never written over the first.

## Surasura's say
`hello`'s optional `auto_record` (Record by itself) and `youtube_add` (Add YouTube videos I open), each `true` on,
`false` off, `null` or missing: Ukai's own box decides. Ukai keeps the last answer it heard for each (also over a
browser restart) and shows that box as "set in Surasura" while it is `true` / `false`.

---

# v6: both ways (draft)

`hello` answers `"contract": 6`. Ukai's three options are one value on both sides: a change in Ukai shows in
Surasura's Settings (the Ukai row), and a change there shows in Ukai. The newer change wins. Event-driven only: no
timer and no new request of either side's own. Ukai compares at each `hello` it already makes (its popup, its ⚙ page,
a subtitle waiting to go, a YouTube video opened while *Add YouTube videos I open* is on) and on two answers it asks
for anyway, which carry the same `settings` since v6: `GET /v1/jobs` (each minute while *Record by itself* is on) and
`GET /v1/stats/…` (a video tab's figures). It makes one post when its own change is the newer. A change made in
Surasura while none of these happens reaches Ukai at the next one (opening Ukai's popup or ⚙ page is one).

| Field | Ukai's box | Default in Ukai |
| --- | --- | --- |
| `badge` | % known on Ukai's icon | on |
| `auto_record` | 🎬 Record by itself | off |
| `youtube_add` | ▶ Add YouTube videos I open | off |

## hello's `settings`
`"settings": {"badge": {"value": true|false|null, "at": <ms>}, "auto_record": {…}, "youtube_add": {…}}`
- `value`: Surasura's, `null` = Surasura has no say yet (In Ukai): Ukai's box stays as it is.
- `at`: the time of that value's last change, ms since 1970 (one computer: both sides read the same clock). `0` = never
  changed; a value set in Surasura before v6 counts as `1`.
- Ukai keeps beside each box the time of its own last change (`0`: never changed since v6). Then, per field:
  Surasura's `at` newer → Ukai takes its value (a `null` leaves the box) and its `at`; Ukai's newer → Ukai sends it
  (below); the same → nothing.
- v5's `auto_record` / `youtube_add` stay beside it for an older Ukai (they read only those). A v6 Ukai reads
  `settings` instead: a v5 say it kept (`surasuraAuto` …) becomes its box's value, and the box is no longer locked.

## POST /v1/settings
Paired (`X-Surasura-Token`). Body: `{"schema": 1, "settings": {"<field>": {"value": true|false, "at": <ms>}, …}}` —
only the fields whose change in Ukai is newer than Surasura's. A field Surasura doesn't know is let go.
→ `200 {"ok": true, "settings": {…}}` — all three as Surasura keeps them now, `hello`'s shape. Surasura keeps a field
only when its `at` is newer than its own (a time ahead of Surasura's clock is kept as now). Ukai takes the answer for
each field it sent, so both end the same, also when Surasura's own change came in between.
→ `400` a body it can't take (Ukai lets that change go: Surasura's value stands) · `401` · `503` busy, `404` (not
expected: an older Surasura has no `settings` to compare with) — Ukai keeps its change and posts again a minute later
at the earliest, at a `hello`.
Ukai writes an answer only over a box whose change time is still the one it sent or read: a tick meanwhile wins and
goes at the next `hello`.

Offline: Ukai keeps its own change and its time, and sends it at the first `hello` Surasura answers.

Older counterparts: a v6 Surasura with a v5 Ukai — the v5 fields as before (Surasura's say, and a value a newer Ukai
sent); the v5 Ukai never posts. A v6 Ukai with a v5 Surasura — no `settings`: v5's say as before, nothing posted.

---

# v7: pairing without a code (draft)

`hello` answers `"contract": 7`. Surasura knows Ukai by its extension id, not by a code the learner matches:

- **Ukai's ids are pinned in Surasura** (`app/services/ukai_pairing.py` `ukai_ids()`: `DEV_ID` + `STORE_IDS`): the
  id every unpacked Ukai has (fixed by the manifest's `"key"`, the public half of Ukai's key) and, once Ukai is
  listed, each store's id. `"key"` is a public key, not a permission: it only fixes the id. The store zip
  (`tools/pack.js`) leaves it out; a store gives its own id, added to Surasura's list at listing — a Surasura carrying
  it must be out before that store's Ukai.
- The key being public, any extension loaded unpacked (Developer mode) can claim the unpacked id: the card says so
  (⚠ allow it only if you loaded it yourself and just pressed Connect). The learner's Allow stays the only gate.
- `POST /v1/pair` from any other id (the `Origin`, `chrome-extension://<id>`) → `403 {"kind": "refused", "why":
  "Surasura doesn't know this extension: if it is Ukai, update it, then press Connect again."}`, before any card.
- From a pinned id → `{"pair": "<id>", "wait_s": 600}`: no `code`. The card asks once, *Allow 鵜 Ukai to send to
  Surasura?*, naming where that Ukai came from. The rest (`GET /v1/pair/<id>`, the token, a new Allow replacing the
  pairing, Forget) is as before.
- A pairing kept from before v7 stays valid until *Forget Ukai* (the learner allowed it with the code).

Older counterparts: a v7 Surasura with an older Ukai (no `"key"`: its id comes from its folder) — its pair ask gets the
403 above, and its menu shows the words; a pairing it already has keeps working until Forget. A v7 Ukai has a new id:
to the browser a new extension, so its local storage starts fresh (no token, no back-off, no watch-time log waiting;
the three options come back from Surasura through v6's `settings` where Surasura has a say). It offers Connect: one
Allow, which replaces the older pairing. A v7 Ukai with an older Surasura — the answer's `code` is not read; the older
card still shows its code.

---

# v8: the YouTube risk OK from Ukai (draft)

`hello` answers `"contract": 8`. Surasura's YouTube downloader asks once for *I understand the risks*
(`youtube_risk_acknowledged`, its own setting); before v8 Ukai could only send the learner to Surasura for it. Now Ukai
offers the same tick where he is — its ⚙ page (under YouTube) and the YouTube popup — reading and setting **Surasura's
one setting**: Ukai keeps no copy of the value and no words of its own for it.

## GET /v1/youtube/risk · POST /v1/youtube/risk
Paired (`X-Surasura-Token`), as every call but `hello`: without a valid pairing `401` / `403`, nothing read or written.
- `GET` → `200 {"ok": true, "ticked": true|false, "words": "<the tick's label>", "tip": "<its explanation>",
  "note": null | "<one line: what it lets through>", "why": null | "<why Surasura would still refuse YouTube links>"}`.
  `words` and `tip` are the downloader's own (the label and tooltip its window shows), `note` a short line of what the OK
  is for in Ukai (since v9 a line of its own; v8 sent the tip's first "•" line): Ukai shows them as sent, so both sides
  say the same. `why` is the words
  `POST /v1/youtube`'s 409 would carry now (the tick missing, or the downloader off): `null` when links would be taken.
- `POST` body `{"schema": 1, "ticked": true|false}` → the same answer, after setting it as the downloader's own window
  does (compared and queued in one step; the same tick again writes nothing). Unticking is allowed (the window's ⋯
  menu takes it back too).
- `409 {"why", "kind": "refused"}` this Surasura has no YouTube downloader (Ukai shows no tick) · `400` a body it
  can't take · `503` no window to keep it (Ukai keeps its box as it was).

## POST /v1/youtube's 409 says which
The 409 for a missing tick now has `"kind": "risk"` (the downloader off, a run already going, … stay `"refused"`): a v8
Ukai then shows the tick in place instead of words that send him to Surasura. The words stay for an older Ukai.

## What Ukai shows (UKAI-TIDY)
- ⚙ page: the tick under YouTube while Surasura answers the `GET` (paired, running, v8), `note` under it (what the OK
  is for); read again when the page comes back into view (no timer). Not paired: the popup's Connect box, on the page.
- The YouTube popup: a button shows only when its press can do something — paired (else the Connect box is the one
  step); `why` `null` (else its words). The tick not given: the tick, in place, with the buttons right below it, off
  until it is ticked (what the OK is for stays in view; once offered it stays for that popup, ticked). *Send this video* also goes once the
  video is in Surasura (`GET /v1/stats`' `in_library`; added with no press since v5) or was just sent;
  *Send the whole playlist* stays.
- A tick given in Ukai forgets the day-long skip of the videos Surasura refused (v5's automatic add): they are asked
  again at their next open.

Older counterparts: a v8 Ukai with an older Surasura — `GET /v1/youtube/risk` is `404`: no tick shown, the buttons as
before (their press says why). A v8 Surasura with an older Ukai — the routes go unused; the 409's words as before.

---

# v9: ↩ Put back from Ukai (draft)

`hello` answers `"contract": 9`. A YouTube video in Surasura's Removed (his Remove, or v5's short watch) is brought back
from Ukai's popup with Surasura's own Put back — the same as Removed's button there, undoable there — instead of a Send
that would run the downloader again for what Removed can bring back.

## GET /v1/stats/youtube/<id>: `can_put_back`
v4's answer for a YouTube video in Removed (`removed: true`) also carries `"can_put_back": true`: this Surasura takes the
`POST` below for it. Only YouTube's; a field an older Ukai ignores.

## POST /v1/youtube/put-back
Paired, as every call but `hello`. Body `{"schema": 1, "video": "<11>"}` (the video's id, as `GET /v1/stats` takes it).
→ `200 {"ok": true, "put_back": true}` — queued in Surasura's own Put back (its bar names it, its Undo sends it back to
Removed); nothing is downloaded. The same video sent again before it lands is the same Put back, never a second.
Back by his press, it is no longer one v5's short watch acts on.
→ `409 {"why", "kind": "refused"}` the video is in no Removed (in the library already, never in it, or its file purged
from Removed after 30 days) · `400` a body it can't take · `401` / `403` · `503` busy (no library open, its store busy, or
read-only now).

## What Ukai shows
The YouTube popup, on a video whose line says `removed` and `can_put_back`: **↩ Put back** in *Send this video*'s place
(the main button; *Send the whole playlist* stays), shown only while paired, and without the risk OK (nothing is
downloaded). Pressed: "↩ Put back in Surasura" (its ? says Undo in Surasura sends it back), the button and the *Removed*
line go. A `409`: its words, and the line asked again.

Older counterparts: a v9 Ukai with an older Surasura — no `can_put_back` on the line: *Send this video* as before. A v9
Surasura with an older Ukai — the route goes unused; the line's extra field is ignored.

---

# v10: the score before Send, and ▶ Study this now (draft)

`hello` answers `"contract": 10`. For a video **not** in Surasura (its v4 line says `in_library` false and not
`removed`), Ukai's popup shows how hard it is for this learner before *Send*: `📊 ~23 new · 91% known`, the words
behind its ?. The number is New arrivals' own estimate of that text, worked out as if the video were first in NOW.
Nothing is added to the library, placed or counted into a Generate. And ▶ **Study this now** opens Surasura's journey
page on that one title (or on a video already in the library).

## POST /v1/score/<site>/<id>
Paired. `<site>` / `<id>` as `GET /v1/stats` takes them. Ukai asks it **by itself when the popup opens** (and again
when the learner picks another Netflix / Disney+ track), only for a video whose line says it isn't in Surasura.

Body, the text Ukai holds or the player loaded:
```json
{"schema": 1, "language": "ja", "title": "the tab's title", "source": "page" | "player",
 "cues": [[12.34, 15.02, "text"], …], "partial": false, "asr": false}
```
`cues` as v1's (seconds, in order, plain text; 1 to 20,000 lines). `partial`: the track is still filling (Disney+'s
segments). `asr`: YouTube's automatic captions. `source`: `page` (Netflix / Disney+'s held track, or YouTube captions
the page loaded by itself) or `player` (YouTube captions Ukai asked the player for). `title` optional (≤ 300 chars).
Ukai sends cues only in a language Surasura has a library for (`hello.languages`) and only the open library's
(the stats line's `language`).

Or, YouTube only, with no cues: `{"schema": 1, "language": "ja", "title": "…"}` → Surasura's own downloader fetches
**that one video's caption text** (no video, no audio): only with its switch on and its risk tick given, for a video
whose page names a Japanese audio or auto-caption track (Ukai's `audioOf`), at most once per video a day (a second ask
that day answers from the first fetch, no second call) and at most 20 fetched by itself a day. Add `"press": true`
when the learner pressed for it (past the day's 20: the line offers the press).

→ `200 {"ok": true, "pct": 91, "band": "ok", "score": "words", "new": 23, "new_words": ["…"], "new_more": 13,
   "lines": 412, "partial": false, "asr": false, "fresh": true, "why": null, "study": true,
   "source": "page" | "player" | "download"}`
- `pct` / `band` / `score` / `fresh` / `why` as v4's line. `new`: *N new if watched next* (New arrivals' figure);
  `null` with no Generate yet (`why` `"not counted: Generate first"`, `study` false). `new_words`: at most 10, the
  most used first; `new_more` the rest (`len(new_words) + new_more == new`). `lines`: the lines read.
  `study`: ▶ can open for it. `new_list` / `new_list_more` (Surasura 3.0.29): as v4's line, every word with its
  reading.
→ `200 {"ok": true, "pending": "counting" | "transcript"}` — no figure yet: Surasura's counter is starting, or the
  caption text is being fetched. Ask `GET` below.
→ `200 {"ok": true, "none": "no-captions" | "no-words"}` — the fetch found no caption text; or every line was music
  marks / no word.
→ `409 {"why", "kind": "in"}` the video is in the library or Removed (its v4 line is the figure) ·
  `409 {"why", "kind": "risk"}` a fetch, the risk tick not given · `409 {"why", "kind": "cap"}` a fetch past the day's
  20 without `press` · `409 {"why", "kind": "refused"}` the downloader absent or off, YouTube's hold (its words, its
  time), another fetch running, or a language that isn't the open library's ("Your open library is Chinese") ·
  `400` a body it can't take · `401` / `403` · `503` no library open, or busy.
→ `404` (`"why": "no such route"`): **a Surasura before v10.** Ukai shows v4's *Not in Surasura* line, nothing else.

## GET /v1/score/<site>/<id>
→ the answer kept for the last `POST` (any of the shapes above), or `404 {"kind": "none"}` when none was asked. Ukai
asks it every 2 s while a `pending` answer stands and the popup is open, for 60 s at most.

## POST /v1/study/<site>/<id>
Paired. Body `{"schema": 1}`. Opens Surasura's journey page on this one title in the default browser, as if it were
first in NOW: its new words, each with the line from this video its card would use. The text is the last score's (or,
for a video in the library, its own file). Nothing is added to the library.
→ `200 {"ok": true, "opened": true}` · `200 {"ok": true, "pending": "counting"}` (ask again in 2 s) ·
  `409 {"why", "kind": "none"}` no score kept, or no new words · `409 {"why", "kind": "no-plan"}` no Generate yet ·
  `400` · `401` / `403` · `503`.

## v4's line: `study`
`GET /v1/stats/<site>/<id>` for a video in the library also carries `"study": true` when ▶ can open for it.

## What Ukai shows (words PROVISIONAL)
The line sits where *Not in Surasura* sits today (Netflix / Disney+: above the track picker).
- `⏳ scoring…` while it is asked; `📊 ~23 new › · 91% known` (the % in its band's colour); its ? "If you watch it
  next: about 23 words you don't know yet. 91% of its words you know already.", then "From 412 lines of its Japanese
  captions. Nothing is added until you Send it." (`so far` when `partial`, `automatic captions` when `asr`).
- **The words (UKAI-POPUP, words PROVISIONAL):** a press on *~23 new ›* (and on v4's line's *48 new ›*) grows the
  popup in place with the list — each word, its reading beside it in hiragana (none for a word read as written),
  the line's order, `+N more` past the 200; the 🌱 young words under their own heading. A second press or Esc folds it;
  open or folded is kept (`chrome.storage.local` `wordsOpen`). It scrolls inside its own box past 300 px. The ? keeps
  its line; a bubble that would end below the popup grows the popup while it shows.
- No Generate yet: `📊 91% known · — new`. A YouTube video with no captions from the page or the player and no risk
  tick: `📊 Turn on Japanese captions to see how hard it is`, the tick in place above *Send* (v8). Past the day's 20:
  a `📊 How hard is it?` press. Otherwise a dash and the reason (`— No Japanese captions`, the hold's words, `— Your
  open library is Chinese`, `— Turn on Japanese subtitles to see how hard it is`). Surasura not running:
  `⏳ Start Surasura to see how hard it is`.
- ▶ **Study this now** beside *Send* when the answer says `study`, and under v4's line of a video in Surasura with
  `study`. Pressed: the video pauses in its tab, ▶ reads `⏳ Opening…`, one note: "Its words open in your browser;
  close that tab to come back."
- The toolbar badge never shows a score.

YouTube's captions, in this order, the next only when the one before gave nothing: (1) the `/api/timedtext` answer the
page's player already loaded in the library's language (Ukai only listens); (2) at the popup's open, on that tab only,
Ukai asks the player to load its caption track in the library's language (the manual track before `asr`), then puts
the learner's caption state back (once per video a day; never a live stream); (3) the fetch above. A translated track
(`tlang`) never counts.

Older counterparts: a v10 Ukai with an older Surasura — the `POST` answers 404: v4's line, no score, no ▶. A v10
Surasura with an older Ukai — the routes go unused; `study` on the line is ignored.

## v11 — the page's own captions with a YouTube link (UKAI-CAPTIONS, 2026-12-18)

`hello`'s `contract` is 11. To a Surasura at 11 or later, *Send this video* and *Add YouTube videos I open* add, beside
the one watch link (`urls` of exactly one `https://www.youtube.com/watch?v=<11>`), the captions the page already holds:

```
"captions": {"schema": 1, "video": "<11>", "language": "ja"|"zh", "asr": false, "source": "page"|"player",
             "title": "...", "channel": "...", "published": "YYYY-MM-DD"|null, "seconds": 123|null,
             "cues": [[start, end, "text"], ...]}
```

- From `src/yt_captions.js` `forSend`: what the hook heard (rung 1; his Send never asks again), or — the automatic add
  only — the player asked once a video a day (rung 2, the score's claim `ytScore`, his caption state put back and
  looked at again once the player settled); an ad: the add waits for it to end (`src/yt_watch.js`). Never a
  translation, never another video's, never a track whose text isn't in the language (`guessLanguage`), never a
  machine track while a manual one went unheard; the page read again at the end. Title, channel, day and length are
  the player's own (`videoDetails`, `microformat`); a title is cut at 300.
- Surasura writes it as its downloader's own transcript (no YouTube call: no risk tick, no hold) and answers
  `{"ok", "queued": 1, "added": 1, "from": "captions", "asr"}` · `{"ok", "queued": 1, "added": 0, "from": "captions",
  "asr": true, "hear": true}` (heard first) · `{"ok", "queued": 0, "added": 0, "in": true}` (in already). Captions it
  doesn't use (another language, too few lines, a partial track) → the link's route as before (`{"queued": 1}` or its
  refusals). A 400 → Ukai sends the link alone, once.
- No captions → the body of v10, today's route.

## v12 — YouTube's wait kept, where a title is, ✓ Known (FRICTION-UKAI, 2026-12-19)

`hello`'s `contract` is 12. Nothing Ukai shows carries the hold's sentence any more (the bot check, "send it again
after"): YouTube's wait is one small ⏳ whose tip says it in a few words.

- **The wait.** `GET /v1/youtube/risk` adds `"hold": {"until": <epoch s>, "tip": "YouTube says wait: in by itself
  after Sat 19:32"}` while it runs, else `null`; its `why` never carries it. Ukai draws the ⏳ beside Send (its tip the
  `tip`), Send stays. `POST /v1/youtube` during the wait (no page captions) answers 200 `{"ok", "queued": n, "held":
  true}`: Surasura keeps the link and runs it once, by itself, when the wait ends (the same checks then) — the Send's
  line is `✓ Sent to Surasura` + ⏳. An older Surasura's 409 `kind: "held"` is "later" for the automatic add (asked at
  the next open), never a day-long skip. The score's 409 `kind: "held"` draws the no-captions line (Turn CC on).
- **Captions win over the wait** (UKAI-STALE, 2026-12-19; no new number). A line that says `pending: "held"` for a
  YouTube video a tab of his shows: Ukai reads that page's captions (v11's ladder, the player asked once a video a
  day) and sends them beside its link; Surasura takes them as any captions (no download), drops the kept link and
  keeps how it was kept (his Send stays his, Ukai's add stays Ukai's, whatever the post's `auto`). The popup's line
  waits ≤ 5 s for it and shows what came (⏳ → its %). No captions on the page: nothing sent, looked at again after a
  minute. A link with no captions in the wait for a video in already, or landing now, answers `{"queued": 0, "in":
  true}` (never kept); a kept link whose video came in meanwhile is dropped at the wait's end, never run.
- **The line.** `GET /v1/stats` adds `tier` (`now` · `soon` · `goal` · `graduated` · `arrivals`), `since` `{"pct",
  "day"}` (its % when it came in, when that moved) and `pending: "held"` (kept through the wait). Ukai: the ✓'s tip
  `In Surasura · NOW` (+ `↑ 71% → 88% since Nov 3`); a Finished title `88% known · 🏁 Finished` (its own %, New
  arrivals' worker's estimate); the % shown with the plan stale (only *N new* waits); the icon's mark for a Removed
  video too, and for one not in Surasura the kept score's % (`GET /v1/score`, read only).
- **The subtitle.** `POST /v1/online-subtitle` adds `tier`: `✓ Added · 🆕 New arrivals`.
- **✓ Known.** `POST /v1/words/mark` `{"schema": 1, "lang", "word", "mark": "known" | ""}` → `{"ok", "done",
  "undo_id"}` and `POST /v1/words/undo` `{"schema": 1, "lang", "undo_id"}` → `{"ok", "done"}`: the journey page's own
  `words/mark` / `words/undo` (written as the word card's; an `undo_id` of an earlier Surasura is refused). A word of
  the *N new ›* list (🆕 only) gets a ✓; its ↩ takes back that one write. 400 (a body it can't take, a language with no
  journey, a refused undo), 409 (a write that failed), 503 (busy, no window yet), 404 (an older Surasura: no ✓).
- **Ukai alone:** Connect with Surasura not running keeps asking by itself (`⏳ Start Surasura: Ukai connects by
  itself`, Cancel; 10 min); the score never gives up while the popup is open (no "open Ukai again"); after a YouTube
  Send the line comes back by itself.

Older counterparts: a v12 Ukai with an older Surasura — no ⏳ (no `hold`), no ✓ (no route), the line as before. A v12
Surasura with an older Ukai — `held`, `hold`, `tier`, `since` go unused; a Send in the wait still lands by itself.

## v13 — the finish of a watched video (UKAI-WATCH-FIRST, 2026-12-19)

- `GET /v1/hello` → `contract: 13` and `watch_first: true|false` (Surasura's `ukai_watch_first`, on by default).
- **`POST /v1/study/<site>/<id>/finished`** `{"schema": 1, "reach": 0.93, "covered": 1312.4, "length": 1420, "at": <ms>,
  "studied": true|false, "language": "ja"}` — Ukai saw him finish it: `reach` (the furthest point the video's own clock
  reached while it counted, as a share of `length`) ≥ 0.9 and `covered` (its seconds really played: a seek covers
  nothing, 2× covers as 1×, ads never) ≥ 0.6 × `length` (`src/yt_finish.js` REACH / COVERED; Surasura checks the same
  rule again). Answers: `{"done": true, "item", "watched", "pinned"}` (studied with ▶: ✓ Done + its cards first, one
  Undo in Surasura) · `{"done": true, "item", "finished"}` (not studied, a video Ukai follows: to 🏁 Finished) ·
  `{"off": true}` (the setting off) · `{"none": true, "why"}` (in Removed; not in and no text to add it from) — each
  taken: never sent again · 503 busy (no library, another one, its landing still coming) → kept, sent again after a
  growing wait (1 min, doubled, an hour at most), a week at most · 400 → let go.
- Which videos: one studied with ▶ Study this now (the popup records it on the `opened` answer: `ytFinish`, local
  storage, a week, 200 at most), or one Ukai follows (Add YouTube videos I open). A rewatch after it was taken sends
  nothing; a new ▶ press counts again. Two tabs at once: the highest of each; two sittings: `covered` added.
- `POST /v1/youtube/watched` gains `"studied": true` for a studied video: the short watch keeps it.
- ▶'s page: `study/cards` with `"place": false` (+ Add to my library) lands it without placing it.
- A Surasura before 13 is never sent a finish; an older Ukai never sends one.
