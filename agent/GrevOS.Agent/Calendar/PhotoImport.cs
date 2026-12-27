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

/// <summary>Something for home supplies read from a receipt or a barcode. PackSize, Unit and Pack (boxes, tins) come with a barcode, when it says; with no Unit, PackSize is how many are in it.</summary>
public sealed record FoundItem(string Name, double Quantity, double? PackSize = null, string? Unit = null, string? Barcode = null, string? Pack = null);

/// <summary>What school is giving for lunch on a day, read from a menu: "Fish fingers or pasta bake".</summary>
public sealed record FoundMenuDay(string Date, string Food);

/// <summary>
/// One photo on its way: waiting for the camera or phone, reading it, ready (with what it found) or failed. Kind is what it's of:
/// "events" (a letter or invite), "receipt", "barcode" or "menu" (school lunches).
/// </summary>
public sealed record PhotoImportState(string State, IReadOnlyList<FoundEvent> Events, string? Error, DateTimeOffset Expires, string Kind = "events",
    IReadOnlyList<FoundItem>? Items = null, IReadOnlyList<FoundMenuDay>? Menu = null);

/// <summary>
/// Events from a photo: taken with the tablet's camera, or the screen shows a code to scan, the phone opens a page on the tablet (over the home Wi-Fi, on the
/// GrevDots port) and sends a photo of a school letter, invite or rota, and GM-Home-1 reads the events out of it. A model
/// that can see reads the photo itself; otherwise the words are read off it first (tesseract), and it reads those. Each
/// code works once, for fifteen minutes. Nothing is kept after it's read.
/// </summary>
public sealed partial class PhotoImport(AiAgentService ai, ICommandRunner runner, IHttpClientFactory http, AgentOptions options, ILogger<PhotoImport> logger)
{
    public const string HttpClientName = "food";
    public static readonly string[] Kinds = ["events", "receipt", "barcode", "menu"];
    public const int MostBytes = 12 * 1024 * 1024;
    private static readonly TimeSpan Lasts = TimeSpan.FromMinutes(15);
    private readonly ConcurrentDictionary<string, PhotoImportState> _imports = new();

