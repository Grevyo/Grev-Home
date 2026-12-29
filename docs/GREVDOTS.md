# GrevDots: what a Dot talks to

An Echo Dot running the GrevDots program talks to Grev Home on the home network at `http://<tablet>:8471`. After it's
added, every call sends its key in the `X-GrevDot-Key` header. Its speech services run on the ZimaOS server:

| Service | Port | What |
| --- | --- | --- |
| openWakeWord | 10400 | wake word (Wyoming): `grevmind` (ours, from `--custom-model-dir /custom`), alexa, hey_jarvis, hey_mycroft, hey_rhasspy |
| Whisper | 10300 | speech to text (Wyoming) |
| GrevMind’s voice service | 10200 | text to speech (Wyoming), in the voice chosen in GrevDots → Voice. It speaks as Alba (Piper) if that one fails, and ignores the voice a Dot asks for |
| Voice ID | 10500 | who's talking: `POST /embed` with 16 kHz 16-bit mono audio (WAV, or raw PCM with `?rate=`) → `{ "embedding": [256 numbers], "seconds": n }` |
| Audio | 10600 | a song's sound: `GET /audio/<YouTube video id>` streams MP3 (it starts after a few seconds) |

Voice ID (WeSpeaker ResNet34) keeps nothing. Grev Home keeps each person's voiceprints, never recordings.

## Adding a Dot

1. `POST /dots/pair` `{ model, version }` → `{ pairing, code, expires }`. Show the code on the ring, and say it.
2. Someone types the code on the tablet (GrevDots → Add a Dot).
3. `POST /dots/pair/check` `{ pairing }` every few seconds → `{ added, dot, key }`. The key is given once, so keep it.

## Staying up to date

`GET /dots/me?revision=<last>&wait=50` waits until something changes, then returns `{ id, revision, settings, commands, speaker }`
(`speaker`: see [The tablet's speaker](#the-tablets-speaker)). Commands:

- `flash`: show which Dot it is.
- `chime`.
- `say`: say `text`.
- `speaker`: `speaker` has changed. It's in this same answer, so there's nothing else to do.
- `learn-voice`: learn `member`'s voice (`text` is their name). Say something like "Hi Sam, say each of these after
  me", then read out four or five short sentences. Record about four seconds of each one, `POST /embed` it to Voice ID,
  and send the result to `POST /dots/me/voice` `{ member, voice: [256 numbers] }`. Finish by saying "Got it". Grev Home
  only accepts these for five minutes after it asked.

`POST /dots/me/state` `{ volume, muted, version, address, model, can }` whenever they change. `can` lists what the
program does beyond the basics: `"play"` once it plays songs itself (see `play` below), and `"speaker"` once it can
play the tablet's sound (see [The tablet's speaker](#the-tablets-speaker)). Until it says so, songs play on the screen.
`address` is the Dot's IP address on the home network.

## Buttons and questions

- `POST /dots/me/press` `{ button: action|up|down|mute, hold }`.
- `POST /dots/me/ask` `{ text, voice, wake, score }`:
  - `text` is what Whisper heard.
  - `voice` is the Voice ID embedding of the same audio. It's optional, but without it Grev Home can't tell who's talking.
  - `wake` is what woke it (`grevmind`, or `button`; leave it out after `listen: true`) and `score` how sure the wake service was (0 to 1). They're
    for the list of what each Dot heard. Woken by its word with nothing said, send `text` empty, so a Dot that wakes by itself shows up.
  - Several things in one go ("close this and open YouTube Music") are all done, in order. Each is only said to be done once it is.
  - What sounds like the television or people talking, a phrase repeated three times, or no words at all gets an empty answer: say nothing, and
    go back to waiting.

Both answer `{ say, listen, stop, own, show, play }`:

- Say `say` (if the settings say to speak answers).
- **`listen: true`: after speaking, listen again straight away, with no wake word.** Grev Home uses this to ask
  "Who's asking?" and hear the answer. Send that answer to `/dots/me/ask` as normal, with its `voice` too.
- **`listen: false` (or missing): after speaking, stop listening and go back to waiting for the wake word.** This is
  every answer that doesn't ask anything back. Never keep the microphone open for a follow-up on your own: Grev Home
  decides, and only says `listen: true` when its answer ends with a question.
- `stop`: stop talking or playing. Grev Home also answers "stop", "stop the music", "pause" and similar with `stop`, and
  pauses whatever plays on the tablet. "Close the app", "close it" or "close YouTube", however it's put, closes it on the tablet (with
  `stop`), and it says so once it really has closed. Songs and videos open in YouTube, or in YouTube Music only when it's asked for by name.
  A name that matches nothing at home but sounds like one thing that does is asked about ("Did you mean eggs?", with
  `listen: true`): only a yes does it.
- **`play: { youtube: [video ids], title }`: a song to play on this Dot.** Only sent once the Dot's state says
  `can: ["play"]`, and its settings don't say songs play on the screen; otherwise the song opens on the tablet (or,
  if the tablet's locked, its sound plays on the tablet behind the lock screen, from the audio service on the AI's
  server, and "stop" stops it). Say `say` first, then stream
  `http://<voice server>:10600/audio/<first id>` and play it through the Dot's own speaker at its volume. If that one
  fails, try the next id. Duck the song while the Dot listens or speaks, and stop it on `stop` or a long press.
