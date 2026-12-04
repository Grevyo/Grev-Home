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
        api.MapGet("/media/pictures/{id}", async (string id, HomeStore store, FilesService files, PhotoService photos, ZimaService zima, CancellationToken ct) =>
        {
            var choice = id == "all" ? new PictureChoice(null, null, null, null) : ReadPictures(store, id);
            if (choice is null) return Results.NotFound();
            var items = new List<object>();
            string? error = null;
            if (choice.From is null or "local")
                items.AddRange(files.StandbyMedia().Where(f => choice.Photo is { } one ? f.Path == one : choice.Album is not { } album || f.Path.StartsWith(album + "/", StringComparison.Ordinal))
                    .Select(f => new { kind = f.Kind, source = "local", id = f.Path, name = f.Name }));
            if (choice is { From: "immich", Photo: { } photo }) items.Add(new { kind = "image", source = "immich", id = photo, name = "" });
            else if (choice.From == "immich" || choice.From is null && photos.Connected)
            {
                (var assets, error) = choice.From is null ? await photos.ListMediaAsync(ct) : await photos.AlbumAsync(choice.Album, ct);
                items.AddRange(assets.Select(a => new { kind = a.Type, source = "immich", id = a.Id, name = a.Name }));
            }
            if (choice is { From: "server", Root: { } root })
            {
                (var entries, error) = await zima.ListAsync(root, choice.Album, ct);
                items.AddRange((entries ?? []).Where(e => e.Kind is "image" or "video" && (choice.Photo ?? e.Path) == e.Path)
                    .Select(e => new { kind = e.Kind, source = "server", id = $"{id}/{e.Path}", name = e.Name }));
            }
            return Results.Ok(new { items, error });
        });

        api.MapGet("/media/pictures/{id}/file", async (string id, string? path, HttpContext http, HomeStore store, ZimaService zima, CancellationToken ct) =>
        {
            var choice = ReadPictures(store, id);
            var folder = path?.LastIndexOf('/') is > 0 and var end ? path[..end] : "";
            var chosen = choice is { From: "server", Root: not null } && path is not null && folder == (choice.Album ?? "") && (choice.Photo ?? path) == path && FilesService.KindOf(path) is "image" or "video";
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