    public (string Code, DateTimeOffset Expires) Start(string kind = "events")
    {
        foreach (var (old, s) in _imports) if (s.Expires < DateTimeOffset.UtcNow) _imports.TryRemove(old, out _);
        var code = Convert.ToHexString(RandomNumberGenerator.GetBytes(9)).ToLowerInvariant();
        var expires = DateTimeOffset.UtcNow + Lasts;
        _imports[code] = new("waiting", [], null, expires, Kinds.Contains(kind) ? kind : "events");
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
                _imports[code] = waiting.Kind switch
                {
                    "receipt" => waiting with { State = "ready", Items = await ReceiptAsync(photo, type, CancellationToken.None) },
                    "menu" => waiting with { State = "ready", Menu = await MenuAsync(photo, type, CancellationToken.None) },
                    "barcode" => waiting with { State = "ready", Items = [await BarcodeAsync(photo, CancellationToken.None)] },
                    _ => waiting with { State = "ready", Events = await ReadAsync(photo, type, CancellationToken.None) },
                };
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
        Today is {today.ToString("dddd d MMMM yyyy", CultureInfo.InvariantCulture)}.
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

    private static string MenuInstructions(DateOnly today) => $"""
        You read photos and text of school lunch menus and list what's for lunch each day.
        Today is {today.ToString("dddd d MMMM yyyy", CultureInfo.InvariantCulture)}.
        Reply with only JSON: an array of objects with "date" (YYYY-MM-DD) and "food" (the main choices that day in a few words,
        as a parent would say them, e.g. "Fish fingers or pasta bake, then jelly"). Copy what it says and never make up food.
        A menu with "week commencing" dates is for those weeks: give each day of the ones in the next four weeks.
        Days with no dates at all are this week's, or next week's when today is a Friday, Saturday or Sunday.
        Monday to Friday only. If there is no menu, reply [].
        """;

    /// <summary>What's for lunch each day, from a photo of the school's menu.</summary>
    internal async Task<IReadOnlyList<FoundMenuDay>> MenuAsync(byte[] photo, string type, CancellationToken ct)
    {
        if (ai.Connection is null) throw new PhotoProblem("Connect Local AI first (Settings → Local AI): it reads the menu.");
        var today = DateOnly.FromDateTime(DateTime.Now);
        try
        {
            if (ParseMenu(await ai.ReadAsync(MenuInstructions(today), "The lunches on this menu:", photo, type, ct), today) is { } seen) return seen;
        }
        catch (HttpRequestException ex) { logger.LogInformation("The AI couldn't take the menu itself ({Message}), so reading its words first", ex.Message); }
        var words = await WordsAsync(photo, ct);
        if (string.IsNullOrWhiteSpace(words)) throw new PhotoProblem("Couldn't make out the menu. Try again with it flat, close up and well lit.");
        return ParseMenu(await ai.ReadAsync(MenuInstructions(today), $"The lunches on this menu, read off a photo:\n\n{words[..Math.Min(8000, words.Length)]}", null, type, ct), today)
            ?? throw new PhotoProblem("Local AI didn't send back a menu it could use. Try again.");
    }

    /// <summary>The school days in the AI's reply from today on, one each; null when it isn't the JSON asked for.</summary>
    internal static IReadOnlyList<FoundMenuDay>? ParseMenu(string? reply, DateOnly today)
    {
        if (reply is null) return null;
        var (from, to) = (reply.IndexOf('['), reply.LastIndexOf(']'));
        if (from < 0 || to <= from) return null;
        try
        {
            using var doc = JsonDocument.Parse(reply[from..(to + 1)]);
            var found = new SortedDictionary<string, string>(StringComparer.Ordinal);
            foreach (var e in doc.RootElement.EnumerateArray())
            {
                if (e.ValueKind != JsonValueKind.Object) continue;
                string? Text(string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && v.GetString()!.Trim() is { Length: > 0 } t ? t : null;
                if (Text("food") is not { } food || !DateOnly.TryParseExact(Text("date"), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)) continue;
                if (day < today || day > today.AddDays(60) || day.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) continue;
                found.TryAdd(day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), food[..Math.Min(160, food.Length)]);
            }
            return [.. found.Select(f => new FoundMenuDay(f.Key, f.Value))];
        }
        catch (JsonException) { return null; }
    }

    private static string ReceiptInstructions => """
        You read photos and text of shopping receipts and list the groceries and household things bought.
        Reply with only JSON: an array of objects with "name" (what it is, as a family would say it, without the brand or size:
        "Semi-skimmed milk", "Bananas", "Toilet roll") and "quantity" (how many were bought, a number; 1 if it doesn't say).
        Leave out bags, deposits, discounts, totals, payments and anything that isn't a thing bought. If there are none, reply [].
        """;

    /// <summary>What was bought, from a photo of the receipt.</summary>
    internal async Task<IReadOnlyList<FoundItem>> ReceiptAsync(byte[] photo, string type, CancellationToken ct)
    {
        if (ai.Connection is null) throw new PhotoProblem("Connect Local AI first (Settings → Local AI): it reads the receipt.");
        try
        {
            if (ParseItems(await ai.ReadAsync(ReceiptInstructions, "What was bought on this receipt:", photo, type, ct)) is { } seen) return seen;
        }
        catch (HttpRequestException ex) { logger.LogInformation("The AI couldn't take the receipt itself ({Message}), so reading its words first", ex.Message); }
        var words = await WordsAsync(photo, ct);
        if (string.IsNullOrWhiteSpace(words)) throw new PhotoProblem("Couldn't make out the receipt. Try again with it flat, close up and well lit.");
        return ParseItems(await ai.ReadAsync(ReceiptInstructions, $"What was bought, from this receipt's text:\n\n{words[..Math.Min(8000, words.Length)]}", null, type, ct))
            ?? throw new PhotoProblem("Local AI didn't send back a list it could use. Try again.");
    }

    /// <summary>The things in the AI's reply, checked; null when it isn't the JSON asked for.</summary>
    internal static IReadOnlyList<FoundItem>? ParseItems(string? reply)
    {
        if (reply is null) return null;
        var (from, to) = (reply.IndexOf('['), reply.LastIndexOf(']'));
        if (from < 0 || to <= from) return null;
        try
        {
            using var doc = JsonDocument.Parse(reply[from..(to + 1)]);
            var found = new List<FoundItem>();
            foreach (var e in doc.RootElement.EnumerateArray())
            {
                if (e.ValueKind != JsonValueKind.Object || !e.TryGetProperty("name", out var n) || n.ValueKind != JsonValueKind.String || n.GetString()!.Trim() is not { Length: > 0 } name) continue;
                var quantity = e.TryGetProperty("quantity", out var q) && q.ValueKind == JsonValueKind.Number && q.GetDouble() is > 0 and <= 100 and var count ? Math.Round(count) : 1;
                var same = found.FindIndex(f => string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase));
                if (same >= 0) found[same] = found[same] with { Quantity = found[same].Quantity + quantity };
                else found.Add(new FoundItem(name[..Math.Min(60, name.Length)], Math.Max(1, quantity)));
                if (found.Count == 60) break;
            }
            return found;
        }
        catch (JsonException) { return null; }
    }

    /// <summary>What a barcode on a photo is: read by zbar, looked up on Open Food Facts.</summary>
    internal async Task<FoundItem> BarcodeAsync(byte[] photo, CancellationToken ct)
    {
        var code = await ReadBarcodeAsync(photo, ct) ?? throw new PhotoProblem("Couldn't find a barcode. Try again closer, with the lines straight and sharp.");
        return await ProductAsync(code, ct);
    }

