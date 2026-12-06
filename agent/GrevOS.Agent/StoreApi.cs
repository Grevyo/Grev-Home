using GrevOS.Agent.Data;
using GrevOS.Agent.Store;

public static partial class AgentHost
{
    private static void MapStoreApi(RouteGroupBuilder api)
    {
        // ---- GrevStore: the catalogue, and adding or removing apps (an admin approves) ------------------

        api.MapGet("/store", (StoreService store, AppSessionService session) =>
            Results.Ok(new { apps = store.List(), home = store.ReadOrder(), defaultBrowser = store.DefaultBrowser(), session = session.Status() }));

        api.MapGet("/store/find", async (string? q, string? category, int? page, StoreService store, FlathubService flathub, CancellationToken ct) =>
        {
            if (q is { Length: > 80 }) return Problem("Search for a shorter name.");
            var (apps, error) = await flathub.SearchAsync(q, category, Math.Clamp(page ?? 1, 1, 50), ct);
            return Results.Ok(new { apps = apps.Select(store.Describe), error });
        });

        api.MapGet("/store/find/{id}", async (string id, StoreService store, FlathubService flathub, CancellationToken ct) =>
            await flathub.FindAsync(id, ct) is { } app ? Results.Ok(store.Describe(app)) : Results.NotFound());

        // Which browser the home screen's Internet tile opens (Firefox until another is chosen).
        api.MapPost("/store/{id}/default-browser", (string id, AdminApproval request, HomeStore home, StoreService store) =>
        {
            if (store.Find(id) is null) return Results.NotFound();
            if (!IsAdminApproved(home, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var error = store.SetDefaultBrowser(id);
            return error is null ? Results.Ok(new { defaultBrowser = store.DefaultBrowser() }) : Problem(error, StatusCodes.Status409Conflict);
        });

        api.MapPost("/store/{id}/install", async (string id, AdminApproval request, HomeStore home, StoreService store, FlathubService flathub, CancellationToken ct) =>
        {
            var known = store.Find(id) is not null;
            if (!known && !FlathubService.IdPattern().IsMatch(id)) return Results.NotFound();
            if (!IsAdminApproved(home, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            if (!known)
            {
                if (await flathub.FindAsync(id, ct) is not { } found) return Problem("Flathub doesn't have that app, or can't be reached right now.", StatusCodes.Status404NotFound);
                store.Remember(found);
            }
            var error = await store.InstallAsync(id, ct);
            return error is null ? Results.Json(store.Get(id), statusCode: StatusCodes.Status202Accepted) : Problem(error, StatusCodes.Status409Conflict);
        });

        api.MapPost("/store/{id}/remove", async (string id, AdminApproval request, HomeStore home, StoreService store, AppSessionService session, CancellationToken ct) =>
        {
            if (store.Find(id) is not { } app) return Results.NotFound();
            if (!IsAdminApproved(home, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            if (session.Status()?.Open?.Any(a => a.App == id) == true) session.Close(id);
            var error = await store.RemoveAsync(id, ct);
            if (error is not null) return Problem(error, StatusCodes.Status409Conflict);
            if (app.Kind == "web") session.Forget(id); // its sign-ins and history go too
            return Results.Json(store.Get(id), statusCode: StatusCodes.Status202Accepted);
        });

        // ---- opening apps: anyone can open an app that has been added -------------------------------

        api.MapGet("/apps/session", (AppSessionService session) =>
            session.Status() is { } status ? Results.Ok(status) : Results.NoContent());

        // Opened for whoever unlocked: web apps keep each member's sign-ins apart (the family's are shared).
        api.MapPost("/apps/{id}/open", (string id, OpenAppRequest? body, AppSessionService session, GrevOS.Agent.Data.HomeStore home) =>
        {
            var memberId = body?.MemberId;
            if (memberId is not null && home.GetMember(memberId) is null) return Problem("That family member was not found.");
            if (body?.Side is { } side && (side.Count > 60 || side.Any(b => b.Id is null || !TileIdPattern().IsMatch(b.Id) || b.Icon is not { Length: <= 20 } || b.Name is not { Length: <= 60 })))
                return Problem("That side bar doesn't look right.");
            var (request, error) = session.Open(id, memberId, body?.Side, string.IsNullOrWhiteSpace(body?.Link) ? null : body.Link);
            return error is null ? Results.Json(new { request }, statusCode: StatusCodes.Status202Accepted) : Problem(error, StatusCodes.Status409Conflict);
        });

        api.MapPut("/apps/notifications", (IReadOnlyList<AppNotification> notifications, AppSessionService session) =>
        {
            if (notifications.Count > 30 || notifications.Any(n => n is null || n.Icon is not { Length: <= 20 } || n.Title is not { Length: <= 500 } || n.Detail is { Length: > 500 } || n.When is { Length: > 40 }))
                return Problem("Those notifications don't look right.");
            session.Notify(notifications);
            return Results.Ok(new { saved = true });
        });

        // A terminal on the screen, for an admin (their PIN): runs as the kiosk user; "su - grev" for admin rights.
        api.MapPost("/apps/terminal", (AdminApproval request, AppSessionService session, HomeStore home) =>
        {
            if (!IsAdminApproved(home, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var (id, error) = session.OpenTerminal();
            return error is null ? Results.Json(new { request = id }, statusCode: StatusCodes.Status202Accepted) : Problem(error, StatusCodes.Status409Conflict);
        });

        // The app on the screen, or any open one.
        api.MapPost("/apps/close", (AppSessionService session) =>
            Results.Json(new { request = session.Close() }, statusCode: StatusCodes.Status202Accepted));
        api.MapPost("/apps/{id}/close", (string id, AppSessionService session) =>
            Results.Json(new { request = session.Close(id) }, statusCode: StatusCodes.Status202Accepted));
    }
}

/// <summary>Link: a page on a web app's own site to open it at (a song in YouTube Music).</summary>
public sealed record OpenAppRequest(string? MemberId, IReadOnlyList<SideButton>? Side = null, string? Link = null);
