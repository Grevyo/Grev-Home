# GrevDots: what a Dot talks to

An Echo Dot running the GrevDots program talks to Grev Home on the home network at `http://<tablet>:8471`. After it's
added, every call sends its key in the `X-GrevDot-Key` header. Its speech services run on the ZimaOS server:

| Service | Port | What |
| --- | --- | --- |
| openWakeWord | 10400 | wake word (Wyoming) |
| Whisper | 10300 | speech to text (Wyoming) |
| Piper | 10200 | text to speech (Wyoming) |
| Voice ID | 10500 | who's talking: `POST /embed` with 16 kHz 16-bit mono audio (WAV, or raw PCM with `?rate=`) → `{ "embedding": [256 numbers], "seconds": n }` |
| Audio | 10600 | a song's sound: `GET /audio/<YouTube video id>` streams MP3 (it starts after a few seconds) |

Voice ID (WeSpeaker ResNet34) keeps nothing. Grev Home keeps each person's voiceprints, never recordings.

## Adding a Dot

1. `POST /dots/pair` `{ model, version }` → `{ pairing, code, expires }`. Show the code on the ring, and say it.
2. Someone types the code on the tablet (GrevDots → Add a Dot).
3. `POST /dots/pair/check` `{ pairing }` every few seconds → `{ added, dot, key }`. The key is given once, so keep it.

## Staying up to date

`GET /dots/me?revision=<last>&wait=50` waits until something changes, then returns `{ id, revision, settings, commands }`.
Commands:

- `flash`: show which Dot it is.
- `chime`.
- `say`: say `text`.
- `learn-voice`: learn `member`'s voice (`text` is their name). Say something like "Hi Sam, say each of these after
  me", then read out four or five short sentences. Record about four seconds of each one, `POST /embed` it to Voice ID,
  and send the result to `POST /dots/me/voice` `{ member, voice: [256 numbers] }`. Finish by saying "Got it". Grev Home
  only accepts these for five minutes after it asked.

`POST /dots/me/state` `{ volume, muted, version, address, model, can }` whenever they change. `can` lists what the
program does beyond the basics: `["play"]` once it plays songs itself (see `play` below). Until it says so, songs
play on the screen.

## Buttons and questions

- `POST /dots/me/press` `{ button: action|up|down|mute, hold }`.
- `POST /dots/me/ask` `{ text, voice }`:
  - `text` is what Whisper heard.
  - `voice` is the Voice ID embedding of the same audio. It's optional, but without it Grev Home can't tell who's talking.

Both answer `{ say, listen, stop, own, show, play }`:

- Say `say` (if the settings say to speak answers).
- **`listen: true`: after speaking, listen again straight away, with no wake word.** Grev Home uses this to ask
  "Who's asking?" and hear the answer. Send that answer to `/dots/me/ask` as normal, with its `voice` too.
- `stop`: stop talking or playing. Grev Home also answers "stop", "stop the music", "pause" and similar with `stop`.
- **`play: { youtube: [video ids], title }`: a song to play on this Dot.** Only sent once the Dot's state says
  `can: ["play"]`, and its settings don't say songs play on the screen; otherwise the song opens on the tablet (or,
  if the tablet's locked, its sound plays on the tablet behind the lock screen, from the audio service on the AI's
  server, and "stop" stops it). Say `say` first, then stream
  `http://<voice server>:10600/audio/<first id>` and play it through the Dot's own speaker at its volume. If that one
  fails, try the next id. Duck the song while the Dot listens or speaks, and stop it on `stop` or a long press.
- `own`: do the button's usual job (volume, mute).

## Listening

These make talking to a Dot feel natural:

- **Answering a question (`listen: true`): start recording the moment playback of `say` ends.** Grev Home sends
  `listen: true` after "Who's asking?", whenever the AI asks something back, and with "Go on." when someone was cut
  off part way (it puts the two parts together). Keep the microphone
  open while speaking and start keeping audio as soon as the speaker stops; don't wait for a wake word, a chime or the
  microphone to restart. The person usually starts to answer within half a second.
- Drop the Dot's own voice: ignore the first ~150 ms after playback ends (echo), not more.
- **Don't stop on a short pause.** Stop recording after about 1.5 seconds of quiet once speech has started (people pause between words for
  half a second or more: a quarter-second gap is never the end), or after
  about 5 seconds if nobody has started talking (so "Who's asking?" gets its answer even after a moment's thought).
  Never stop before 1.5 seconds, and stop at 15 seconds at the most.
- Judge quiet against the room's own noise (measured just before listening), not a fixed level, so a quiet voice or a
  noisy kitchen doesn't cut someone off.
- Send the whole recording to Whisper, then the text and the voice ID embedding to `/dots/me/ask`.

## Who's asking

Grev Home answers as the first of these it can find:

1. The Dot's own setting ("It answers as" a person, or the household).
2. Whoever's unlocked on the tablet.
3. Whose voice it is (from `voice`).
4. Whoever was talking to this Dot in the last ten minutes.

Otherwise it says "Who's asking?" with `listen: true`. The answer can be a name, "guest" or "family". If it's unclear,
it asks once more, then answers as a guest. A guest can't hear or change the family's lists, supplies or calendar.