- `own`: do the button's usual job (volume, mute).

## The tablet's speaker

A Dot can be the tablet's speaker: songs and videos open on the tablet, and their sound comes out of the Dot. It moves
there by itself when a song or video is asked for on that Dot, and back to the tablet once nothing has played for 10
minutes. On the tablet, tap the time: "Sound comes out of" switches between the tablet and any Dot at any time.

- Say `"speaker"` in `can`, with `address`, in `POST /dots/me/state`. Until then, the Dot isn't offered.
- **While it's the speaker, `/dots/me` has `speaker: { port: 8472, token }`**; otherwise `speaker` is null.
- Listen on that port for `PUT /speaker`. Take it only if its `X-GrevDot-Speaker` header is that token, and only while
  `speaker` isn't null; otherwise answer 403. A newer connection replaces an older one.
- The body is the sound as it plays, sent until the tablet stops: raw 48 kHz 16-bit signed little-endian mono
  (`Content-Type: audio/L16; rate=48000; channels=1`), with no header. Play it through the Dot's own speaker at its
  volume, keeping no more than about 150 ms buffered, so it stays in step with the video. When nothing's playing, the
  tablet sends silence or nothing.
- Duck it while the Dot listens or speaks, as for a song. `stop` and a long press stop the Dot's own talking or song,
  not this: the tablet keeps control of what it plays.
- When `speaker` goes back to null, close the connection and stop playing.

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
- Once someone has spoken, anything well below their own voice (under about a third) is quiet too, so music that starts up doesn't hold the
  recording open for the full 15 seconds.
- **The stop word (`settings.voice.stopWord`, `hey_mycroft` unless changed, empty for none).** While recording, send the same audio to the wake
  service too, listening for that word. When it's heard, stop at once. With nothing said before it, send nothing and go back to waiting; otherwise
  carry on as if the person had finished. Grev Home takes the word itself off the end of `text`.
- `settings.voice.sensitivity` (1 to 10) is how easily it wakes: ask the wake service for a score of 0.5 in two 80 ms frames in a row at 5, more
  below it and less above.
- Judge quiet against the room's own noise (measured just before listening), not a fixed level, so a quiet voice or a
  noisy kitchen doesn't cut someone off.
- Send the whole recording to Whisper, then the text and the voice ID embedding to `/dots/me/ask`.
- **After the answer, the reply's `listen` decides what's next, and nothing else does.** `listen: true`: one more
  recording, as above (with no wake word). `listen: false`: the conversation is over: close the follow-up window, turn
  the ring off and wait for the wake word again. If nobody speaks within the 5 seconds of a `listen: true`, end the
  same way, without sending anything. Music playing in the room doesn't change this: hearing over music only helps the
  wake word, it never keeps the Dot listening.
- `"good morning"` (the day ahead) and `"goodnight"` (the tablet's screen goes to sleep) are answered by Grev Home itself.

## Who's asking

Grev Home answers as the first of these it can find:

1. The Dot's own setting ("It answers as" a person, or the household).
2. Whoever's unlocked on the tablet.
3. Whose voice it is (from `voice`).
4. Whoever was talking to this Dot in the last ten minutes.

Otherwise it says "Who's asking?" with `listen: true`. The answer can be a name, "guest" or "family". If it's unclear,
it asks once more, then answers as a guest. A guest can't hear or change the family's lists, supplies or calendar.
