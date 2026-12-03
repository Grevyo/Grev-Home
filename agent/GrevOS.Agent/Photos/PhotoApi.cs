using GrevOS.Agent.Data;
using GrevOS.Agent.Photos;

public static partial class AgentHost
{
    private static void MapPhotoApi(RouteGroupBuilder api)
    {
        api.MapGet("/photos/settings", (PhotoService photos) =>
            Results.Ok(new { connected = photos.Connected, url = photos.Url, album = photos.Album, hasKey = photos.HasKey }));

        api.MapPut("/photos/settings", (PhotoSaveRequest request, HomeStore store, PhotoService photos) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var error = photos.Save(request.Url ?? "", request.Key, request.Album);
            return error is null ? Results.Ok(new { connected = photos.Connected, url = photos.Url, album = photos.Album, hasKey = photos.HasKey }) : Problem(error);
        });

        api.MapPost("/photos/remove", (AdminApproval request, HomeStore store, PhotoService photos) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            photos.Save(null, null, null);
            return Results.Ok(new { connected = false });
        });

        api.MapPost("/photos/test", async (PhotoSaveRequest request, PhotoService photos, CancellationToken ct) =>
        {
            var url = string.IsNullOrWhiteSpace(request.Url) ? photos.Url : request.Url.Trim();
            if (url is null || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
                return Problem("Enter Immich's address, e.g. http://zimaos.local:2283.");
            var (albums, error) = await photos.TestAsync(url, request.Key, ct);
            return Results.Ok(new { ok = error is null, error, albums = albums.Select(a => new { id = a.Id, name = a.Name, count = a.Count }) });
        });

        api.MapGet("/photos", async (PhotoService photos, CancellationToken ct) =>
        {
            var (ids, error) = await photos.ListAsync(ct);
            return Results.Ok(new { ids, error });
        });

        api.MapGet("/photos/on-this-day", async (PhotoService photos, CancellationToken ct) =>
        {
            var (memories, error) = await photos.OnThisDayAsync(ct);
            return Results.Ok(new { memories, error });
        });

        api.MapGet("/photos/{id}", async (string id, PhotoService photos, CancellationToken ct) =>
            await photos.ImageAsync(id, ct) is { } image ? Results.File(image.Bytes, image.ContentType) : Results.NotFound());
    }
}

public sealed record PhotoSaveRequest(string? Url, string? Key, string? Album, string? AdminGrevId, string? AdminPin);
