using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using GrevOS.Agent.Files;
using GrevOS.Agent.Photos;
using GrevOS.Agent.Servers;

public static partial class AgentHost
{
    /// <summary>Video and photo elements can't send headers, so these GET paths also take the tokens in the query (t=, u=).</summary>
    internal static readonly string[] QueryTokenPaths = ["/api/media/local", "/api/files/raw", "/api/photos"];

    private static void MapFilesApi(RouteGroupBuilder api)
    {
        // ---- family files: admins only (unlocked with an admin's PIN, as for bills) ------------------------
        static bool Unlocked(HttpRequest http, RecordsService records) =>
            records.IsUnlocked(http.Headers[UnlockHeader].ToString() is { Length: > 0 } h ? h : http.Query["u"].ToString());
        static bool OnServer(string? root) => root?.StartsWith(ZimaService.RootPrefix, StringComparison.Ordinal) == true;
        static IResult Locked() => Problem("An admin needs to unlock Files with their PIN.", StatusCodes.Status403Forbidden);

        api.MapGet("/files/roots", async (HttpRequest http, RecordsService records, FilesService files, ZimaService zima, CancellationToken ct) =>
            Unlocked(http, records) ? Results.Ok(files.Roots().Concat(await zima.RootsAsync(ct))) : Locked());

        api.MapGet("/files/list", async (string? root, string? path, HttpRequest http, RecordsService records, FilesService files, ZimaService zima, CancellationToken ct) =>
        {
            if (!Unlocked(http, records)) return Locked();
            var (entries, error) = OnServer(root) ? await zima.ListAsync(root!, path, ct) : files.List(root ?? FilesService.Family, path);
            return entries is null ? Problem(error!, StatusCodes.Status404NotFound) : Results.Ok(new { root = root ?? FilesService.Family, path = path ?? "", entries });
        });

        api.MapGet("/files/raw", async (string? root, string? path, bool? small, HttpContext context, RecordsService records, FilesService files, ZimaService zima, CancellationToken ct) =>
        {
            if (!Unlocked(context.Request, records)) return Locked();
            if (OnServer(root))
            {
                await PassOn(await zima.OpenAsync(root!, path, small == true, context.Request.Headers.Range.ToString(), ct), FilesService.ContentType(path ?? ""), context, ct);
                return Results.Empty;
            }
            return files.Resolve(root ?? FilesService.Family, path) is { } full && File.Exists(full)
                ? Results.File(full, FilesService.ContentType(full), enableRangeProcessing: true)
                : Results.NotFound();
        });

        api.MapPost("/files/folder", (FileChange request, HttpRequest http, RecordsService records, FilesService files) =>
            !Unlocked(http, records) ? Locked() : Done(files.MakeFolder(request.Path ?? "", request.Name ?? "")));
        api.MapPost("/files/rename", (FileChange request, HttpRequest http, RecordsService records, FilesService files) =>
            !Unlocked(http, records) ? Locked() : Done(files.Rename(request.Path ?? "", request.Name ?? "")));
        api.MapPost("/files/delete", (FileChange request, HttpRequest http, RecordsService records, FilesService files) =>
            !Unlocked(http, records) ? Locked() : Done(files.Delete(request.Path ?? "")));
        api.MapPost("/files/move", (FileChange request, HttpRequest http, RecordsService records, FilesService files) =>
            !Unlocked(http, records) ? Locked() : Done(files.Move(request.Path ?? "", request.To ?? "")));
        api.MapPost("/files/copy", async (FileChange request, HttpRequest http, RecordsService records, FilesService files, ZimaService zima, CancellationToken ct) =>
        {
            if (!Unlocked(http, records)) return Locked();
            var (copied, error) = OnServer(request.Root) ? await zima.CopyInAsync(request.Root!, request.Path ?? "", request.To ?? "", ct) : files.CopyIn(request.Root ?? FilesService.Family, request.Path ?? "", request.To ?? "");
            return error is null ? Results.Ok(new { copied }) : Problem(error);
        });

        // Saves photos and videos from Immich into a family folder (Photos, usually), so they show without the server.
        api.MapPost("/files/from-immich", async (ImmichCopy request, HttpRequest http, RecordsService records, FilesService files, PhotoService photos, CancellationToken ct) =>
        {
            if (!Unlocked(http, records)) return Locked();
            if (request.Ids is not { Count: > 0 and <= 200 } ids) return Problem("Choose up to 200 photos or videos.");
            var to = string.IsNullOrWhiteSpace(request.To) ? "Photos" : request.To;
            var saved = 0;
            foreach (var id in ids)
            {
                if (await photos.OriginalAsync(id, ct) is not { } original) continue;
                using (original.Response)
                {
                    var name = FilesService.CheckName(Path.GetFileName(original.Name)) ?? id[..8] + ".jpg";
                    var folder = FilesService.KindOf(name) == "video" && to == "Photos" ? "Videos" : to;
                    if (await files.SaveAsync(folder, name, original.Content, ct) is not null) saved++;
                }
            }
            return Results.Ok(new { saved });
        });

        // ---- standby: the lock screen's photos and videos ------------------------------------------------

        api.MapGet("/media/settings", (FilesService files) => Results.Ok(files.Settings()));
        api.MapPut("/media/settings", (StandbySaveRequest request, HomeStore store, FilesService files) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            files.SaveSettings(new StandbySettings(request.Local, request.Immich, request.Videos, request.Seconds, request.Shuffle));
            return Results.Ok(files.Settings());
        });

