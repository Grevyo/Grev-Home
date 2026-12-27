using System.Collections.Concurrent;
using System.Security.Cryptography;

namespace GrevOS.Agent.Organiser;

/// <summary>What a phone sends: something to add, or whether an item is ticked.</summary>
public sealed record PhoneListChange(string? Text, bool? Done);

/// <summary>
/// A list to take out on a phone: the screen shows a code to scan, and the phone opens that one list as a page on the tablet
/// (over the home Wi-Fi, on the GrevDots port). The page keeps what's ticked away from home, and sends it when it can reach
/// the tablet again. The code in the address is the key; it lasts a day, or until the agent restarts.
/// </summary>
public sealed class PhoneLists(OrganiserService organiser)
{
    private static readonly TimeSpan Lasts = TimeSpan.FromHours(24);
    private readonly ConcurrentDictionary<string, (string List, DateTimeOffset Expires)> _codes = new();

    public (string Code, DateTimeOffset Expires) Start(string listId)
    {
        foreach (var (old, c) in _codes) if (c.Expires < DateTimeOffset.UtcNow) _codes.TryRemove(old, out _);
        var code = Convert.ToHexString(RandomNumberGenerator.GetBytes(9)).ToLowerInvariant();
        var expires = DateTimeOffset.UtcNow + Lasts;
        _codes[code] = (listId, expires);
        return (code, expires);
    }

    /// <summary>The list a code is for, while it works and the list is still there.</summary>
    public FamilyList? Get(string code) =>
        _codes.TryGetValue(code, out var c) && c.Expires > DateTimeOffset.UtcNow ? organiser.GetList(c.List) : null;

    /// <summary>The page the phone opens. Everything on it is filled in by its script, so nothing from the list is in the HTML.</summary>
    public const string Page = """
        <!DOCTYPE html>
        <html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Grev Home list</title>
        <style>
          * { box-sizing: border-box; }
          body { margin: 0; font: 18px/1.4 system-ui, sans-serif; background: #070b1a; color: #eef3ff; }
          main { max-width: 560px; margin: 0 auto; padding: 16px 16px 40px; }
          h1 { font-size: 26px; margin: 4px 0; }
          #status { color: #a9b7dc; font-size: 15px; min-height: 1.4em; margin-bottom: 10px; }
          button, input { font: inherit; color: inherit; border: 1px solid #2a3766; border-radius: 14px; background: #141e42; min-height: 52px; padding: 0 16px; }
          form { display: flex; gap: 8px; margin-bottom: 12px; }
          input { flex: 1; min-width: 0; }
          form button { background: linear-gradient(135deg, #2fc7ff, #8b5cf6); border: none; font-weight: 700; }
          .item { display: flex; align-items: center; gap: 14px; width: 100%; margin-bottom: 8px; text-align: left; font-size: 20px; padding: 10px 14px; }
          .item i { flex: none; width: 30px; height: 30px; border: 2px solid #9fb0d8; border-radius: 9px; display: grid; place-items: center; font-style: normal; font-size: 19px; color: #04121c; }
          .item.done { opacity: .6; text-decoration: line-through; }
          .item.done i { background: #3ee08f; border-color: #3ee08f; }
          #copy { width: 100%; margin-top: 14px; }
        </style></head>
        <body><main>
          <h1 id="name">List</h1>
          <div id="status">Loading…</div>
          <form id="add"><input id="text" maxlength="120" placeholder="Add something" autocomplete="off"><button>Add</button></form>
          <div id="items"></div>
          <button id="copy">Copy the list</button>
        </main>
        <script>
          const url = location.pathname + '/items', key = 'list:' + location.pathname;
          const $ = (id) => document.getElementById(id);
          let kept = { name: 'List', items: [], ticks: {}, adds: [] };
          try { kept = Object.assign(kept, JSON.parse(localStorage.getItem(key) || '{}')); } catch { }
          const keep = () => { try { localStorage.setItem(key, JSON.stringify(kept)); } catch { } };
          const doneNow = (i) => i.id in kept.ticks ? kept.ticks[i.id] : i.done;
          function paint() {
            $('name').textContent = kept.name;
            document.title = kept.name;
            const row = (text, done, tap) => {
              const b = document.createElement('button'), tick = document.createElement('i'), words = document.createElement('span');
              b.className = done ? 'item done' : 'item'; tick.textContent = done ? '✓' : ''; words.textContent = text;
              b.setAttribute('aria-pressed', done); b.append(tick, words); b.onclick = tap;
              return b;
            };
            const rows = [...kept.items].sort((a, b) => doneNow(a) - doneNow(b)).map((i) => row(i.text, doneNow(i), () => { kept.ticks[i.id] = !doneNow(i); keep(); paint(); send(); }));
            $('items').replaceChildren(...kept.adds.map((a, n) => row(a.text, a.done, () => { kept.adds[n].done = !a.done; keep(); paint(); })), ...rows);
          }
          let busy = false;
          async function send() {
            if (busy) return;
            busy = true;
            try {
              const call = (at, method, body) => fetch(at, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined });
              const over = (r) => { if (r.status === 410) throw new Error('over'); return r; };
              while (kept.adds.length) { const a = kept.adds[0]; over(await call(url, 'POST', a)); kept.adds = kept.adds.filter((x) => x !== a); keep(); }
              for (const [id, done] of Object.entries(kept.ticks)) { over(await call(url + '/' + id, 'PUT', { done })); if (kept.ticks[id] === done) delete kept.ticks[id]; keep(); }
              const now = await over(await call(url, 'GET')).json();
              kept.name = now.name; kept.items = now.items; keep(); paint();
              $('status').textContent = 'Up to date with Grev Home. Keep this page open when you go out.';
            } catch (e) {
              $('status').textContent = e.message === 'over' ? 'This code has run out. Scan a new one on the screen to send your ticks.' : 'Away from home: ticks are kept here, and sent when you’re back.';
            }
            busy = false;
          }
          $('add').onsubmit = (e) => { e.preventDefault(); const text = $('text').value.trim(); if (!text) return; $('text').value = ''; kept.adds.push({ text, done: false }); keep(); paint(); send(); };
          $('copy').onclick = () => {
            const words = document.createElement('textarea');
            words.value = [...kept.adds.filter((a) => !a.done), ...kept.items.filter((i) => !doneNow(i))].map((i) => i.text).join('\n');
            document.body.append(words); words.select();
            const ok = document.execCommand('copy'); words.remove();
            $('copy').textContent = ok ? 'Copied' : 'Couldn’t copy';
            setTimeout(() => { $('copy').textContent = 'Copy the list'; }, 2000);
          };
          paint(); send(); setInterval(send, 15000);
          document.addEventListener('visibilitychange', () => { if (!document.hidden) send(); });
        </script></body></html>
        """;
}
