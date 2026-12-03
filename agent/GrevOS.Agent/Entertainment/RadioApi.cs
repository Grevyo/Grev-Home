using GrevOS.Agent.Entertainment;

public static partial class AgentHost
{
    private static void MapRadioApi(RouteGroupBuilder api)
    {
        api.MapGet("/radio/search", async (string? q, string? country, RadioService radio, CancellationToken ct) =>
        {
            if (q is { Length: > 80 }) return Problem("Search for a shorter name.");
            var (stations, error) = await radio.SearchAsync(q, country, ct);
            return Results.Ok(new { stations, error });
        });

        api.MapGet("/radio/favourites", (RadioService radio) => Results.Ok(radio.Favourites));

        api.MapPut("/radio/favourites", (List<Station> stations, RadioService radio) =>
        {
            if (stations.Count > 40) return Problem("Keep it to 40 favourite stations.");
            if (stations.Any(s => !RadioService.Valid(s))) return Problem("One of those stations doesn't look right.");
            radio.SetFavourites(stations);
            return Results.Ok(radio.Favourites);
        });
    }
}
