namespace GrevOS.Agent;

/// <summary>
/// Where the agent listens and keeps its files. Every value can be overridden with an environment
/// variable so tests and development machines never touch a real GrevOS system.
/// </summary>
public sealed class AgentOptions
{
    /// <summary>TCP port on 127.0.0.1 (GREVOS_PORT). Grev Home is only served here.</summary>
    public int Port { get; init; } = 8470;

    /// <summary>
    /// TCP port on the home network for GrevDots (GREVOS_DOTS_PORT, 8471 on a device; 0 is off). It only answers
    /// /dots, and every call there needs a Dot's own key, or a code typed on the screen to add one.
    /// </summary>
    public int DotsPort { get; init; }

    /// <summary>Persistent data folder (GREVOS_DATA).</summary>
    public string DataDirectory { get; init; } = "/var/lib/grevos";

    /// <summary>Folder holding the Grev Home app's web files (GREVOS_WEBROOT).</summary>
    public string WebRoot { get; init; } = "/usr/share/grev-home";

    /// <summary>
    /// Prefix for system paths such as /sys and /etc (GREVOS_SYSROOT). Empty on a real device; tests point
    /// it at a fake tree.
    /// </summary>
    public string SystemRoot { get; init; } = string.Empty;

    /// <summary>When false, Wi-Fi and other commands are not executed (GREVOS_COMMANDS=off).</summary>
    public bool RunCommands { get; init; } = true;

    /// <summary>Base URL for weather (GREVOS_WEATHER_URL).</summary>
    public string WeatherBaseUrl { get; init; } = "https://api.open-meteo.com";
    public string RadioBaseUrl { get; init; } = "https://all.api.radio-browser.info";

    /// <summary>Base URL for place search (GREVOS_GEOCODING_URL).</summary>
    public string GeocodingBaseUrl { get; init; } = "https://geocoding-api.open-meteo.com";

    /// <summary>What a barcode is (GREVOS_FOOD_URL): Open Food Facts.</summary>
    public string FoodBaseUrl { get; init; } = "https://world.openfoodfacts.org";
    /// <summary>Address search, for how far an event's place is (GREVOS_ADDRESS_URL): OpenStreetMap's Nominatim.</summary>
    public string AddressBaseUrl { get; init; } = "https://nominatim.openstreetmap.org";

    /// <summary>Driving times (GREVOS_ROUTE_URL): the OSRM route service on OpenStreetMap.</summary>
    public string RouteBaseUrl { get; init; } = "https://router.project-osrm.org";

    /// <summary>Where to ask which GrevOS release is newest (GREVOS_UPDATE_URL).</summary>
    public string UpdateFeedUrl { get; init; } = "https://grev.dad/api/grevos/latest";

    /// <summary>The grev.dad site this screen links to and collects sent videos from (GREVOS_GREVDAD_URL).</summary>
    public string GrevDadUrl { get; init; } = "https://grev.dad";

    /// <summary>Progress file written by the root-side updater, grevos-update (under GREVOS_SYSROOT).</summary>
    public string UpdateStatusPath { get; init; } = "/var/lib/grevos-update/status.json";

    /// <summary>Where the installer USB stick's agent and grevos-install exchange the request and progress (under GREVOS_SYSROOT).</summary>
    public string InstallerRunDirectory { get; init; } = "/run/grevos-install";

    /// <summary>The GrevStore catalogue: the only apps that can be added (under GREVOS_SYSROOT).</summary>
    public string StoreCataloguePath { get; init; } = "/usr/share/grevos/store/catalogue.json";

    /// <summary>Progress files written by the root-side app installer, grevos-store (under GREVOS_SYSROOT).</summary>
    public string StoreStatusDirectory { get; init; } = "/var/lib/grevos-store";

    /// <summary>Where the agent leaves "open this app" requests for the kiosk's app launcher (under GREVOS_SYSROOT).</summary>
    public string AppRequestDirectory { get; init; } = "/run/grevos-apps";

    /// <summary>Where the kiosk's app launcher reports which app is open (under GREVOS_SYSROOT).</summary>
    public string KioskStatusDirectory { get; init; } = "/run/grevos-kiosk";

    public string SystemPath(string absolutePath) =>
        string.IsNullOrEmpty(SystemRoot) ? absolutePath : Path.Combine(SystemRoot, absolutePath.TrimStart('/'));

    public static AgentOptions FromEnvironment()
    {
        string? Env(string name) => Environment.GetEnvironmentVariable(name) is { Length: > 0 } value ? value : null;
        var defaults = new AgentOptions();
        return new AgentOptions
        {
            Port = int.TryParse(Env("GREVOS_PORT"), out var port) ? port : defaults.Port,
            DotsPort = int.TryParse(Env("GREVOS_DOTS_PORT"), out var dots) && dots is >= 0 and <= 65535 ? dots : 8471,
            DataDirectory = Env("GREVOS_DATA") ?? defaults.DataDirectory,
            WebRoot = Env("GREVOS_WEBROOT") ?? defaults.WebRoot,
            SystemRoot = Env("GREVOS_SYSROOT") ?? defaults.SystemRoot,
            RunCommands = !string.Equals(Env("GREVOS_COMMANDS"), "off", StringComparison.OrdinalIgnoreCase),
            WeatherBaseUrl = Env("GREVOS_WEATHER_URL") ?? defaults.WeatherBaseUrl,
            RadioBaseUrl = Env("GREVOS_RADIO_URL") ?? defaults.RadioBaseUrl,
            GeocodingBaseUrl = Env("GREVOS_GEOCODING_URL") ?? defaults.GeocodingBaseUrl,
            AddressBaseUrl = Env("GREVOS_ADDRESS_URL") ?? defaults.AddressBaseUrl,
            FoodBaseUrl = Env("GREVOS_FOOD_URL") ?? defaults.FoodBaseUrl,
            RouteBaseUrl = Env("GREVOS_ROUTE_URL") ?? defaults.RouteBaseUrl,
            UpdateFeedUrl = Env("GREVOS_UPDATE_URL") ?? defaults.UpdateFeedUrl,
            GrevDadUrl = Env("GREVOS_GREVDAD_URL") ?? defaults.GrevDadUrl,
        };
    }
}