    /// <summary>The barcode on a photo or camera frame, read by zbar; null when there isn't one.</summary>
    public async Task<string?> ReadBarcodeAsync(byte[] photo, CancellationToken ct)
    {
        var file = Path.Combine(Path.GetTempPath(), $"grevos-barcode-{Guid.NewGuid():N}");
        try
        {
            await File.WriteAllBytesAsync(file, photo, ct);
            var read = await runner.RunAsync("zbarimg", ["--quiet", "--raw", file], ct);
            return read.Output.Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).FirstOrDefault(c => BarcodePattern().IsMatch(c));
        }
        finally { try { File.Delete(file); } catch (IOException) { } }
    }

    /// <summary>What a barcode is: the product when Open Food Facts knows it, otherwise just the code, to name by hand.</summary>
    public async Task<FoundItem> ProductAsync(string code, CancellationToken ct) => await LookUpAsync(code, ct) ?? new FoundItem("", 1, Barcode: code);

    /// <summary>Whether this looks like a product barcode (EAN, UPC).</summary>
    public static bool IsBarcode(string code) => BarcodePattern().IsMatch(code);

    /// <summary>A product by its barcode, from Open Food Facts; null when it isn't known there.</summary>
    internal async Task<FoundItem?> LookUpAsync(string code, CancellationToken ct)
    {
        try
        {
            using var client = http.CreateClient(HttpClientName);
            var got = await client.GetAsync($"{options.FoodBaseUrl}/api/v2/product/{code}.json?fields=product_name,product_name_en,generic_name,quantity,packaging_tags", ct);
            if (!got.IsSuccessStatusCode) return null;
            using var doc = JsonDocument.Parse(await got.Content.ReadAsStringAsync(ct));
            if (!doc.RootElement.TryGetProperty("product", out var product)) return null;
            string? Text(string name) => product.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && v.GetString()!.Trim() is { Length: > 0 } t ? t : null;
            if ((Text("product_name_en") ?? Text("product_name") ?? Text("generic_name")) is not { } name) return null;
            var (tidy, size, unit) = Contents(name, Text("quantity"));
            var tags = product.TryGetProperty("packaging_tags", out var t) && t.ValueKind == JsonValueKind.Array
                ? t.EnumerateArray().Where(v => v.ValueKind == JsonValueKind.String).Select(v => v.GetString()!).ToList() : [];
            // Several tins are a pack of them.
            string? pack = PackWords.FirstOrDefault(p => tags.Any(tag => tag.Split(':', '-').Contains(p.Word)) && (unit is not null || p.Many is "boxes" or "bags")).Many;
            return new FoundItem(tidy[..Math.Min(60, tidy.Length)], 1, size, unit, code, pack);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            logger.LogInformation("Couldn't look up a barcode: {Message}", ex.Message);
            return null;
        }
    }

    private static readonly (string Word, string Many)[] PackWords = [("box", "boxes"), ("can", "tins"), ("tin", "tins"), ("bottle", "bottles"), ("bag", "bags")];

    /// <summary>
    /// A product's name without how much is in it, and that on its own: "6 Deep Filled Mince Pies" and "360g = 6 x 60g" are Deep Filled Mince
    /// Pies, 6 in each. A count comes with no unit; otherwise it's the weight or volume. Numbers that belong to the name (7 Up) stay.
    /// </summary>
    internal static (string Name, double? Size, string? Unit) Contents(string name, string? quantity)
    {
        static int? Count(Match m) => m.Success && int.TryParse(m.Groups["c"].Value, out var c) && c is > 1 and <= 500 ? c : null;
        static (double Size, string Unit)? Measure(string text) => SizePattern().Match(text) is { Success: true } m
            && double.TryParse(m.Groups["n"].Value.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var n) && n > 0
            ? m.Groups["u"].Value.ToLowerInvariant() switch { "kg" => (n * 1000, "g"), "l" => (n * 1000, "ml"), "cl" => (n * 10, "ml"), var u => (n, u) } : null;

        quantity ??= "";
        var count = Count(TimesPattern().Match(quantity)) ?? Count(TimesAfterPattern().Match(quantity)) ?? Count(JustCountPattern().Match(quantity));
        var measure = Measure(quantity);
        var tidy = name;
        if (CountAfterPattern().Match(tidy) is { Success: true, Index: > 0 } after && Count(after) is { } last && (count is null || count == last)) (count, tidy) = (last, tidy[..after.Index]);
        if (SizeAfterPattern().Match(tidy) is { Success: true, Index: > 0 } weight)
        {
            count ??= Count(TimesPattern().Match(weight.Value.TrimStart(' ', ',', '-', '(')));
            measure ??= Measure(weight.Value);
            tidy = tidy[..weight.Index];
        }
        // A number in front is how many when the pack says so too, or when it's clearly several of something.
        if (CountBeforePattern().Match(tidy) is { Success: true } before && Count(before) is { } first
            && (count == first || (count is null && tidy.EndsWith('s') && !NameNumberPattern().IsMatch(tidy)))) (count, tidy) = (first, tidy[before.Length..]);
        tidy = tidy.Trim(' ', ',', '-', '(');
        if (tidy.Length == 0) tidy = name;
        tidy = char.ToUpperInvariant(tidy[0]) + tidy[1..];
        return count is { } many ? (tidy, many, null) : (tidy, measure?.Size, measure?.Unit);
    }

    /// <summary>6 x 60g, 360g = 6 x 60g.</summary>
    [GeneratedRegex(@"(?:^|[=(:]\s*)(?<c>\d{1,3})\s*[x×*]\s*\d", RegexOptions.IgnoreCase)]
    private static partial Regex TimesPattern();

    /// <summary>330 ml x 24.</summary>
    [GeneratedRegex(@"(?:kg|g|ml|cl|l)\s*[x×*]\s*(?<c>\d{1,3})\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex TimesAfterPattern();

    /// <summary>12, 12 large eggs, 6 pack: a count and no weight.</summary>
    [GeneratedRegex(@"^\s*(?<c>\d{1,3})(?:\s*[a-z][a-z ]*)?$(?<!\d\s*(?:kg|g|mg|ml|cl|dl|l|oz|lb|lbs|fl oz|pt|pints?|litres?|grams?))", RegexOptions.IgnoreCase)]
    private static partial Regex JustCountPattern();

    /// <summary>A name's own "6 ", "6 x " or "6 pack " at the start.</summary>
    [GeneratedRegex(@"^(?<c>\d{1,3})\s*(?:(?:x|×|pack(?:\s+of)?|pk)\s+|\s)(?=\p{L})", RegexOptions.IgnoreCase)]
    private static partial Regex CountBeforePattern();

    /// <summary>Numbers that say what it is, not how many: 7 Up, 2 in 1, 3 Cheese.</summary>
    [GeneratedRegex(@"^\d+\s+(?:up|in|cheeses?|beans?|grains?|seeds?|way|day|days|hour|minutes?|mins?|stars?|calories?|spices?|kg|g|ml|cl|l|oz|percent)\b", RegexOptions.IgnoreCase)]
    private static partial Regex NameNumberPattern();

    /// <summary>A name's own "6 pack", "x6" or "pack of 6" at the end.</summary>
    [GeneratedRegex(@"[\s,(-]+(?:x\s?(?<c>\d{1,3})|(?:pack|box) of (?<c>\d{1,3})|(?<c>\d{1,3})\s?-?(?:pack|pk|pcs|pieces))\s*\)?$", RegexOptions.IgnoreCase)]
    private static partial Regex CountAfterPattern();

    /// <summary>A name's own weight at the end: 415g, 4 x 415g.</summary>
    [GeneratedRegex(@"[\s,(-]+(?:\d{1,3}\s*[x×]\s*)?\d+(?:[.,]\d+)?\s*(?:kg|g|ml|cl|l)\s*\)?$", RegexOptions.IgnoreCase)]
    private static partial Regex SizeAfterPattern();

    [GeneratedRegex(@"^\d{8,14}$")]
    private static partial Regex BarcodePattern();

    [GeneratedRegex(@"(?<n>\d+(?:[.,]\d+)?)\s*(?<u>kg|g|ml|cl|l)\b", RegexOptions.IgnoreCase)]
    private static partial Regex SizePattern();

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
    public static string PhonePage(string code, string kind = "events")
    {
        var (title, about, button) = kind switch
        {
            "receipt" => ("🧾 Shopping from a receipt", "Take a photo of the whole receipt, flat and well lit. Grev Home reads what was bought and shows it on the screen to check.", "Take a photo of the receipt"),
            "menu" => ("🍽️ School lunch menu", "Take a photo of the school's menu, flat and well lit. Grev Home reads what's for lunch each day and shows it on the screen to check.", "Take a photo of the menu"),
            "barcode" => ("📦 Scan a barcode", "Take a close photo of the barcode, with the lines straight and sharp. Grev Home looks up what it is.", "Take a photo of the barcode"),
            _ => ("📷 Events from a photo", "Take a photo of a school letter, invite or rota, flat and well lit. Grev Home reads the events and shows them on the screen to check.", "Take or choose a photo"),
        };
        return $$"""
        <!DOCTYPE html>
        <html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Grev Home</title>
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
          <h1>{{title}}</h1>
          <p>{{about}}</p>
          <label>{{button}}<input id="photo" type="file" accept="image/*" capture="environment"></label>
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
}
