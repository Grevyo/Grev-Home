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
            if (session.Status() is { State: "running" } open && open.App == id) session.Close();
            var error = await store.RemoveAsync(id, ct);
            if (error is not null) return Problem(error, StatusCodes.Status409Conflict);
            if (app.Kind == "web") session.Forget(id); // its sign-ins and history go too
            return Results.Json(store.Get(id), statusCode: StatusCodes.Status202Accepted);
        });

        // ---- opening apps: anyone can open an app that has been added -------------------------------

        api.MapGet("/apps/session", (AppSessionService session) =>
            session.Status() is { } status ? Results.Ok(status) : Results.NoContent());

        api.MapPost("/apps/{id}/open", (string id, AppSessionService session) =>
        {
            var (request, error) = session.Open(id);
            return error is null ? Results.Json(new { request }, statusCode: StatusCodes.Status202Accepted) : Problem(error, StatusCodes.Status409Conflict);
        });

        api.MapPost("/apps/close", (AppSessionService session) =>
            Results.Json(new { request = session.Close() }, statusCode: StatusCodes.Status202Accepted));
    }
}
