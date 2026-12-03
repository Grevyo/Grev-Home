using GrevOS.Agent.Data;
using GrevOS.Agent.SmartHome;

public static partial class AgentHost
{
    private static void MapSmartHomeApi(RouteGroupBuilder api)
    {
        // ---- smart home, through Home Assistant -----------------------------------------------------------

        api.MapGet("/smarthome", (SmartHomeService home) =>
            Results.Ok(new { connected = home.Connected, url = home.Url, hasToken = home.HasToken, favourites = home.Favourites }));

        api.MapPut("/smarthome", async (SmartHomeSaveRequest request, HomeStore store, SmartHomeService home, CancellationToken ct) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var error = home.Save(request.Url ?? "", request.Token);
            if (error is not null) return Problem(error);
            var (location, problem) = await home.TestAsync(home.Url!, null, ct);
            return Results.Ok(new { connected = home.Connected, url = home.Url, hasToken = home.HasToken, favourites = home.Favourites, location, problem });
        });

        api.MapPost("/smarthome/remove", (AdminApproval request, HomeStore store, SmartHomeService home) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            home.Save(null, null);
            return Results.Ok(new { connected = false });
        });

        api.MapPost("/smarthome/test", async (SmartHomeSaveRequest request, SmartHomeService home, CancellationToken ct) =>
        {
            var url = string.IsNullOrWhiteSpace(request.Url) ? home.Url : request.Url.Trim();
            if (url is null || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
                return Problem("Enter Home Assistant's address, e.g. http://homeassistant.local:8123.");
            var (location, error) = await home.TestAsync(url, request.Token, ct);
            return Results.Ok(new { ok = error is null, location, error });
        });

        api.MapGet("/smarthome/devices", async (SmartHomeService home, CancellationToken ct) =>
        {
            var (devices, error) = await home.DevicesAsync(ct);
            return Results.Ok(new { devices, error });
        });

        api.MapPut("/smarthome/favourites", (FavouritesRequest request, SmartHomeService home) =>
        {
            home.SetFavourites(request.EntityIds ?? []);
            return Results.Ok(new { favourites = home.Favourites });
        });

        // Unlocking a door needs an admin's PIN; everything else is a tap.
        api.MapPost("/smarthome/devices/{entityId}/action", async (string entityId, DeviceActionRequest request, HomeStore store, SmartHomeService home, CancellationToken ct) =>
        {
            if (!SmartHomeService.ValidEntity(entityId)) return Results.NotFound();
            if (request.Action == "unlock" && !IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
                return Problem("An admin needs to approve unlocking.", StatusCodes.Status403Forbidden);
            var error = await home.ActAsync(entityId, request.Action ?? "", request.Value, ct);
            return error is null ? Results.Ok(new { done = true }) : Problem(error);
        });
    }
}

public sealed record SmartHomeSaveRequest(string? Url, string? Token, string? AdminGrevId, string? AdminPin);
public sealed record FavouritesRequest(List<string>? EntityIds);
public sealed record DeviceActionRequest(string? Action, double? Value, string? AdminGrevId, string? AdminPin);
