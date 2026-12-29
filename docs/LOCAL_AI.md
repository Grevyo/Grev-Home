# Local AI

Settings → Local AI connects Grev Home to an AI on the home network. The button that opens it says *Ask Local AI*
until it is renamed there.

## ZimaOS and similar

Enter the address the server opens with (`192.168.1.50` or `zimaos.local`) and tap **Find my AI**. ZimaOS, CasaOS,
Umbrel and the like run each AI app on its own port, so Grev Home tries these:

| App | Port |
|---|---|
| Ollama | 11434 |
| Open WebUI | 3000, 3050 or 8080 |
| LocalAI, llama.cpp | 8080 |
| LM Studio | 1234 |

For an app on another port, add it to the address (`192.168.1.50:4000`). Ollama needs no key. Open WebUI needs an API
key, made in its own settings under Account.

## When the AI is GrevMind

If the connected AI is GrevMind on the family's server, the tablet links to it by itself, with the same address and key. The tablet always
calls out, so nothing on it is opened to the network.

- **Everyday requests need no AI.** Lists, supplies, the calendar, chores, timers and reminders are understood by the tablet, and work with the
  server or the internet down.
- **What's said to be done was done.** If the AI claims a change that no tool made, it's asked once more, and then the answer says nothing was changed. A plain question never changes anything.
- **Other devices** GrevMind lets in can ask the tablet things. They get everyday jobs only: never the Wi-Fi password or money, and nothing
  comes off the calendar without a yes. A device that may only look changes nothing.
- "Remember that…" and "forget that…" go to GrevMind's memory. "Remember to…" is still a reminder.
- **Daily news.** Each person can turn it on in their account settings, choose what to follow and when it's ready. GrevMind searches the web for
  each one and sums up what's new, with where it came from. It opens as pages on the tablet and can be read out: "read me my news", "read the
  Arsenal section", "read page two", "next". Only that person sees or hears it, and GrevMind isn't told whose it is. The words they follow are
  sent to web search engines. Two months of them are kept.
- **The whole story.** Opening one gives it in full, with who, where, when and why, and its sources. The arrow at the top goes back to the front page
  before it leaves the news. If all that could be found was a line or two, as with a video, it says so.
- **Reading or watching further.** Each source opens the article or video itself, on the tablet or on a phone by its code. On the tablet it's a private browser
  that forgets everything and closes when it's left. Only addresses in that person's own news can be opened this way. A video that isn't on YouTube can also be looked for there.
- **Getting it again.** Asked for again the same day, what's new goes first and what was already there stays below it, as one edition.
- **Dates and pictures.** Each article says when it came out, by its own page where that says, or else the day the search gives. A story shows the picture its article
  or video shows of itself. GrevMind fetches it, so the site never sees the tablet. Pictures stay on the tablet for 35 days and are only shown to that person.
- **Reading aloud.** The tablet's own speaker reads it, in the Dots' voice. The volume shows beside Stop while it reads.
- **Groups.** Things can be followed together, like "Gaming" or "AI": one section with only its best six stories or fewer, chosen from what's found
  for all of them. The group's name says what's meant, so Claude under "AI" isn't Claude Monet. A whole list can be typed or pasted in one go, and
  a line like "Gaming: CS2, Palworld" makes a group. Groups need GrevMind from the same release or newer.
- **The week's and month's news** are made from the stories in each day's news, so nothing is searched for again: what mattered most, with
  stories that carried on over several days told as one. The week's is ready on the day they choose, the month's on the 1st, and either can be
  made at any time: "read me this week's news". They need two days of news or more, and GrevMind from the same release or newer.
- What was asked and done goes to GrevMind's history, which the family can see and clear in its Control Centre.

Without GrevMind, all of this is simply off and everything else works as before.