        // What to show: photos and videos in Photos and Videos on this device, and from Immich when it is connected.
        api.MapGet("/media/standby", async (FilesService files, PhotoService photos, CancellationToken ct) =>
        {
            var settings = files.Settings();
            var items = new List<object>();
            if (settings.Local)
            {
                foreach (var f in files.StandbyMedia())
                {
                    if (f.Kind == "video" && !settings.Videos) continue;
                    items.Add(new { kind = f.Kind, source = "local", id = f.Path, name = f.Name });
                }
            }
            string? error = null;
            if (settings.Immich && photos.Connected)
            {
                var (assets, e) = await photos.ListMediaAsync(ct);
                error = e;
                foreach (var a in assets)
                {
                    if (a.Type == "video" && !settings.Videos) continue;
                    items.Add(new { kind = a.Type, source = "immich", id = a.Id, name = a.Name });
                }
            }
            return Results.Ok(new { settings, items, error });
        });

        // Everything in Photos and Videos, for the Photos app (whatever standby is set to show).
        api.MapGet("/media/library", (FilesService files) =>
            Results.Ok(files.StandbyMedia().Select(f => new { kind = f.Kind, source = "local", id = f.Path, name = f.Name, taken = f.Modified })));

        api.MapGet("/media/local", (string? path, FilesService files) =>
        {
            if (path is null || !FilesService.IsStandbyPath(path)) return Results.NotFound();
            return files.Resolve(FilesService.Family, path) is { } full && File.Exists(full)
                ? Results.File(full, FilesService.ContentType(full), enableRangeProcessing: true)
                : Results.NotFound();
        });

        // ---- the Photos app: Immich albums ------------------------------------------------------------

        api.MapGet("/photos/albums", async (PhotoService photos, CancellationToken ct) =>
        {
            var (albums, error) = await photos.AlbumsAsync(ct);
            return Results.Ok(new { connected = photos.Connected, error, albums = albums.Select(a => new { id = a.Id, name = a.Name, count = a.Count, cover = a.Cover }) });
        });

        api.MapGet("/photos/album", async (string? id, PhotoService photos, CancellationToken ct) =>
        {
            var (assets, error) = await photos.AlbumAsync(string.IsNullOrWhiteSpace(id) ? null : id, ct);
            return Results.Ok(new { assets, error });
        });

        api.MapGet("/photos/{id}/video", async (string id, HttpContext http, PhotoService photos, CancellationToken ct) =>
        {
            var response = await photos.VideoAsync(id, http.Request.Headers.Range.ToString(), ct);
            await PassOn(response, response?.Content.Headers.ContentType?.ToString() ?? "video/mp4", http, ct);
        });
    }

    private static IResult Done(string? error) => error is null ? Results.Ok(new { ok = true }) : Problem(error);
}

public sealed record FileChange(string? Root, string? Path, string? Name, string? To);
public sealed record ImmichCopy(List<string>? Ids, string? To);
public sealed record StandbySaveRequest(bool Local, bool Immich, bool Videos, int Seconds, bool Shuffle, string? AdminGrevId, string? AdminPin);
