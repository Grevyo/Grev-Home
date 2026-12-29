using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using GrevOS.Agent.Files;
using GrevOS.Agent.Photos;
using GrevOS.Agent.Servers;

public static partial class AgentHost
{
    /// <summary>Video and photo elements can't send headers, so these GET paths also take the tokens in the query (t=, u=).</summary>
    internal static readonly string[] QueryTokenPaths = ["/api/media/local", "/api/media/pictures", "/api/files/raw", "/api/photos", "/api/stream", "/api/notes/media", "/api/news/picture"];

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

        // Everything in Photos and Videos, for the Photos app.
        api.MapGet("/media/library", (FilesService files) =>
            Results.Ok(files.StandbyMedia().Select(f => new { kind = f.Kind, source = "local", id = f.Path, name = f.Name, taken = f.Modified })));

        api.MapGet("/media/local", async (string? path, bool? compatible, string? size, HttpContext http, FilesService files, KeptMedia kept, GrevOS.Agent.AgentOptions options, CancellationToken ct) =>
        {
            if (path is null || !FilesService.IsStandbyPath(path)) return Results.NotFound();
            var full = files.Resolve(FilesService.Family, path);
            if (full is null || !File.Exists(full)) return Results.NotFound();
            var info = new FileInfo(full);
            if (FilesService.KindOf(path) == "video" && kept.Find(KeptMedia.LocalKey(path), $"{info.Length}:{info.LastWriteTimeUtc.Ticks}") is { } copy) return Results.File(copy, "video/mp4", enableRangeProcessing: true);
            var key = $"local:{full}:{info.Length}:{info.LastWriteTimeUtc.Ticks}";
            Task<Stream?> Open(CancellationToken _) => Task.FromResult<Stream?>(File.OpenRead(full));
            if (compatible == true && FilesService.KindOf(path) == "video")
            {
                await CompatibleVideo.Send(options, key, Open, http, ct);
                return Results.Empty;
            }
            if (size == "screen" && FilesService.KindOf(path) == "image")
            {
                await CompatibleVideo.SendScreenSized(options, key, Open, http, ct);
                return Results.Empty;
            }
            return Results.File(full, FilesService.ContentType(full), enableRangeProcessing: true);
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
            return Results.Ok(new { assets = assets.Take(1000), error });
        });

        api.MapGet("/photos/{id}/video", async (string id, bool? compatible, HttpContext http, PhotoService photos, KeptMedia kept, GrevOS.Agent.AgentOptions options, CancellationToken ct) =>
        {
            if (kept.Find(KeptMedia.ImmichKey("video", id)) is { } copy)
            {
                await Results.File(copy, "video/mp4", enableRangeProcessing: true).ExecuteAsync(http);
                return;
            }
            if (compatible == true)
            {
                await CompatibleVideo.Send(options, $"immich:{id}", async token =>
                    await photos.VideoAsync(id, null, token) is { } found ? await found.Content.ReadAsStreamAsync(token) : null, http, ct);
                return;
            }
            var response = await photos.VideoAsync(id, http.Request.Headers.Range.ToString(), ct);
            await PassOn(response, response?.Content.Headers.ContentType?.ToString() ?? "video/mp4", http, ct);
        });
    }

    private static IResult Done(string? error) => error is null ? Results.Ok(new { ok = true }) : Problem(error);
}

public sealed record FileChange(string? Root, string? Path, string? Name, string? To);
public sealed record ImmichCopy(List<string>? Ids, string? To);
