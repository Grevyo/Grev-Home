using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Photos;

/// <summary>
/// The lock screen's photo frame, from the family's Immich server (a popular photo library app on ZimaOS, Unraid
/// and NAS boxes). Grev Home asks Immich for photos with an API key and shows them on the lock screen; nothing is
/// copied or uploaded. A shared album keeps it to the photos the family chose; without one, Immich picks at random.
/// </summary>
public sealed class PhotoService(HomeStore store, IHttpClientFactory http, TimeProvider? time = null)
{
    public const string HttpClientName = "photos";
    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private (DateTimeOffset At, IReadOnlyList<ImmichAsset> Assets)? _cache;
    private (string Day, DateTimeOffset At, IReadOnlyList<PhotoMemory> Memories)? _memories;

    public string? Url => store.GetSetting("photos.url");
    public string? Album => store.GetSetting("photos.album");
    public bool HasKey => !string.IsNullOrEmpty(store.GetSetting("photos.key"));
    public bool Connected => Url is not null && HasKey;

    public string? Save(string? url, string? key, string? album)
    {
        _cache = null;
        _memories = null;
        if (url is null)
        {
            foreach (var k in new[] { "photos.url", "photos.key", "photos.album" }) store.SetSetting(k, null);
            return null;
        }
        if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
            return "Enter Immich's address, e.g. http://zimaos.local:2283.";
        if (string.IsNullOrEmpty(key) && !HasKey) return "Paste an API key from Immich (Account settings → API keys).";
        if (!string.IsNullOrWhiteSpace(album) && !Guid.TryParse(album.Trim(), out _)) return "The album id looks like 8c6a…-…; copy it from the album's address in Immich.";
        store.SetSetting("photos.url", uri.GetLeftPart(UriPartial.Path).TrimEnd('/'));
        if (!string.IsNullOrEmpty(key)) store.SetSetting("photos.key", key.Trim());
        store.SetSetting("photos.album", string.IsNullOrWhiteSpace(album) ? null : album.Trim());
        return null;
    }

