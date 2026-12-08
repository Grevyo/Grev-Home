using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.SystemServices;

namespace GrevOS.Agent.Calendar;

/// <summary>An event read from a photo, to check before it goes on the calendar. Start and End are HH:mm, or null all day.</summary>
public sealed record FoundEvent(string Title, string Date, string? Start, string? End, string? Location, string? Notes);

/// <summary>One photo on its way: waiting for the phone, reading it, ready (with what it found) or failed.</summary>
public sealed record PhotoImportState(string State, IReadOnlyList<FoundEvent> Events, string? Error, DateTimeOffset Expires);

/// <summary>
/// Events from a photo: the screen shows a code to scan, the phone opens a page on the tablet (over the home Wi-Fi, on the
/// GrevDots port) and sends a photo of a school letter, invite or rota, and GM-Home-1 reads the events out of it. A model
/// that can see reads the photo itself; otherwise the words are read off it first (tesseract), and it reads those. Each
/// code works once, for fifteen minutes. Nothing is kept after it's read.
/// </summary>
public sealed partial class PhotoImport(AiAgentService ai, ICommandRunner runner, ILogger<PhotoImport> logger)
{
    public const int MostBytes = 12 * 1024 * 1024;
    private static readonly TimeSpan Lasts = TimeSpan.FromMinutes(15);
    private readonly ConcurrentDictionary<string, PhotoImportState> _imports = new();

    public (string Code, DateTimeOffset Expires) Start()
    {
        foreach (var (old, s) in _imports) if (s.Expires < DateTimeOffset.UtcNow) _imports.TryRemove(old, out _);
        var code = Convert.ToHexString(RandomNumberGenerator.GetBytes(9)).ToLowerInvariant();
        var expires = DateTimeOffset.UtcNow + Lasts;
        _imports[code] = new("waiting", [], null, expires);
        return (code, expires);
    }

    public PhotoImportState? Get(string code) => _imports.TryGetValue(code, out var s) && s.Expires > DateTimeOffset.UtcNow ? s : null;

    /// <summary>The phone sent its photo: read it in the background. False when the code isn't waiting for one.</summary>
    public bool Receive(string code, byte[] photo, string type)
    {
        if (Get(code) is not { State: "waiting" } waiting) return false;
        _imports[code] = waiting with { State = "reading" };
        _ = Task.Run(async () =>
        {
            try
            {
                var found = await ReadAsync(photo, type, CancellationToken.None);
                _imports[code] = waiting with { State = "ready", Events = found };
            }
            catch (Exception ex)
            {
                logger.LogInformation("Couldn't read events from a photo: {Message}", ex.Message);
                _imports[code] = waiting with { State = "failed", Error = ex is PhotoProblem ? ex.Message : "Couldn't read that photo. Try again with the page flat and well lit." };
            }
        });
        return true;
    }

    private sealed class PhotoProblem(string message) : Exception(message);

    private static string Instructions(DateOnly today) => $"""
        You read photos and text of school letters, party invites, rotas, fixtures lists and flyers, and pull out the events in them.
        Today is {today.ToString("dddd d MMMM yyyy", CultureInfo.GetCultureInfo("en-GB"))}.
        Reply with only JSON: an array of objects with "title" (short, e.g. "Year 3 trip to the zoo"), "date" (YYYY-MM-DD),
        "start" and "end" (HH:mm, 24-hour, or null when there's no time), "location" (or null) and "notes" (one short line,
        e.g. "Bring a packed lunch", or null). A date with no year is the next one coming. Each day of something that runs
        over several days is its own event. If there are no events, reply [].
        """;

    internal async Task<IReadOnlyList<FoundEvent>> ReadAsync(byte[] photo, string type, CancellationToken ct)
    {
        if (ai.Connection is null) throw new PhotoProblem("Connect Local AI first (Settings → Local AI): it reads the photo.");
        var today = DateOnly.FromDateTime(DateTime.Now);
        // A model that can see reads the photo itself.
        try
        {
            if (Parse(await ai.ReadAsync(Instructions(today), "The events in this photo:", photo, type, ct)) is { } seen) return seen;
        }
        catch (HttpRequestException ex) { logger.LogInformation("The AI couldn't take the photo itself ({Message}), so reading its words first", ex.Message); }
        // Otherwise read the words off it, and the AI reads those.
        var words = await WordsAsync(photo, ct);
        if (string.IsNullOrWhiteSpace(words)) throw new PhotoProblem("Couldn't make out any words. Try again with the page flat, close up and well lit.");
        return Parse(await ai.ReadAsync(Instructions(today), $"The events in this text, read off a photo:\n\n{words[..Math.Min(8000, words.Length)]}", null, type, ct))
            ?? throw new PhotoProblem("Local AI didn't send back events it could use. Try again.");
    }

