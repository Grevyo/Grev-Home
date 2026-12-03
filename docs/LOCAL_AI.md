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
