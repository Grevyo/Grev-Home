using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using GrevOS.Agent.Data;
using GrevOS.Agent.Files;

namespace GrevOS.Agent.Servers;

/// <summary>An app on the server. Use is what Grev Home can use it for: "smarthome" (Home Assistant), "ai", "photos" (Immich) or null.</summary>
public sealed record ServerApp(string Name, string? Use, string Url, bool Running);

/// <summary>One of the server's drives.</summary>
public sealed record ServerDrive(string Name, string Path, long Size, long Used);

/// <summary>
/// The family's ZimaOS server, through the same addresses its own page uses. An admin signs in with their ZimaOS
/// username and password; the password isn't kept, only the token ZimaOS gives to stay signed in.
/// </summary>
public sealed partial class ZimaService(HomeStore store, IHttpClientFactory http, FilesService files)
{
    public const string HttpClientName = "zima";
    /// <summary>Its drives are roots in Files, as "server:" and their path on the server.</summary>
    public const string RootPrefix = "server:";
    private const string SignInAgain = "ZimaOS has signed this screen out. Sign in again in Settings → Connections.";
    private static readonly TimeSpan DrivesFor = TimeSpan.FromMinutes(1);

    private readonly SemaphoreSlim _renewing = new(1);
    private string? _access;
    private (DateTimeOffset At, IReadOnlyList<ServerDrive> Drives)? _drives;

    public string? Url => store.GetSetting("zima.url");
    public bool Connected => Url is not null && !string.IsNullOrEmpty(store.GetSetting("zima.refresh"));

