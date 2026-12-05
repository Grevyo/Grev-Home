using GrevOS.Agent.Entertainment;

public static partial class AgentHost
{
    private static void MapTvApi(RouteGroupBuilder api)
    {
        api.MapGet("/tv", async (TvService tv, CancellationToken ct) =>
        {
            var (channels, error) = await tv.ChannelsAsync(ct);
            return Results.Ok(new { channels, favourites = tv.Favourites, error });
        });

        api.MapPut("/tv/favourites", (List<string> ids, TvService tv) =>
        {
            if (ids.Count > 200 || ids.Any(id => id is not { Length: > 0 and <= 120 })) return Problem("Keep it to 200 favourite channels.");
            tv.SetFavourites(ids);
            return Results.Ok(tv.Favourites);
        });

        api.MapGet("/stream", (string u, HttpContext context, StreamRelay relay) => relay.SendAsync(u, context));
    }
}
