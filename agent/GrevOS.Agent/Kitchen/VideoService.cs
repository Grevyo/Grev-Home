using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Kitchen;

/// <summary>A saved YouTube video or playlist for the YouTube Kitchen.</summary>
public sealed record KitchenVideo(string Id, string Kind, string YoutubeId, string Title, string? Channel, string Thumbnail, DateTimeOffset Added);

/// <summary>A video found by searching YouTube.</summary>
public sealed record FoundVideo(string YoutubeId, string Title, string? Channel);

/// <summary>
/// The family's saved cooking videos. Videos play in YouTube's official embed in the app; the agent only
/// keeps the list and looks up titles through YouTube's public oEmbed endpoint (no account or API key).
/// </summary>
public sealed partial class VideoService
{
    public const string HttpClientName = "videos";
    public const int MaxVideos = 200;
    private readonly string _connectionString;
    private readonly IHttpClientFactory _httpClients;

    public VideoService(AgentOptions options, IHttpClientFactory httpClients)
    {
        _httpClients = httpClients;
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = false }.ToString();
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE IF NOT EXISTS kitchen_videos (
                id TEXT PRIMARY KEY, kind TEXT NOT NULL, youtube_id TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
                channel TEXT NULL, thumbnail TEXT NOT NULL, added TEXT NOT NULL);
            """;
        command.ExecuteNonQuery();
    }

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        return connection;
    }

    /// <summary>Finds the video or playlist in a YouTube link (watch, youtu.be, shorts, embed, live, playlist) or a bare video id.</summary>
    public static (string Kind, string YoutubeId)? ParseLink(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        text = text.Trim();
        if (VideoIdPattern().IsMatch(text)) return ("video", text);
        if (!text.Contains("://", StringComparison.Ordinal)) text = "https://" + text;
        if (!Uri.TryCreate(text, UriKind.Absolute, out var uri)) return null;
        var host = uri.Host.ToLowerInvariant();
        if (host.StartsWith("www.", StringComparison.Ordinal)) host = host[4..];
        if (host.StartsWith("m.", StringComparison.Ordinal)) host = host[2..];
        if (host.StartsWith("music.", StringComparison.Ordinal)) host = host[6..];
        var query = System.Web.HttpUtility.ParseQueryString(uri.Query);
        var segments = uri.AbsolutePath.Trim('/').Split('/', StringSplitOptions.RemoveEmptyEntries);

        string? video = null;
        if (host == "youtu.be" && segments.Length >= 1) video = segments[0];
        else if (host is "youtube.com" or "youtube-nocookie.com")
        {
            if (segments is ["watch", ..]) video = query["v"];
            else if (segments is [("shorts" or "embed" or "live" or "v"), var id, ..]) video = id;
            else if (segments is ["playlist", ..] && query["list"] is { } listOnly && PlaylistIdPattern().IsMatch(listOnly)) return ("playlist", listOnly);
        }
        else return null;

        if (video is not null && VideoIdPattern().IsMatch(video)) return ("video", video);
        if (query["list"] is { } list && PlaylistIdPattern().IsMatch(list)) return ("playlist", list);
        return null;
    }

    public IReadOnlyList<KitchenVideo> GetVideos()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, kind, youtube_id, title, channel, thumbnail, added FROM kitchen_videos ORDER BY added DESC";
        using var reader = command.ExecuteReader();
        var videos = new List<KitchenVideo>();
        while (reader.Read())
        {
            videos.Add(new KitchenVideo(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3),
                reader.IsDBNull(4) ? null : reader.GetString(4), reader.GetString(5), DateTimeOffset.Parse(reader.GetString(6), System.Globalization.CultureInfo.InvariantCulture)));
        }
        return videos;
    }

    /// <summary>Saves a video (or returns the one already saved). Works offline too, with a plain title.</summary>
    public async Task<(KitchenVideo? Video, string? Error)> AddAsync(string? link, CancellationToken cancellationToken)
    {
        if (ParseLink(link) is not var (kind, youtubeId)) return (null, "That doesn't look like a YouTube link. Copy the address of the video and try again.");
        if (GetVideos().FirstOrDefault(v => v.YoutubeId == youtubeId) is { } existing) return (existing, null);
        if (GetVideos().Count >= MaxVideos) return (null, $"The YouTube Kitchen holds up to {MaxVideos} videos. Remove some first.");

        var (title, channel, thumbnail) = await LookUpAsync(kind, youtubeId, cancellationToken);
        var video = new KitchenVideo(Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant(), kind, youtubeId,
            title, channel, thumbnail, DateTimeOffset.UtcNow);
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "INSERT INTO kitchen_videos (id, kind, youtube_id, title, channel, thumbnail, added) VALUES ($id, $kind, $yt, $title, $channel, $thumb, $added)";
        command.Parameters.AddWithValue("$id", video.Id);
        command.Parameters.AddWithValue("$kind", kind);
        command.Parameters.AddWithValue("$yt", youtubeId);
        command.Parameters.AddWithValue("$title", title);
        command.Parameters.AddWithValue("$channel", (object?)channel ?? DBNull.Value);
        command.Parameters.AddWithValue("$thumb", thumbnail);
        command.Parameters.AddWithValue("$added", video.Added.ToString("O"));
        command.ExecuteNonQuery();
        return (video, null);
    }

    public bool Remove(string id)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM kitchen_videos WHERE id = $id";
        command.Parameters.AddWithValue("$id", id);
        return command.ExecuteNonQuery() > 0;
    }

    private async Task<(string Title, string? Channel, string Thumbnail)> LookUpAsync(string kind, string youtubeId, CancellationToken cancellationToken)
    {
        var page = kind == "playlist" ? $"https://www.youtube.com/playlist?list={youtubeId}" : $"https://www.youtube.com/watch?v={youtubeId}";
        var fallbackThumb = kind == "video" ? $"https://i.ytimg.com/vi/{youtubeId}/hqdefault.jpg" : "";
        var fallbackTitle = kind == "playlist" ? "YouTube playlist" : "YouTube video";
        try
        {
            var client = _httpClients.CreateClient(HttpClientName);
            using var response = await client.GetAsync($"https://www.youtube.com/oembed?format=json&url={Uri.EscapeDataString(page)}", cancellationToken);
            if (!response.IsSuccessStatusCode) return (fallbackTitle, null, fallbackThumb);
            var data = await response.Content.ReadFromJsonAsync<JsonElement>(cancellationToken);
            var title = data.TryGetProperty("title", out var t) && t.GetString() is { Length: > 0 } tt ? tt : fallbackTitle;
            var channel = data.TryGetProperty("author_name", out var a) ? a.GetString() : null;
            var thumb = data.TryGetProperty("thumbnail_url", out var th) && th.GetString() is { } u
                        && u.StartsWith("https://i.ytimg.com/", StringComparison.Ordinal) ? u : fallbackThumb;
            return (title.Length > 200 ? title[..200] : title, channel, thumb);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            return (fallbackTitle, null, fallbackThumb);
        }
    }

    /// <summary>
    /// Searches YouTube for videos, as its own results page lists them (no account or API key), for the assistant's
    /// "play ... on YouTube". Empty when YouTube can't be reached or the page has changed.
    /// </summary>
    public async Task<IReadOnlyList<FoundVideo>> SearchAsync(string words, CancellationToken ct)
    {
        try
        {
            var client = _httpClients.CreateClient(HttpClientName);
            // sp=EgIQAQ== is YouTube's "videos only" filter; SOCS says the cookie choice was made, so no consent page.
            using var request = new HttpRequestMessage(HttpMethod.Get, $"https://www.youtube.com/results?search_query={Uri.EscapeDataString(words)}&sp=EgIQAQ%253D%253D");
            request.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36");
            request.Headers.TryAddWithoutValidation("Accept-Language", "en-GB,en;q=0.8");
            request.Headers.TryAddWithoutValidation("Cookie", "SOCS=CAI; CONSENT=YES+");
            using var response = await client.SendAsync(request, ct);
            return response.IsSuccessStatusCode ? ParseResults(await response.Content.ReadAsStringAsync(ct)) : [];
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested) { return []; }
    }

    public const string MusicSearchUrl = "https://music.youtube.com/youtubei/v1/search?prettyPrint=false";

    /// <summary>
    /// Searches YouTube Music for songs (its songs filter, as music.youtube.com asks it; no account or key), so "play
    /// Starry Eyed" finds the song itself rather than a cover or a fan video. Empty when it can't be reached.
    /// </summary>
    public async Task<IReadOnlyList<FoundVideo>> SearchMusicAsync(string words, CancellationToken ct)
    {
        try
        {
            var client = _httpClients.CreateClient(HttpClientName);
            using var request = new HttpRequestMessage(HttpMethod.Post, MusicSearchUrl);
            request.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36");
            request.Headers.TryAddWithoutValidation("Origin", "https://music.youtube.com");
            request.Headers.TryAddWithoutValidation("Referer", "https://music.youtube.com/");
            request.Headers.TryAddWithoutValidation("Cookie", "SOCS=CAI");
            var body = new JsonObject
            {
                ["context"] = new JsonObject { ["client"] = new JsonObject { ["clientName"] = "WEB_REMIX", ["clientVersion"] = "1.20241127.01.00", ["hl"] = "en", ["gl"] = "GB" } },
                ["query"] = words,
                ["params"] = "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D", // songs only
            };
            request.Content = new StringContent(body.ToJsonString(), System.Text.Encoding.UTF8, "application/json");
            using var response = await client.SendAsync(request, ct);
            return response.IsSuccessStatusCode ? ParseMusic(await response.Content.ReadAsStringAsync(ct)) : [];
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested) { return []; }
    }

    /// <summary>The songs in a YouTube Music search answer, in order: the song's name, and its artist as the channel.</summary>
    public static IReadOnlyList<FoundVideo> ParseMusic(string json)
    {
        var found = new List<FoundVideo>();
        try
        {
            using var document = JsonDocument.Parse(json);
            Walk(document.RootElement);
        }
        catch (JsonException) { }
        return found;

        void Walk(JsonElement e)
        {
            if (found.Count >= 5) return;
            if (e.ValueKind == JsonValueKind.Object)
            {
                if (e.TryGetProperty("musicResponsiveListItemRenderer", out var item)) { Add(item); return; }
                foreach (var p in e.EnumerateObject()) Walk(p.Value);
            }
            else if (e.ValueKind == JsonValueKind.Array) foreach (var x in e.EnumerateArray()) Walk(x);
        }

        void Add(JsonElement item)
        {
            if (!item.TryGetProperty("playlistItemData", out var data) || !data.TryGetProperty("videoId", out var v) || v.GetString() is not { } id
                || !VideoIdPattern().IsMatch(id) || found.Any(f => f.YoutubeId == id)) return;
            var columns = item.TryGetProperty("flexColumns", out var c) ? c.EnumerateArray().Select(Text).ToList() : [];
            if (columns.Count == 0 || columns[0].Length == 0) return;
            var artist = columns.Count > 1 ? columns[1].Split(" • ")[0].Trim() : null;
            found.Add(new FoundVideo(id, columns[0], string.IsNullOrEmpty(artist) ? null : artist));
        }

        static string Text(JsonElement column) =>
            column.TryGetProperty("musicResponsiveListItemFlexColumnRenderer", out var r) && r.TryGetProperty("text", out var t) && t.TryGetProperty("runs", out var runs)
                ? string.Concat(runs.EnumerateArray().Select(x => x.TryGetProperty("text", out var s) ? s.GetString() : ""))
                : "";
    }

    /// <summary>The videos on a YouTube results page, in order.</summary>
    public static IReadOnlyList<FoundVideo> ParseResults(string page)
    {
        var found = new List<FoundVideo>();
        var matches = ResultPattern().Matches(page);
        for (var i = 0; i < matches.Count; i++)
        {
            var m = matches[i];
            var id = m.Groups["id"].Value;
            if (found.Any(f => f.YoutubeId == id)) continue;
            // Up to the next video, so one without a channel doesn't take the next one's.
            var end = i + 1 < matches.Count ? matches[i + 1].Index : page.Length;
            var after = page.Substring(m.Index, Math.Min(6000, end - m.Index));
            if (ResultTitlePattern().Match(after) is not { Success: true } title) continue;
            var channel = ResultChannelPattern().Match(after) is { Success: true } c ? Text(c.Groups["text"].Value) : null;
            found.Add(new FoundVideo(id, Text(title.Groups["text"].Value), channel));
            if (found.Count == 5) break;
        }
        return found;

        static string Text(string json)
        {
            try { return JsonSerializer.Deserialize<string>($"\"{json}\"") ?? json; }
            catch (JsonException) { return json; }
        }
    }

    [GeneratedRegex(@"""videoRenderer"":\{""videoId"":""(?<id>[A-Za-z0-9_-]{11})""")]
    private static partial Regex ResultPattern();

    [GeneratedRegex(@"""title"":\{""runs"":\[\{""text"":""(?<text>(?:[^""\\]|\\.){1,300})""")]
    private static partial Regex ResultTitlePattern();

    [GeneratedRegex(@"""ownerText"":\{""runs"":\[\{""text"":""(?<text>(?:[^""\\]|\\.){1,200})""")]
    private static partial Regex ResultChannelPattern();

    [GeneratedRegex("^[A-Za-z0-9_-]{11}$")]
    private static partial Regex VideoIdPattern();

    [GeneratedRegex("^[A-Za-z0-9_-]{10,64}$")]
    private static partial Regex PlaylistIdPattern();
}
