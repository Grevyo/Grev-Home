using GrevOS.Agent.Data;

public static partial class AgentHost
{
    private static readonly string[] GuestSecurity = ["WPA", "WEP", "none"];

    private static void MapGuestApi(RouteGroupBuilder api)
    {
        // ---- the guest page: guest Wi-Fi (shown with a join code) and notes for visitors and babysitters -----

        api.MapGet("/guest", (HomeStore store) => Results.Ok(GuestInfo(store)));

        api.MapPut("/guest", (GuestRequest request, HomeStore store) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var name = request.WifiName?.Trim() ?? "";
            var password = request.WifiPassword ?? "";
            var security = request.WifiSecurity ?? "WPA";
            if (name.Length > 32) return Problem("A Wi-Fi name is 32 letters at most.");
            if (!GuestSecurity.Contains(security)) return Problem("Choose the Wi-Fi security.");
            if (name.Length > 0 && security == "WPA" && password.Length is < 8 or > 63) return Problem("A WPA Wi-Fi password is 8 to 63 letters.");
            if (password.Length > 63) return Problem("That password is too long.");
            if (request.Notes is { Length: > 2000 }) return Problem("Keep the notes under 2000 letters.");
            store.SetSetting("guest.wifi.name", name.Length > 0 ? name : null);
            store.SetSetting("guest.wifi.password", name.Length > 0 && security != "none" ? password : null);
            store.SetSetting("guest.wifi.security", name.Length > 0 ? security : null);
            store.SetSetting("guest.notes", string.IsNullOrWhiteSpace(request.Notes) ? null : request.Notes.Trim());
            return Results.Ok(GuestInfo(store));
        });
    }

    private static object GuestInfo(HomeStore store) => new
    {
        wifi = store.GetSetting("guest.wifi.name") is { } name
            ? new { name, password = store.GetSetting("guest.wifi.password") ?? "", security = store.GetSetting("guest.wifi.security") ?? "WPA" }
            : null,
        notes = store.GetSetting("guest.notes"),
    };
}

public sealed record GuestRequest(string? WifiName, string? WifiPassword, string? WifiSecurity, string? Notes, string? AdminGrevId, string? AdminPin);