    /// <summary>The words on a photo, read by tesseract.</summary>
    private async Task<string> WordsAsync(byte[] photo, CancellationToken ct)
    {
        var file = Path.Combine(Path.GetTempPath(), $"grevos-photo-{Guid.NewGuid():N}");
        try
        {
            await File.WriteAllBytesAsync(file, photo, ct);
            var read = await runner.RunAsync("tesseract", [file, "stdout", "-l", "eng"], ct);
            return read.ExitCode == 0 ? read.Output : throw new PhotoProblem("This tablet can't read words off photos, and the AI can't see pictures.");
        }
        finally { try { File.Delete(file); } catch (IOException) { } }
    }

    /// <summary>The events in the AI's reply, checked; null when it isn't the JSON asked for.</summary>
    internal static IReadOnlyList<FoundEvent>? Parse(string? reply)
    {
        if (reply is null) return null;
        var (from, to) = (reply.IndexOf('['), reply.LastIndexOf(']'));
        if (from < 0 || to <= from) return null;
        try
        {
            using var doc = JsonDocument.Parse(reply[from..(to + 1)]);
            var found = new List<FoundEvent>();
            foreach (var e in doc.RootElement.EnumerateArray())
            {
                if (e.ValueKind != JsonValueKind.Object) continue;
                string? Text(string name, int most) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && v.GetString()!.Trim() is { Length: > 0 } t ? t[..Math.Min(most, t.Length)] : null;
                string? Time(string name) => Text(name, 5) is { } t && TimePattern().IsMatch(t) ? t.PadLeft(5, '0') : null;
                if (Text("title", 120) is not { } title || Text("date", 10) is not { } date
                    || !DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) continue;
                var start = Time("start");
                found.Add(new FoundEvent(title, date, start, start is null ? null : Time("end"), Text("location", 200), Text("notes", 300)));
                if (found.Count == 30) break;
            }
            return found;
        }
        catch (JsonException) { return null; }
    }

    [GeneratedRegex(@"^(?:[01]?\d|2[0-3]):[0-5]\d$")]
    private static partial Regex TimePattern();

    /// <summary>The page the phone opens: take or choose a photo, and send it.</summary>
    public static string PhonePage(string code) => $$"""
        <!DOCTYPE html>
        <html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Grev Home: events from a photo</title>
        <style>
          body { margin: 0; font: 18px/1.5 system-ui, sans-serif; background: #070b1a; color: #eef3ff; display: grid; place-items: center; min-height: 100vh; }
          main { width: min(92vw, 460px); text-align: center; }
          h1 { font-size: 26px; margin: 0 0 8px; }
          p { color: #a9b7dc; }
          label { display: block; margin: 24px 0; padding: 22px; border-radius: 18px; background: linear-gradient(135deg, #2fc7ff, #8b5cf6); color: #fff; font-weight: 700; font-size: 20px; cursor: pointer; }
          input { display: none; }
          #status { min-height: 1.5em; font-weight: 600; }
        </style></head>
        <body><main>
          <h1>📷 Events from a photo</h1>
          <p>Take a photo of a school letter, invite or rota, flat and well lit. Grev Home reads the events and shows them on the screen to check.</p>
          <label>Take or choose a photo<input id="photo" type="file" accept="image/*" capture="environment"></label>
          <div id="status"></div>
        </main>
        <script>
          const status = document.getElementById('status');
          document.getElementById('photo').addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            if (file.size > {{MostBytes}}) { status.textContent = 'That photo is too big. Try a smaller one.'; return; }
            status.textContent = 'Sending…';
            try {
              const r = await fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': file.type || 'image/jpeg' }, body: file });
              status.textContent = r.ok ? '✅ Sent! Look at the screen.' : (await r.text()) || 'That didn’t work. Scan the code on the screen again.';
            } catch { status.textContent = 'Couldn’t reach Grev Home. Are you on the home Wi-Fi?'; }
          });
        </script></body></html>
        """;
}
