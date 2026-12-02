using GrevOS.Agent.Data;
using GrevOS.Agent.Online;

public static partial class AgentHost
{
    private static void MapGrevDadApi(RouteGroupBuilder api)
    {
        // The linked grev.dad account, or the code to type at grev.dad/link while linking. While a code is
        // shown the app asks every few seconds, so this also checks whether it has been approved.
        api.MapGet("/grevdad", async (GrevDadLinkService link, CancellationToken ct) =>
        {
            if (link.IsPending) await link.PollPendingAsync(ct);
            return Results.Ok(link.GetInfo());
        });

        api.MapPost("/grevdad/link", async (AdminApproval request, HomeStore store, GrevDadLinkService link, CancellationToken ct) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
                return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var error = await link.StartAsync(ct);
            return error is null ? Results.Ok(link.GetInfo()) : Problem(error, StatusCodes.Status503ServiceUnavailable);
        });

        api.MapPost("/grevdad/cancel", (GrevDadLinkService link) => { link.CancelPending(); return Results.Ok(link.GetInfo()); });

        api.MapPost("/grevdad/sync", async (GrevDadLinkService link, CancellationToken ct) =>
        {
            var added = await link.SyncAsync(ct);
            return Results.Ok(new { added, info = link.GetInfo() });
        });

        api.MapPost("/grevdad/remove", async (AdminApproval request, HomeStore store, GrevDadLinkService link, CancellationToken ct) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
                return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            await link.RemoveAsync(ct);
            return Results.Ok(link.GetInfo());
        });
    }
}
