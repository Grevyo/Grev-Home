using GrevOS.Agent.Entertainment;

public static partial class AgentHost
{
    private static void MapRadioApi(RouteGroupBuilder api)
    {
        api.MapGet("/radio/search", async (string? q, string? country, string? genre, string? language, string? sort, int? from, RadioService radio, CancellationToken ct) =>
        {
            if (q is { Length: > 80 } || genre is { Length: > 40 } || language is { Length: > 40 }) return Problem("Search for a shorter name.");
            var (stations, error) = await radio.SearchAsync(new RadioSearch(q, country, genre, language, sort, Math.Clamp(from ?? 0, 0, 60000)), ct);
            return Results.Ok(new { stations, error });
        });

        api.MapGet("/radio/places", async (RadioService radio, CancellationToken ct) => Results.Ok(await radio.PlacesAsync(ct)));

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
