using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Entertainment;

/// <param name="Country">Two letters, like GB.</param>
/// <param name="Urls">Where it streams from, best first.</param>
public sealed record TvChannel(string Id, string Name, string? Logo, string? Country, IReadOnlyList<string> Kinds, IReadOnlyList<string> Urls);

/// <summary>
/// Free live TV: the channels that are free over the air or online (github.com/Free-TV/IPTV), and those of the free
/// streaming services, like Pluto TV and Samsung TV Plus, from the community's list (github.com/iptv-org/iptv). Anything
/// that comes from somewhere else, or straight from a numbered address, may be someone's copy of a paid channel: left out.
/// </summary>
public sealed partial class TvService(HomeStore store, IHttpClientFactory http, AgentOptions options, ILogger<TvService> logger)
{
    public const string FreeListUrl = "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8";
    public const string ServicesListUrl = "https://iptv-org.github.io/iptv/index.m3u";
    private static readonly string[] Services =
        ["amagi.tv", "wurl.tv", "wurl.com", "jmp2.uk", "pluto.tv", "frequency.stream", "ottera.tv", "sofast.tv", "tubi.video", "stingray.com", "transmit.live", "roku.com", "rakuten.tv"];
    private static readonly TimeSpan Fresh = TimeSpan.FromHours(20);

    private readonly SemaphoreSlim gate = new(1, 1);
    private Saved? saved;

    private sealed record Saved(DateTimeOffset Time, List<TvChannel> Channels);
    private string ListFile => Path.Combine(options.DataDirectory, "tv.json");

    public IReadOnlyList<string> Favourites => JsonSerializer.Deserialize<List<string>>(store.GetSetting("tv.favourites") ?? "[]") ?? [];
    public void SetFavourites(IEnumerable<string> ids) => store.SetSetting("tv.favourites", JsonSerializer.Serialize(ids.Distinct().ToList()));

