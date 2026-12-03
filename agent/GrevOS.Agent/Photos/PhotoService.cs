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
    private (DateTimeOffset At, IReadOnlyList<string> Ids)? _cache;

    public string? Url => store.GetSetting("photos.url");
    public string? Album => store.GetSetting("photos.album");
    public bool HasKey => !string.IsNullOrEmpty(store.GetSetting("photos.key"));
    public bool Connected => Url is not null && HasKey;

    public string? Save(string? url, string? key, string? album)
    {
        _cache = null;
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

    /// <summary>Photo ids to show, from the album or at random. Kept for half an hour.</summary>
    public async Task<(IReadOnlyList<string> Ids, string? Error)> ListAsync(CancellationToken ct)
    {
        if (!Connected) return ([], "Photos aren't set up.");
        if (_cache is { } cache && _time.GetUtcNow() - cache.At < TimeSpan.FromMinutes(30)) return (cache.Ids, null);
        try
        {
            using var client = Client(store.GetSetting("photos.key"));
            IEnumerable<JsonObject> assets;
            if (Album is { } album)
            {
                using var response = await client.GetAsync($"{Url}/api/albums/{album}", ct);
                if (!response.IsSuccessStatusCode) return ([], $"Immich answered {(int)response.StatusCode}.");
                var data = await response.Content.ReadFromJsonAsync<JsonObject>(ct);
                assets = (data?["assets"] as JsonArray ?? []).OfType<JsonObject>();
            }
            else
            {
                using var response = await client.PostAsJsonAsync($"{Url}/api/search/random", new { size = 60, type = "IMAGE" }, ct);
                if (!response.IsSuccessStatusCode) return ([], $"Immich answered {(int)response.StatusCode}.");
                assets = (await response.Content.ReadFromJsonAsync<JsonArray>(ct) ?? []).OfType<JsonObject>();
            }
            var ids = assets.Where(a => a["type"]?.GetValue<string>() is null or "IMAGE")
                .Select(a => a["id"]?.GetValue<string>()).OfType<string>().Where(id => Guid.TryParse(id, out _))
                .OrderBy(_ => Random.Shared.Next()).Take(200).ToList();
            _cache = (_time.GetUtcNow(), ids);
            return (ids, null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        {
            return ([], $"Couldn't reach Immich ({ex.Message}).");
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
