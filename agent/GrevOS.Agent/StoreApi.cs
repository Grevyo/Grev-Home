using GrevOS.Agent.Data;
using GrevOS.Agent.Store;

public static partial class AgentHost
{
    private static void MapStoreApi(RouteGroupBuilder api)
    {
        // ---- GrevStore: the catalogue, and adding or removing apps (an admin approves) ------------------

        api.MapGet("/store", (StoreService store, AppSessionService session) =>
            Results.Ok(new { apps = store.List(), home = store.ReadOrder(), defaultBrowser = store.DefaultBrowser(), session = session.Status() }));

        // Which browser the home screen's Internet tile opens (Firefox until another is chosen).
        api.MapPost("/store/{id}/default-browser", (string id, AdminApproval request, HomeStore home, StoreService store) =>
        {
            if (store.Find(id) is null) return Results.NotFound();
            if (!IsAdminApproved(home, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var error = store.SetDefaultBrowser(id);
            return error is null ? Results.Ok(new { defaultBrowser = store.DefaultBrowser() }) : Problem(error, StatusCodes.Status409Conflict);
        });

        api.MapPost("/store/{id}/install", async (string id, AdminApproval request, HomeStore home, StoreService store, CancellationToken ct) =>
        {
            if (store.Find(id) is null) return Results.NotFound();
            if (!IsAdminApproved(home, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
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
            var (request, error) = session.Open(id, memberId, body?.Side);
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

public sealed record OpenAppRequest(string? MemberId, IReadOnlyList<SideButton>? Side = null);
