# GrevDots: what a Dot talks to

An Echo Dot running the GrevDots program talks to Grev Home on the home network at `http://<tablet>:8471`. After it's
added, every call sends its key in the `X-GrevDot-Key` header. Its speech services run on the ZimaOS server:

| Service | Port | What |
| --- | --- | --- |
| openWakeWord | 10400 | wake word (Wyoming) |
| Whisper | 10300 | speech to text (Wyoming) |
| Piper | 10200 | text to speech (Wyoming) |
| Voice ID | 10500 | who's talking: `POST /embed` with 16 kHz 16-bit mono audio (WAV, or raw PCM with `?rate=`) → `{ "embedding": [256 numbers], "seconds": n }` |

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

`POST /dots/me/state` `{ volume, muted, version, address, model }` whenever they change.

## Buttons and questions

- `POST /dots/me/press` `{ button: action|up|down|mute, hold }`.
- `POST /dots/me/ask` `{ text, voice }`:
  - `text` is what Whisper heard.
  - `voice` is the Voice ID embedding of the same audio. It's optional, but without it Grev Home can't tell who's talking.

Both answer `{ say, listen, stop, own, show }`:

- Say `say` (if the settings say to speak answers).
- **`listen: true`: after speaking, listen again straight away, with no wake word.** Grev Home uses this to ask
  "Who's asking?" and hear the answer. Send that answer to `/dots/me/ask` as normal, with its `voice` too.
- `stop`: stop talking or playing.
- `own`: do the button's usual job (volume, mute).

## Who's asking

Grev Home answers as the first of these it can find:

1. The Dot's own setting ("It answers as" a person, or the household).
2. Whoever's unlocked on the tablet.
3. Whose voice it is (from `voice`).
4. Whoever was talking to this Dot in the last ten minutes.

Otherwise it says "Who's asking?" with `listen: true`. The answer can be a name, "guest" or "family". If it's unclear,
it asks once more, then answers as a guest. A guest can't hear or change the family's lists, supplies or calendar.
