using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using GrevOS.Agent;
using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using GrevOS.Agent.Files;
using GrevOS.Agent.Photos;
using GrevOS.Agent.Servers;

/// <summary>Chosen photos, for the photo tile and the lock screen: an album, or one photo in it.</summary>
/// <param name="From">"local" (Photos and Videos on this device), "immich" or "server" (a folder on the ZimaOS server).</param>
/// <param name="Root">The server's drive.</param>
/// <param name="Album">A folder, or an Immich album. Null for everything there.</param>
/// <param name="Photo">Just this one.</param>
public sealed record PictureChoice(string? From, string? Root, string? Album, string? Photo);

public static partial class AgentHost
{
    private static PictureChoice? ReadPictures(HomeStore store, string id) =>
        TileLookPattern().IsMatch(id) && store.GetSetting($"pictures.{id}") is { } json ? JsonSerializer.Deserialize<PictureChoice>(json, JsonOptions.Default) : null;

    private static string Stem(string path) => path[..^Path.GetExtension(path).Length];

    /// <summary>What's chosen from a folder. A live photo is a picture and a video with the same name, and they're shown as one.</summary>
    internal static IEnumerable<(FileEntry File, string? Live)> WithLive(IEnumerable<FileEntry> files, Func<FileEntry, bool> chosen)
    {
        var all = files.Where(f => f.Kind is "image" or "video").ToList();
        var photos = all.Where(f => f.Kind == "image").Select(f => Stem(f.Path)).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var live = all.Where(f => f.Kind == "video" && photos.Contains(Stem(f.Path))).DistinctBy(f => Stem(f.Path), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(f => Stem(f.Path), f => f.Path, StringComparer.OrdinalIgnoreCase);
        return all.Where(f => chosen(f) && (f.Kind == "image" || !photos.Contains(Stem(f.Path)))).Select(f => (f, f.Kind == "image" ? live.GetValueOrDefault(Stem(f.Path)) : null));
    }

    /// <summary>What was chosen, by its id. "all": everything on this device, and from Immich when it's connected.</summary>
    internal static PictureChoice? ReadChoice(HomeStore store, string id) => id == "all" ? new PictureChoice(null, null, null, null) : ReadPictures(store, id);

    /// <summary>Whether a file in Photos or Videos on this device is part of a choice.</summary>
    internal static bool IsChosen(PictureChoice choice, FileEntry f) =>
        choice.Photo is { } one ? f.Path == one || Stem(f.Path) == Stem(one) : choice.Album is not { } album || f.Path.StartsWith(album + "/", StringComparison.Ordinal);

    /// <summary>The choices showing somewhere: on anyone's photo frame, or the lock screen.</summary>
    internal static IReadOnlySet<string> PicturesInUse(HomeStore store)
    {
        var used = new HashSet<string>();
        void Add(IReadOnlyDictionary<string, string>? look, string part = "")
        {
            var chosen = new[] { "photos", "photos2", "photos3", "photos4" }.Select(k => look?.GetValueOrDefault(part + k)).OfType<string>().Where(id => id.Length > 0).ToList();
            used.UnionWith(chosen.Count > 0 ? chosen : ["all"]);
        }
        var owners = store.GetMembers().Select(m => m.GrevId).Prepend("family").ToList();
        foreach (var page in new[] { "home", "plans", "kitchen", "family", "house", "apps" })
            foreach (var owner in owners)
                if (ReadLayout(store, page, owner) is { Shown: { } shown } layout && shown.Contains("frame")) Add(layout.Looks?.GetValueOrDefault("frame"));
        // The lock screen, and what it changes to when it's left ("2").
        var locked = store.GetSetting("lock.look") is { } json ? JsonSerializer.Deserialize<Dictionary<string, string>>(json) ?? [] : OldLockScreen(store);
        foreach (var part in locked.ContainsKey("2after") ? new[] { "", "2" } : [""])
            if (locked.GetValueOrDefault(part + "behind") is null or "" or "photos") Add(locked, part);
        return used;
    }

    private static string KeepPictures(HomeStore store, PictureChoice choice)
    {
        var json = JsonSerializer.Serialize(choice, JsonOptions.Default);
        var id = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(json)))[..16];
        store.SetSetting($"pictures.{id}", json);
        return id;
    }

    /// <summary>How the lock screen was set up before 0.3.20, until its look is changed.</summary>
    private static Dictionary<string, string> OldLockScreen(HomeStore store)
    {
        bool Off(string what) => store.GetSetting($"standby.{what}") == "off";
        var look = new Dictionary<string, string>();
        if (Off("local") && Off("immich")) look["behind"] = "plain";
        else if (Off("immich")) look["photos"] = KeepPictures(store, new PictureChoice("local", null, null, null));
        else if (Off("local")) look["photos"] = KeepPictures(store, new PictureChoice("immich", null, store.GetSetting("photos.album"), null));
        if (Off("videos")) look["videos"] = "off";
        if (Off("shuffle")) look["order"] = "set";
        if (store.GetSetting("standby.seconds") is { } seconds and not "30") look["every"] = seconds;
        return look;
    }

    private static void MapPicturesApi(RouteGroupBuilder api)
    {
        // The same choice always has the same id, so it can be kept with a tile's look.
        api.MapPost("/media/pictures", (PictureChoice request, HttpRequest http, HomeStore store, RecordsService records) =>
        {
            if (request.From is not ("local" or "immich" or "server") || new[] { request.Root, request.Album, request.Photo }.Any(x => x?.Length > 1000)) return Problem("Choose an album or a photo.");
            // Everyone can see what's chosen, so an admin chooses what to show from the server.
            if (request.From == "server" && !records.IsUnlocked(http.Headers[UnlockHeader].ToString())) return Problem("An admin needs to unlock the server's photos with their PIN.", StatusCodes.Status403Forbidden);
            return Results.Ok(new { id = KeepPictures(store, request) });
        });

        // "all": everything on this device, and from Immich when it's connected.
        api.MapGet("/media/pictures/{id}", async (string id, HomeStore store, FilesService files, KeptMedia kept, CancellationToken ct) =>
        {
            var choice = ReadChoice(store, id);
            if (choice is null) return Results.NotFound();
            var items = new List<object>();
            string? error = null;
            if (choice.From is null or "local")
                items.AddRange(WithLive(files.StandbyMedia(), f => (choice.Photo ?? f.Path) == f.Path && IsChosen(choice, f))
                    .Select(f => new { kind = f.File.Kind, source = "local", id = f.File.Path, name = f.File.Name, live = f.Live, waiting = false }));
            if (choice.From != "local")
            {
                // What's kept is as it was last seen, whether or not the server's there now. A video is held back until its copy is ready.
                var known = kept.Known(id);
                var followed = known is not null;
                if (known is null) (known, error) = await kept.AskAsync(id, choice, ct);
                bool Wait(string? key, string? version) => followed && kept.Waiting(key, version);
                items.AddRange((known ?? []).Select(m => new { kind = m.Kind, source = m.Source, id = m.Id, name = m.Name ?? "", live = Wait(m.LiveKey, m.LiveVersion) ? null : m.Live, waiting = m.Kind == "video" && Wait(m.Key, m.Version) }));
            }
            return Results.Ok(new { items, error });
        });

        api.MapGet("/media/pictures/{id}/file", async (string id, string? path, bool? compatible, string? size, HttpContext http, HomeStore store, ZimaService zima, KeptMedia kept, AgentOptions options, CancellationToken ct) =>
        {
            var choice = ReadPictures(store, id);
            var folder = path?.LastIndexOf('/') is > 0 and var end ? path[..end] : "";
            var chosen = choice is { From: "server", Root: not null } && path is not null && folder == (choice.Album ?? "") && Stem(choice.Photo ?? path) == Stem(path) && FilesService.KindOf(path) is "image" or "video";
            if (chosen && kept.Find(KeptMedia.ServerKey(FilesService.KindOf(path!), choice!.Root!, path!)) is { } copy)
            {
                await Results.File(copy, FilesService.KindOf(path!) == "video" ? "video/mp4" : "image/jpeg", enableRangeProcessing: true).ExecuteAsync(http);
                return;
            }
            async Task<Stream?> Open(CancellationToken token) =>
                await zima.OpenAsync(choice!.Root!, path, false, null, token) is { } found ? await found.Content.ReadAsStreamAsync(token) : null;
            // Which version of the file it is, from its first byte's answer: a photo replaced under the same name is made again.
            async Task<string> Key()
            {
                using var first = await zima.OpenAsync(choice!.Root!, path, false, "bytes=0-0", ct);
                var about = first?.Content.Headers;
                return $"server:{choice!.Root}:{path}:{about?.ContentRange?.Length ?? about?.ContentLength}:{about?.LastModified?.UtcTicks}:{first?.Headers.ETag?.Tag}";
            }
            if (chosen && compatible == true && FilesService.KindOf(path!) == "video")
            {
                await CompatibleVideo.Send(options, await Key(), Open, http, ct);
                return;
            }
            if (chosen && size == "screen" && FilesService.KindOf(path!) == "image")
            {
                await CompatibleVideo.SendScreenSized(options, await Key(), Open, http, ct);
                return;
            }
            await PassOn(chosen ? await zima.OpenAsync(choice!.Root!, path, false, http.Request.Headers.Range.ToString(), ct) : null, FilesService.ContentType(path ?? ""), http, ct);
        });

        // How the lock screen looks.
        api.MapGet("/lock-screen", (HomeStore store) => Results.Ok(store.GetSetting("lock.look") is { } json ? JsonSerializer.Deserialize<Dictionary<string, string>>(json) : OldLockScreen(store)));
        api.MapPut("/lock-screen", (Dictionary<string, string> look, HomeStore store) =>
        {
            if (look.Count > 80 || look.Any(c => !TileLookPattern().IsMatch(c.Key) || c.Value is null || !TileLookPattern().IsMatch(c.Value))) return Problem("That lock screen doesn't look right.");
            store.SetSetting("lock.look", JsonSerializer.Serialize(look));
            return Results.Ok(look);
        });
    }
}