    public async Task<(IReadOnlyList<TvChannel> Channels, string? Error)> ChannelsAsync(CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            saved ??= ReadSaved();
            if (saved is not null && DateTimeOffset.UtcNow - saved.Time < Fresh) return (saved.Channels, null);
            var found = Merge(await ListAsync(FreeListUrl, ct), await ListAsync(ServicesListUrl, ct));
            if (found.Count == 0) return (saved?.Channels ?? [], saved is null ? "The list of channels can't be reached right now." : null);
            Keep(saved = new Saved(DateTimeOffset.UtcNow, found));
            _ = Task.Run(() => LeaveOutBrokenAsync(saved), CancellationToken.None);
            return (saved.Channels, null);
        }
        finally { gate.Release(); }
    }

    private async Task<string> ListAsync(string url, CancellationToken ct)
    {
        try { return await http.CreateClient(StreamRelay.HttpClientName).GetStringAsync(url, ct); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            logger.LogWarning("The TV channel list can't be read: {Message}", ex.Message);
            return "";
        }
    }

    public static List<TvChannel> Merge(string free, string services)
    {
        var channels = new Dictionary<string, TvChannel>();
        // The services' list says what kind of channel each is; the free one only its country.
        var kinds = new Dictionary<string, string[]>();
        var listed = Read(services).ToList();
        foreach (var (id, _, _, _, group, _) in listed)
            if (id.Length > 0) kinds.TryAdd(id, [.. group.Split(';').Where(k => k is not ("" or "Undefined" or "General"))]);
        foreach (var (id, name, logo, country, group, url) in Read(free))
            if (!group.Contains("VOD", StringComparison.Ordinal)) Add(id, name, logo, country ?? CountryOf(id), url);
        foreach (var (id, name, logo, _, group, url) in listed)
            if (!group.Contains("XXX", StringComparison.Ordinal) && Services.Any(s => url.Host == s || url.Host.EndsWith("." + s, StringComparison.Ordinal))) Add(id, name, logo, CountryOf(id), url);
        return [.. channels.Values.OrderBy(c => c.Name, StringComparer.OrdinalIgnoreCase)];

        void Add(string id, string name, string? logo, string? country, Uri url)
        {
            if (url.HostNameType != UriHostNameType.Dns || !url.AbsolutePath.Contains(".m3u8", StringComparison.Ordinal)
                || url.PathAndQuery.Contains("radio", StringComparison.OrdinalIgnoreCase) || url.AbsolutePath.Contains("/audio/", StringComparison.Ordinal)) return;
            var key = id.Length > 0 ? id : NotPlain().Replace(name.ToLowerInvariant(), "-");
            if (!channels.TryGetValue(key, out var known)) channels[key] = new TvChannel(key, name, logo, country, kinds.GetValueOrDefault(id, []), [url.AbsoluteUri]);
            else if (known.Urls.Count < 4 && !known.Urls.Contains(url.AbsoluteUri)) channels[key] = known with { Urls = [.. known.Urls, url.AbsoluteUri] };
        }
    }

    private static IEnumerable<(string Id, string Name, string? Logo, string? Country, string Group, Uri Url)> Read(string list)
    {
        string? about = null;
        foreach (var line in list.Split('\n').Select(l => l.Trim()))
        {
            if (line.StartsWith("#EXTINF", StringComparison.Ordinal)) about = line;
            else if (line.Length > 0 && line[0] != '#' && about is not null)
            {
                var name = Notes().Replace(about[(about.LastIndexOf("\",", StringComparison.Ordinal) is var end and >= 0 ? end + 2 : about.IndexOf(',') + 1)..], "").Trim();
                if (name.Length > 0 && Uri.TryCreate(line, UriKind.Absolute, out var url) && url.Scheme is "http" or "https")
                    yield return (Field(about, "tvg-id").Split('@')[0], name, Field(about, "tvg-logo") is { Length: > 0 } logo ? logo : null, Field(about, "tvg-country") is { Length: 2 } country ? country.ToUpperInvariant() : null, Field(about, "group-title"), url);
                about = null;
            }
        }
    }

    private static string Field(string about, string name) =>
        about.IndexOf(name + "=\"", StringComparison.Ordinal) is var start and >= 0 && start + name.Length + 2 is var from && about.IndexOf('"', from) is var to and >= 0 ? about[from..to] : "";

    /// <summary>The end of an id like BBCOne.uk.</summary>
    private static string? CountryOf(string id) =>
        id.LastIndexOf('.') is var dot and >= 0 && id.Length == dot + 3 ? (id[(dot + 1)..].ToUpperInvariant() is var c && c == "UK" ? "GB" : c) : null;

    /// <summary>Asks every channel for its stream once, and leaves out those that don't answer here (gone, or only for another country).</summary>
    private async Task LeaveOutBrokenAsync(Saved list)
    {
        var works = new ConcurrentDictionary<string, bool>();
        var client = http.CreateClient(StreamRelay.HttpClientName);
        var urls = list.Channels.SelectMany(c => c.Urls).Where(u => !u.Contains("//jmp2.uk/", StringComparison.Ordinal)).Distinct().ToList();
        await Parallel.ForEachAsync(urls, new ParallelOptions { MaxDegreeOfParallelism = 10 }, async (url, _) =>
        {
            try
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                using var response = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
                if (!response.IsSuccessStatusCode) return;
                var buffer = new byte[4096];
                var read = await (await response.Content.ReadAsStreamAsync(timeout.Token)).ReadAtLeastAsync(buffer, buffer.Length, false, timeout.Token);
                var text = System.Text.Encoding.UTF8.GetString(buffer, 0, read);
                works[url] = text.Contains("#EXTM3U", StringComparison.Ordinal) && !text.Contains("SAMPLE-AES", StringComparison.Ordinal);
            }
            catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException) { }
        });
        if (works.Values.Count(w => w) < urls.Count / 4) return; // more likely the internet here
        var left = list.Channels.Select(c => c with { Urls = [.. c.Urls.Where(u => !urls.Contains(u) || works.GetValueOrDefault(u))] }).Where(c => c.Urls.Count > 0).ToList();
        await gate.WaitAsync();
        try { if (ReferenceEquals(saved, list)) Keep(saved = new Saved(list.Time, left)); }
        finally { gate.Release(); }
        logger.LogInformation("{Working} of {All} TV channels answer here", left.Count, list.Channels.Count);
    }

    private Saved? ReadSaved()
    {
        try { return File.Exists(ListFile) ? JsonSerializer.Deserialize<Saved>(File.ReadAllText(ListFile)) : null; }
        catch (Exception ex) when (ex is IOException or JsonException) { return null; }
    }

    private void Keep(Saved list)
    {
        try { File.WriteAllText(ListFile, JsonSerializer.Serialize(list)); }
        catch (IOException ex) { logger.LogWarning("The TV channel list can't be saved: {Message}", ex.Message); }
    }

    /// <summary>"(720p)", "[Geo-blocked]" and the Free TV list's circled letters.</summary>
    [GeneratedRegex(@"\s*(\([^)]*\d+[pi]\)|\[[^\]]*\]|[Ⓐ-Ⓩ])")]
    private static partial Regex Notes();

    [GeneratedRegex("[^a-z0-9]+")]
    private static partial Regex NotPlain();
}