    /// <summary>Checks the address and key, and lists the albums to choose from.</summary>
    public async Task<(IReadOnlyList<(string Id, string Name, int Count)> Albums, string? Error)> TestAsync(string url, string? key, CancellationToken ct)
    {
        try
        {
            using var client = Client(string.IsNullOrEmpty(key) ? store.GetSetting("photos.key") : key);
            using var response = await client.GetAsync(url.TrimEnd('/') + "/api/albums", ct);
            if (response.StatusCode is System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden) return ([], "Immich refused the API key.");
            if (!response.IsSuccessStatusCode) return ([], $"Immich answered {(int)response.StatusCode}.");
            var albums = await response.Content.ReadFromJsonAsync<JsonArray>(ct) ?? [];
            return (albums.OfType<JsonObject>().Select(a => (
                a["id"]?.GetValue<string>() ?? "", a["albumName"]?.GetValue<string>() ?? "Album",
                a["assetCount"] is JsonValue v && v.TryGetValue<int>(out var n) ? n : 0)).Where(a => a.Item1.Length > 0).ToList(), null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        {
            return ([], $"Couldn't reach Immich at {url} ({ex.Message}).");
        }
    }

    /// <summary>Photos and videos for standby, from the album or at random. Kept for half an hour.</summary>
    public async Task<(IReadOnlyList<ImmichAsset> Assets, string? Error)> ListMediaAsync(CancellationToken ct)
    {
        if (!Connected) return ([], "Photos aren't set up.");
        if (_cache is { } cache && _time.GetUtcNow() - cache.At < TimeSpan.FromMinutes(30)) return (cache.Assets, null);
        try
        {
            using var client = Client(store.GetSetting("photos.key"));
            IEnumerable<JsonObject> assets;
            if (Album is { } album)
            {
                (assets, var error) = await InAlbumAsync(client, album, ct);
                if (error is not null) return ([], error);
            }
            else
            {
                using var response = await client.PostAsJsonAsync($"{Url}/api/search/random", new { size = 80 }, ct);
                if (!response.IsSuccessStatusCode) return ([], $"Immich answered {(int)response.StatusCode}.");
                assets = (await response.Content.ReadFromJsonAsync<JsonArray>(ct) ?? []).OfType<JsonObject>();
            }
            var list = assets.Select(ToAsset).OfType<ImmichAsset>().OrderBy(_ => Random.Shared.Next()).Take(300).ToList();
            _cache = (_time.GetUtcNow(), list);
            return (list, null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        {
            return ([], $"Couldn't reach Immich ({ex.Message}).");
        }
    }

    /// <summary>The Immich albums, for the Photos app.</summary>
    public async Task<(IReadOnlyList<(string Id, string Name, int Count, string? Cover)> Albums, string? Error)> AlbumsAsync(CancellationToken ct)
    {
        if (!Connected) return ([], "Photos aren't set up.");
        try
        {
            using var client = Client(store.GetSetting("photos.key"));
            using var response = await client.GetAsync($"{Url}/api/albums", ct);
            if (!response.IsSuccessStatusCode) return ([], $"Immich answered {(int)response.StatusCode}.");
            var albums = await response.Content.ReadFromJsonAsync<JsonArray>(ct) ?? [];
            return (albums.OfType<JsonObject>().Select(a => (
                a["id"]?.GetValue<string>() ?? "", a["albumName"]?.GetValue<string>() ?? "Album",
                a["assetCount"] is JsonValue v && v.TryGetValue<int>(out var n) ? n : 0,
                a["albumThumbnailAssetId"] is JsonValue c && c.TryGetValue<string>(out var cover) ? cover : null))
                .Where(a => Guid.TryParse(a.Item1, out _)).ToList(), null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        {
            return ([], $"Couldn't reach Immich ({ex.Message}).");
        }
    }

    /// <summary>Older versions of Immich list an album's photos with it. Newer ones only count them, and have to be searched.</summary>
    private async Task<(IEnumerable<JsonObject> Assets, string? Error)> InAlbumAsync(HttpClient client, string album, CancellationToken ct)
    {
        using var response = await client.GetAsync($"{Url}/api/albums/{album}", ct);
        if (!response.IsSuccessStatusCode) return ([], $"Immich answered {(int)response.StatusCode}.");
        if ((await response.Content.ReadFromJsonAsync<JsonObject>(ct))?["assets"] is JsonArray listed) return (listed.OfType<JsonObject>(), null);
        var found = new List<JsonObject>();
        for (var page = 1; page <= 10; page++)
        {
            using var search = await client.PostAsJsonAsync($"{Url}/api/search/metadata", new { albumIds = new[] { album }, size = 1000, page }, ct);
            if (search.StatusCode == System.Net.HttpStatusCode.Forbidden) return ([], "Immich's API key can't read photos. Make a new one with every permission, and save it in Settings → Photos.");
            if (!search.IsSuccessStatusCode) return ([], $"Immich answered {(int)search.StatusCode}.");
            var answer = (await search.Content.ReadFromJsonAsync<JsonObject>(ct))?["assets"];
            found.AddRange((answer?["items"] as JsonArray ?? []).OfType<JsonObject>());
            if (answer?["nextPage"] is null) break;
        }
        return (found, null);
    }

    /// <summary>What is in one album (or, with no album, recent photos and videos at random).</summary>
    public async Task<(IReadOnlyList<ImmichAsset> Assets, string? Error)> AlbumAsync(string? albumId, CancellationToken ct)
    {
        if (!Connected) return ([], "Photos aren't set up.");
        if (albumId is not null && !Guid.TryParse(albumId, out _)) return ([], "That album isn't there.");
        try
        {
            using var client = Client(store.GetSetting("photos.key"));
            IEnumerable<JsonObject> assets;
            if (albumId is not null)
            {
                (assets, var error) = await InAlbumAsync(client, albumId, ct);
                if (error is not null) return ([], error);
            }
            else
            {
                using var response = await client.PostAsJsonAsync($"{Url}/api/search/random", new { size = 120 }, ct);
                if (!response.IsSuccessStatusCode) return ([], $"Immich answered {(int)response.StatusCode}.");
                assets = (await response.Content.ReadFromJsonAsync<JsonArray>(ct) ?? []).OfType<JsonObject>();
            }
            return (assets.Select(ToAsset).OfType<ImmichAsset>().ToList(), null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        {
            return ([], $"Couldn't reach Immich ({ex.Message}).");
        }
    }

    /// <summary>
    /// "On this day": photos and videos taken on today's date in each of the last 15 years, newest year first. Asks
    /// Immich for each year's day in turn and keeps the answer for an hour.
    /// </summary>
    public async Task<(IReadOnlyList<PhotoMemory> Memories, string? Error)> OnThisDayAsync(CancellationToken ct)
    {
        if (!Connected) return ([], "Photos aren't set up.");
        var local = _time.GetLocalNow();
        var today = DateOnly.FromDateTime(local.DateTime);
        var dayKey = today.ToString("MM-dd", CultureInfo.InvariantCulture);
        if (_memories is { } m && m.Day == today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) && _time.GetUtcNow() - m.At < TimeSpan.FromHours(1)) return (m.Memories, null);
        try
        {
            using var client = Client(store.GetSetting("photos.key"));
            var found = new Dictionary<string, (int Year, ImmichAsset Asset)>();
            for (var back = 1; back <= 15; back++)
            {
                // 29 February in a year without one: no photos that year.
                if (today.Month == 2 && today.Day == 29 && !DateTime.IsLeapYear(today.Year - back)) continue;
                var day = new DateOnly(today.Year - back, today.Month, today.Day);
                var start = new DateTimeOffset(day.ToDateTime(TimeOnly.MinValue), _time.LocalTimeZone.GetUtcOffset(day.ToDateTime(TimeOnly.MinValue)));
                using var response = await client.PostAsJsonAsync($"{Url}/api/search/metadata", new
                {
                    takenAfter = start.AddHours(-14).UtcDateTime.ToString("O"), // a wide window: the day is checked below, in local time
                    takenBefore = start.AddHours(38).UtcDateTime.ToString("O"),
                    size = 100,
                }, ct);
                if (!response.IsSuccessStatusCode) return ([], $"Immich answered {(int)response.StatusCode}.");
                var items = (await response.Content.ReadFromJsonAsync<JsonObject>(ct))?["assets"]?["items"] as JsonArray ?? [];
                foreach (var item in items.OfType<JsonObject>())
                {
                    if (ToAsset(item) is not { } asset || found.ContainsKey(asset.Id)) continue;
                    // Immich's localDateTime is when the photo was taken where it was taken, which is the day people remember.
                    var when = item["localDateTime"] is JsonValue lv && lv.TryGetValue<string>(out var l) ? l : asset.Taken;
                    if (when is not { Length: >= 10 } || when[5..10] != dayKey || !int.TryParse(when[..4], CultureInfo.InvariantCulture, out var year) || year >= today.Year) continue;
                    found[asset.Id] = (year, asset);
                }
            }
            var memories = found.Values.GroupBy(f => f.Year).OrderByDescending(g => g.Key)
                .Select(g => new PhotoMemory(today.Year - g.Key, g.Key, g.Select(x => x.Asset).OrderBy(a => a.Taken, StringComparer.Ordinal).Take(60).ToList()))
                .ToList();
            _memories = (today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), _time.GetUtcNow(), memories);
            return (memories, null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        {
            return ([], $"Couldn't reach Immich ({ex.Message}).");
        }
    }

    /// <summary>One photo.</summary>
    public async Task<ImmichAsset> AssetAsync(string id, CancellationToken ct)
    {
        try
        {
            if (Connected && Guid.TryParse(id, out var guid))
            {
                using var client = Client(store.GetSetting("photos.key"));
                using var response = await client.GetAsync($"{Url}/api/assets/{guid}", ct);
                if (response.IsSuccessStatusCode && await response.Content.ReadFromJsonAsync<JsonObject>(ct) is { } asset && ToAsset(asset) is { } found) return found;
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException) { }
        return new ImmichAsset(id, "image", null, null);
    }

    private static ImmichAsset? ToAsset(JsonObject a)
    {
        var id = a["id"]?.GetValue<string>();
        if (id is null || !Guid.TryParse(id, out _)) return null;
        var type = a["type"]?.GetValue<string>() switch { null or "IMAGE" => "image", "VIDEO" => "video", _ => null };
        if (type is null) return null;
        var name = a["originalFileName"] is JsonValue n && n.TryGetValue<string>(out var file) ? file : null;
        var taken = a["fileCreatedAt"] is JsonValue t && t.TryGetValue<string>(out var at) ? at : null;
        var live = a["livePhotoVideoId"] is JsonValue l && l.TryGetValue<string>(out var video) ? video : null;
        return new ImmichAsset(id, type, name, taken, live);
    }

    /// <summary>
    /// A video from Immich, streamed through (with the screen's Range request, so it can start playing at once and
    /// skip). The caller disposes the response.
    /// </summary>
    public async Task<HttpResponseMessage?> VideoAsync(string id, string? range, CancellationToken ct)
    {
        if (!Connected || !Guid.TryParse(id, out var guid)) return null;
        try
        {
            var client = Client(store.GetSetting("photos.key"));
            client.Timeout = Timeout.InfiniteTimeSpan;
            var request = new HttpRequestMessage(HttpMethod.Get, $"{Url}/api/assets/{guid}/video/playback");
            if (!string.IsNullOrEmpty(range) && range.StartsWith("bytes=", StringComparison.Ordinal)) request.Headers.TryAddWithoutValidation("Range", range);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(20));
            var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            var type = response.Content.Headers.ContentType?.MediaType ?? "";
            if (!response.IsSuccessStatusCode || !type.StartsWith("video/", StringComparison.Ordinal)) { response.Dispose(); return null; }
            return response;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return null;
        }
    }

    /// <summary>The original file (to save a copy on this device), with its file name.</summary>
    public async Task<(Stream Content, string Name, HttpResponseMessage Response)?> OriginalAsync(string id, CancellationToken ct)
    {
        if (!Connected || !Guid.TryParse(id, out var guid)) return null;
        try
        {
            var client = Client(store.GetSetting("photos.key"));
            client.Timeout = TimeSpan.FromMinutes(10);
            string name = guid.ToString("N")[..12];
            using (var info = await client.GetAsync($"{Url}/api/assets/{guid}", ct))
            {
                if (info.IsSuccessStatusCode && (await info.Content.ReadFromJsonAsync<JsonObject>(ct))?["originalFileName"] is JsonValue v && v.TryGetValue<string>(out var n))
                    name = n;
            }
            var response = await client.GetAsync($"{Url}/api/assets/{guid}/original", HttpCompletionOption.ResponseHeadersRead, ct);
            if (!response.IsSuccessStatusCode) { response.Dispose(); return null; }
            return (await response.Content.ReadAsStreamAsync(ct), name, response);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            return null;
        }
    }

    /// <summary>A screen-sized version of one photo.</summary>
    public async Task<(byte[] Bytes, string ContentType)?> ImageAsync(string id, CancellationToken ct)
    {
        if (!Connected || !Guid.TryParse(id, out var guid)) return null;
        try
        {
            using var client = Client(store.GetSetting("photos.key"));
            using var response = await client.GetAsync($"{Url}/api/assets/{guid}/thumbnail?size=preview", ct);
            if (!response.IsSuccessStatusCode) return null;
            var type = response.Content.Headers.ContentType?.MediaType ?? "image/jpeg";
            if (!type.StartsWith("image/", StringComparison.Ordinal)) return null;
            return (await response.Content.ReadAsByteArrayAsync(ct), type);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return null;
        }
    }

    private HttpClient Client(string? key)
    {
        var client = http.CreateClient(HttpClientName);
        if (!string.IsNullOrEmpty(key)) client.DefaultRequestHeaders.Add("x-api-key", key);
        return client;
    }
}

/// <summary>One photo or video in Immich. <paramref name="Type"/> is image or video. <paramref name="Live"/>: the video of a live photo.</summary>
public sealed record ImmichAsset(string Id, string Type, string? Name, string? Taken, string? Live = null);

/// <summary>The photos from one past year on today's date.</summary>
public sealed record PhotoMemory(int YearsAgo, int Year, IReadOnlyList<ImmichAsset> Assets);