    /// <summary>Signs in. Returns what went wrong.</summary>
    public async Task<string?> SignInAsync(string typed, string username, string password, CancellationToken ct)
    {
        typed = typed.Trim();
        if (!Uri.TryCreate(typed.Contains("://", StringComparison.Ordinal) ? typed : "http://" + typed, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
            return "Enter your ZimaOS address, like zimaos.local.";
        var address = uri.GetLeftPart(UriPartial.Authority);
        try
        {
            using var response = await PostAsync(address + "/v1/users/login", new { username, password }, ct);
            if (response.StatusCode == HttpStatusCode.NotFound) return $"ZimaOS isn't at {address}.";
            var token = (await ReadAsync(response, ct))?["data"]?["token"];
            if (token?["access_token"]?.ToString() is not { Length: > 0 } access || token["refresh_token"]?.ToString() is not { Length: > 0 } refresh)
                return (int)response.StatusCode >= 500 ? $"ZimaOS answered {(int)response.StatusCode}. Try again in a minute." : "That username or password is not right.";
            store.SetSetting("zima.url", address);
            store.SetSetting("zima.refresh", refresh);
            (_access, _drives) = (access, null);
            return null;
        }
        catch (Exception ex) when (Unreachable(ex))
        {
            return $"Couldn't reach ZimaOS at {address}. Check the address, and that it's on.";
        }
    }

    public void Forget()
    {
        store.SetSetting("zima.url", null);
        store.SetSetting("zima.refresh", null);
        (_access, _drives) = (null, null);
    }

    // ---- apps and drives --------------------------------------------------------------------------------

    public async Task<(IReadOnlyList<ServerApp> Apps, string? Error)> AppsAsync(CancellationToken ct)
    {
        var (body, error) = await AskAsync("/v2/app_management/web/appgrid", ct);
        if (error is not null || Url is null) return ([], error);
        var server = new Uri(Url);
        var apps = new List<ServerApp>();
        foreach (var app in (body?["data"] as JsonArray ?? []).OfType<JsonObject>())
        {
            var id = Word(app["name"]);
            var name = app["title"] is JsonObject titles ? Word(titles["custom"]) ?? Word(titles["en_us"]) ?? Word(titles["en_US"]) ?? titles.Select(t => Word(t.Value)).FirstOrDefault(t => t is not null) : Word(app["title"]);
            if ((name ?? id) is not { } shown) continue;
            var what = $"{id} {app["store_app_id"]} {app["image"]} {shown}";
            var use = HomeAssistant().IsMatch(what) ? "smarthome" : Immich().IsMatch(what) ? "photos" : Ai().IsMatch(what) ? "ai" : null;
            var port = int.TryParse(app["port"]?.ToString(), out var p) && p is > 0 and <= 65535 ? p : use switch { "smarthome" => 8123, "photos" => 2283, _ => 0 };
            var host = Word(app["hostname"]) is { } own && Uri.CheckHostName(own) != UriHostNameType.Unknown ? own : server.Host;
            var scheme = Word(app["scheme"]) == "https" ? "https" : "http";
            apps.Add(new ServerApp(shown, use, port == 0 ? "" : $"{scheme}://{host}:{port}", Word(app["status"]) is null or "running"));
        }
        return (apps.OrderBy(a => a.Name, StringComparer.OrdinalIgnoreCase).ToList(), null);
    }

    /// <summary>Its drives, as they were up to a minute ago: Files looks every few seconds. None while it can't be reached.</summary>
    public async Task<IReadOnlyList<ServerDrive>> DrivesAsync(CancellationToken ct)
    {
        if (!Connected) return [];
        if (_drives is { } known && DateTimeOffset.UtcNow - known.At < DrivesFor) return known.Drives;
        using var soon = CancellationTokenSource.CreateLinkedTokenSource(ct);
        soon.CancelAfter(TimeSpan.FromSeconds(6));
        var (body, _) = await AskAsync("/v2/local_storage/storages", soon.Token);
        ct.ThrowIfCancellationRequested();
        var drives = List(body, "data").Where(d => Word(d["path"]) is not null)
            .Select(d => new ServerDrive(Word(d["name"]) ?? "Drive", Word(d["path"])!, Number(d["extensions"]?["size"]), Number(d["extensions"]?["used"]))).ToList();
        _drives = (DateTimeOffset.UtcNow, drives);
        return drives;
    }

    // ---- files ------------------------------------------------------------------------------------------

    public async Task<IEnumerable<FileRoot>> RootsAsync(CancellationToken ct) =>
        (await DrivesAsync(ct)).Select(d => new FileRoot(RootPrefix + d.Path, d.Name, false, d.Size > 0 ? Math.Max(0, d.Size - d.Used) : null));

    public async Task<(IReadOnlyList<FileEntry>? Entries, string? Error)> ListAsync(string root, string? path, CancellationToken ct)
    {
        if (FullPath(root, path) is not { } folder) return (null, "That folder isn't there.");
        var (body, error) = await AskAsync($"/v2_1/files/file?path={Uri.EscapeDataString(folder)}&index=1&size=10000&sort=name&direction=asc", ct);
        if (error is not null) return (null, error);
        if (!HasList(body, "content")) return (null, "ZimaOS's answer didn't make sense."); // not the same as an empty folder
        var inside = (path ?? "").Trim('/');
        return (List(body, "content").Select(f => (Name: Word(f["name"]), Item: f)).Where(f => f.Name is { } n && !n.StartsWith('.') && !n.Contains('/'))
            .Select(f => new FileEntry(f.Name!, inside.Length > 0 ? $"{inside}/{f.Name}" : f.Name!,
                f.Item["is_dir"]?.ToString() == "true" ? "folder" : FilesService.KindOf(f.Name!), Number(f.Item["size"]), When(f.Item["modified"])))
            .OrderBy(f => f.Kind != "folder").ThenBy(f => f.Name, StringComparer.OrdinalIgnoreCase).ToList(), null);
    }

    /// <summary>A file, or a small picture of it. Null when it can't be had. The caller disposes it.</summary>
    public async Task<HttpResponseMessage?> OpenAsync(string root, string? path, bool small, string? range, CancellationToken ct)
    {
        if (FullPath(root, path) is not { } file) return null;
        try
        {
            var response = await SendAsync(token => small
                ? $"/v2_1/files/thumbnail?path={Uri.EscapeDataString(Uri.EscapeDataString(file))}&token={Uri.EscapeDataString(token)}&type=thumbnail"
                : $"/v3/file?token={Uri.EscapeDataString(token)}&files={Uri.EscapeDataString(JsonSerializer.Serialize(new[] { file }, Plain))}&action=download", range, ct);
            if (response is { IsSuccessStatusCode: true }) return response;
            response?.Dispose();
            return null;
        }
        catch (Exception ex) when (Unreachable(ex)) { return null; }
    }

    /// <summary>Copies a file, or a folder and everything in it, into one of the family's folders on this device.</summary>
    public async Task<(int Copied, string? Error)> CopyInAsync(string root, string path, string toFolder, CancellationToken ct)
    {
        if (files.Resolve(FilesService.Family, toFolder) is not { } to || !Directory.Exists(to)) return (0, "That folder isn't there.");
        path = path.Trim('/');
        var (around, problem) = await ListAsync(root, path.Contains('/') ? path[..path.LastIndexOf('/')] : "", ct);
        if (problem is not null) return (0, problem);
        if (around!.FirstOrDefault(e => e.Path == path) is not { } chosen) return (0, "That isn't there any more.");

        var waiting = new Queue<(FileEntry Entry, string To)>([(chosen, toFolder)]);
        var all = new List<(FileEntry Entry, string To)>();
        var folders = new List<string>();
        while (waiting.TryDequeue(out var next))
        {
            if (next.Entry.Kind != "folder") { all.Add(next); continue; }
            if (FilesService.CheckName(next.Entry.Name) is not { } name) continue;
            var (inside, error) = await ListAsync(root, next.Entry.Path, ct);
            if (error is not null) return (0, error);
            if (files.Resolve(FilesService.Family, $"{next.To}/{name}".TrimStart('/')) is { } folder) folders.Add(folder);
            foreach (var entry in inside!) waiting.Enqueue((entry, $"{next.To}/{name}".TrimStart('/')));
        }
        if (FilesService.Free(to) is { } free && all.Sum(f => f.Entry.Size) > free - 512L * 1024 * 1024) return (0, "There isn't enough space on this device for that.");
        var copied = 0;
        try { foreach (var folder in folders) Directory.CreateDirectory(folder); } // empty ones too
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return (0, $"Copying stopped: {ex.Message}"); }
        foreach (var (entry, folder) in all)
        {
            using var response = await OpenAsync(root, entry.Path, false, null, ct);
            if (response is null) return (copied, $"Copying stopped: ZimaOS didn't send {entry.Name}.");
            try
            {
                await using var content = await response.Content.ReadAsStreamAsync(ct);
                if (await files.SaveAsync(folder, entry.Name, content, ct) is not null) copied++;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or HttpRequestException) { return (copied, $"Copying stopped: {ex.Message}"); }
        }
        return (copied, null);
    }

    /// <summary>Where a path in Files is on the server; null when it would leave the drive.</summary>
    private static string? FullPath(string root, string? path)
    {
        var parts = (path ?? "").Split('/', StringSplitOptions.RemoveEmptyEntries);
        return !root.StartsWith(RootPrefix + "/", StringComparison.Ordinal) || parts.Concat(root.Split('/')).Any(p => p is "." or "..") ? null
            : string.Join('/', parts.Prepend(root[RootPrefix.Length..].TrimEnd('/')));
    }

    // ---- asking ZimaOS ----------------------------------------------------------------------------------

    private async Task<(JsonNode? Body, string? Error)> AskAsync(string path, CancellationToken ct)
    {
        if (!Connected) return (null, "Connect your ZimaOS server in Settings → Connections.");
        try
        {
            using var response = await SendAsync(_ => path, null, ct);
            if (response is null) return (null, SignInAgain);
            return response.IsSuccessStatusCode ? (await ReadAsync(response, ct), null) : (null, $"ZimaOS answered {(int)response.StatusCode}.");
        }
        catch (Exception ex) when (Unreachable(ex)) { return (null, $"Couldn't reach ZimaOS at {Url}. Check that it's on."); }
    }

    /// <summary>Asks with the token, renewing it once if it has run out. Null when ZimaOS wants the family to sign in again.</summary>
    private async Task<HttpResponseMessage?> SendAsync(Func<string, string> path, string? range, CancellationToken ct)
    {
        string? refused = null;
        while (true)
        {
            if (await TokenAsync(refused, ct) is not { } token) return null;
            var request = new HttpRequestMessage(HttpMethod.Get, Url + path(token));
            request.Headers.TryAddWithoutValidation("Authorization", token); // as ZimaOS takes it, without "Bearer"
            if (range?.StartsWith("bytes=", StringComparison.Ordinal) == true) request.Headers.TryAddWithoutValidation("Range", range);
            var response = await http.CreateClient(HttpClientName).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
            if (response.StatusCode != HttpStatusCode.Unauthorized) return response;
            response.Dispose();
            if (refused is not null) return null;
            refused = token;
        }
    }

    private async Task<string?> TokenAsync(string? refused, CancellationToken ct)
    {
        if (_access is { } now && now != refused) return now;
        await _renewing.WaitAsync(ct);
        try
        {
            if (_access is { } renewed && renewed != refused) return renewed;
            if (Url is not { } url || store.GetSetting("zima.refresh") is not { Length: > 0 } refresh) return null;
            // Never given up on half way: the old token stops working once ZimaOS has sent a new one.
            using var response = await PostAsync(url + "/v1/users/refresh", new { refresh_token = refresh }, CancellationToken.None);
            if ((int)response.StatusCode >= 500) response.EnsureSuccessStatusCode(); // starting up, or broken: it hasn't signed anyone out
            var data = (await ReadAsync(response, CancellationToken.None))?["data"];
            if (Word(data?["access_token"]) is not { } access) return null;
            if (store.GetSetting("zima.refresh") != refresh) return _access; // signed in again, or disconnected, in the meantime
            if (Word(data?["refresh_token"]) is { } next) store.SetSetting("zima.refresh", next);
            return _access = access;
        }
        finally { _renewing.Release(); }
    }

    /// <summary>Sent in one piece, as a browser does.</summary>
    private Task<HttpResponseMessage> PostAsync(string url, object body, CancellationToken ct) =>
        http.CreateClient(HttpClientName).PostAsync(url, new StringContent(JsonSerializer.Serialize(body), System.Text.Encoding.UTF8, "application/json"), ct);

    private static readonly JsonSerializerOptions Plain = new() { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private static bool Unreachable(Exception ex) => ex is HttpRequestException or OperationCanceledException or IOException;

    private static async Task<JsonNode?> ReadAsync(HttpResponseMessage response, CancellationToken ct)
    {
        try { return JsonNode.Parse(await response.Content.ReadAsStringAsync(ct)); }
        catch (JsonException) { return null; }
    }

    /// <summary>A list, whether or not it's wrapped in something.</summary>
    private static IEnumerable<JsonObject> List(JsonNode? body, string field) =>
        (body as JsonArray ?? (body as JsonObject)?[field] as JsonArray ?? ((body as JsonObject)?["data"] as JsonObject)?[field] as JsonArray ?? []).OfType<JsonObject>();

    /// <summary>Whether an answer has the list at all. An empty one can be null.</summary>
    private static bool HasList(JsonNode? body, string field)
    {
        static bool In(JsonNode? node, string field) => node is JsonObject o && o.TryGetPropertyValue(field, out var list) && list is null or JsonArray;
        return body is JsonArray || In(body, field) || In((body as JsonObject)?["data"], field);
    }

    private static string? Word(JsonNode? node) => node is JsonValue v && v.ToString() is { Length: > 0 } text ? text : null;

    private static long Number(JsonNode? node) => double.TryParse(node?.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var n) ? (long)n : 0;

    private static DateTimeOffset When(JsonNode? node)
    {
        var text = node?.ToString();
        if (long.TryParse(text, out var n) && n is > 0 and < 100_000_000_000_000) return n > 100_000_000_000 ? DateTimeOffset.FromUnixTimeMilliseconds(n) : DateTimeOffset.FromUnixTimeSeconds(n);
        return DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) ? at : DateTimeOffset.UnixEpoch;
    }

    [GeneratedRegex("home-?_?assistant", RegexOptions.IgnoreCase)] private static partial Regex HomeAssistant();
    [GeneratedRegex("immich", RegexOptions.IgnoreCase)] private static partial Regex Immich();
    [GeneratedRegex(@"ollama|open-?_?webui|mind\b|\bai\b|llm|gpt|lm-?studio", RegexOptions.IgnoreCase)] private static partial Regex Ai();
}
