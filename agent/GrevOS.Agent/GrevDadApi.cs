using GrevOS.Agent.Data;
using GrevOS.Agent.Online;

public static partial class AgentHost
{
    /// <summary>The grev.dad account the whole screen is linked to, and the one each person has linked for themselves.</summary>
    private static void MapGrevDadApi(RouteGroupBuilder api)
    {
        MapGrevDadLink(api.MapGroup("/grevdad"));
        MapGrevDadLink(api.MapGroup("/members/{grevId}/grevdad").AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            return http.RequestServices.GetRequiredService<MemberSessions>().Who(http.Request) == Person(http)
                ? await next(context)
                : Problem("Lock the screen and unlock as yourself first.", StatusCodes.Status403Forbidden);
        }));
    }

    private static string? Person(HttpContext http) => http.Request.RouteValues["grevId"] as string;

    private static void MapGrevDadLink(RouteGroupBuilder group)
    {
        // The linked account, or the code to type at grev.dad/link while linking. While a code is
        // shown the app asks every few seconds, so this also checks whether it has been approved.
        group.MapGet("", async (HttpContext http, GrevDadLinks links, CancellationToken ct) =>
        {
            var link = links.For(Person(http));
            if (link.IsPending) await link.PollPendingAsync(ct);
            return Results.Ok(link.GetInfo());
        });

        // An admin approves every link, since it gives the family's shared lists to that account.
        group.MapPost("/link", async (AdminApproval request, HttpContext http, HomeStore store, GrevDadLinks links, CancellationToken ct) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
                return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var link = links.For(Person(http));
            var error = await link.StartAsync(ct);
            return error is null ? Results.Ok(link.GetInfo()) : Problem(error, StatusCodes.Status503ServiceUnavailable);
        });

        group.MapPost("/cancel", (HttpContext http, GrevDadLinks links) =>
        {
            var link = links.For(Person(http));
            link.CancelPending();
            return Results.Ok(link.GetInfo());
        });

        group.MapPost("/sync", async (HttpContext http, GrevDadLinks links, CancellationToken ct) =>
        {
            var link = links.For(Person(http));
            var added = await link.SyncAsync(ct);
            return Results.Ok(new { added, info = link.GetInfo() });
        });

        // People can always remove their own.
        group.MapPost("/remove", async (AdminApproval request, HttpContext http, HomeStore store, GrevDadLinks links, CancellationToken ct) =>
        {
            if (Person(http) is null && !IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
                return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var link = links.For(Person(http));
            await link.RemoveAsync(ct);
            return Results.Ok(link.GetInfo());
        });
    }
}
