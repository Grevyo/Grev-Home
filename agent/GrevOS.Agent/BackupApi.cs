using GrevOS.Agent.Data;

public static partial class AgentHost
{
    private static void MapBackupApi(RouteGroupBuilder api)
    {
        api.MapGet("/backups", (BackupService backups) => Results.Ok(backups.List()));

        api.MapPost("/backups", (BackupService backups) =>
        {
            try { return Results.Ok(backups.Make(byHand: true)); }
            catch (InvalidOperationException ex) { return Problem(ex.Message, StatusCodes.Status409Conflict); }
        });

        // Everything goes back to how it was, so an admin says so. The agent stops, and systemd starts it again with it in place.
        api.MapPost("/backups/{id}/restore", (string id, AdminApproval request, HttpContext http, HomeStore store, BackupService backups, IHostApplicationLifetime lifetime) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            try { if (!backups.Stage(id)) return Results.NotFound(); }
            catch (InvalidOperationException ex) { return Problem(ex.Message, StatusCodes.Status409Conflict); }
            http.Response.OnCompleted(() => { lifetime.StopApplication(); return Task.CompletedTask; });
            return Results.Ok(new { restarting = true });
        });
    }
}
