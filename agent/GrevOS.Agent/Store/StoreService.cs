using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using GrevOS.Agent.SystemServices;

namespace GrevOS.Agent.Store;

/// <summary>One app in the GrevStore catalogue (/usr/share/grevos/store/catalogue.json, from store/catalogue.json), or found on Flathub.</summary>
/// <param name="Kind">"browser" (Firefox, built in), "web" (a website opened full screen in Firefox) or "flatpak" (from Flathub).</param>
/// <param name="Own">A Flathub app where everyone has their own sign-ins. The others share one set.</param>
public sealed record CatalogueApp(
    string Id, string Name, string Kind, string? Url, string? Flatpak, string Icon, string Colour,
    string Category, string? Size, string Summary, string Description, bool Browser = false, bool Own = false)
{
    /// <summary>Firefox, or a Flathub app marked "browser": true. One of them is the default browser.</summary>
    public bool IsBrowser => Kind == "browser" || Browser;
}

/// <summary>A catalogue app with its state on this device, as the GrevStore screen shows it.</summary>
/// <param name="State">available, installing, installed, removing or failed.</param>
/// <param name="OnHome">Whether the family added it to the home screen.</param>
/// <param name="BuiltIn">Part of Grevbian: it can be added to or taken off the home screen, never uninstalled.</param>
public sealed record StoreApp(
    string Id, string Name, string Kind, string Icon, string Colour, string Category, string? Size,
    string Summary, string Description, string State, bool OnHome, bool BuiltIn, string? Message,
    bool IsBrowser = false, bool IsDefaultBrowser = false, string? Flatpak = null, bool Own = false);

/// <summary>What the root-side installer (grevos-store) last wrote to /var/lib/grevos-store/&lt;id&gt;.json.</summary>
public sealed record AppInstallStatus(string State, string? Message, string? Time);

/// <summary>
/// GrevStore. Apps in the catalogue that ships with GrevOS can be added, and any on Flathub; nothing else is ever installed.
/// Web apps and Firefox need no installing (they only go on the home screen). Flathub apps are installed by
/// grevos-store-install@&lt;id&gt;.service, run as root, which only takes an id from that catalogue or Flathub. The
/// agent's polkit rule lets it start those units and nothing more.
/// </summary>
public sealed partial class StoreService(AgentOptions options, ICommandRunner runner, ILogger<StoreService> logger)
{
    private static readonly string[] Kinds = ["browser", "web", "flatpak"];
    private static readonly string[] BusyStates = ["installing", "removing"];
    /// <summary>An install that has said nothing for this long was cut off (power loss, restart).</summary>
    private static readonly TimeSpan StaleAfter = TimeSpan.FromHours(2);

    private readonly object gate = new();
    private IReadOnlyList<CatalogueApp> catalogue = [];
    private DateTime catalogueStamp;

    private string HomeFile => Path.Combine(options.DataDirectory, "store.json");

    /// <summary>The catalogue, re-read when the file changes (a GrevOS update can add apps). Bad entries are left out.</summary>
    public IReadOnlyList<CatalogueApp> Catalogue()
    {
        var path = options.SystemPath(options.StoreCataloguePath);
        lock (gate)
        {
            try
            {
                var stamp = File.GetLastWriteTimeUtc(path);
                if (stamp == catalogueStamp) return catalogue;
                var file = JsonSerializer.Deserialize<CatalogueFile>(File.ReadAllText(path), Json);
                catalogue = (file?.Apps ?? []).Where(IsValid).GroupBy(a => a.Id).Select(g => g.First()).ToList();
                catalogueStamp = stamp;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
            {
                logger.LogWarning("GrevStore catalogue can't be read: {Message}", ex.Message);
                catalogue = [];
                catalogueStamp = default;
            }
            return catalogue;
        }
    }

    public CatalogueApp? Find(string id) => Catalogue().Concat(ReadFile().Found ?? []).FirstOrDefault(a => a.Id == id);

    /// <summary>An app found on Flathub: the catalogue's own entry if it has one, and its state here.</summary>
    public StoreApp Describe(CatalogueApp found)
    {
        var app = Catalogue().FirstOrDefault(a => a.Flatpak == found.Flatpak) ?? found;
        return Describe(app, ReadHome(), DefaultBrowser());
    }

    /// <summary>Remembers an app found on Flathub, to install it.</summary>
    public void Remember(CatalogueApp found)
    {
        lock (gate)
        {
            var file = ReadFile();
            WriteFile(file with { Found = [.. (file.Found ?? []).Where(a => a.Id != found.Id), found] });
        }
    }

    /// <summary>Installs the home screen's apps that aren't installed, like one that used to be a website.</summary>
    public async Task InstallMissingAsync()
    {
        foreach (var app in List().Where(a => a is { OnHome: true, Kind: "flatpak", State: "available" }))
        {
            if (await InstallAsync(app.Id, CancellationToken.None) is { } error) logger.LogWarning("{Error}", error);
        }
    }

    public IReadOnlyList<StoreApp> List()
    {
        var home = ReadHome();
        var browser = DefaultBrowser();
        return Catalogue().Select(app => Describe(app, home, browser))
            .Concat((ReadFile().Found ?? []).Select(app => Describe(app, home, browser)).Where(app => app.State != "available")).ToList();
    }

    public StoreApp? Get(string id) => Find(id) is { } app ? Describe(app, ReadHome(), DefaultBrowser()) : null;

    /// <summary>
    /// The browser the home screen's Internet tile opens: the one the family chose, while it is installed, otherwise
    /// Firefox (built in, so a fresh Grevbian always has a browser on the home screen).
    /// </summary>
    public string DefaultBrowser()
    {
        var chosen = ReadFile().DefaultBrowser;
        if (chosen is not null && Find(chosen) is { IsBrowser: true } app && Describe(app, ReadHome(), null).State == "installed") return chosen;
        return Catalogue().FirstOrDefault(a => a.Kind == "browser")?.Id ?? "firefox";
    }

    /// <summary>Makes an installed browser the default. Returns an error or null.</summary>
    public string? SetDefaultBrowser(string id)
    {
        if (Find(id) is not { } app) return "That app is not in GrevStore.";
        if (!app.IsBrowser) return $"{app.Name} isn't a web browser.";
        if (Describe(app, ReadHome(), null).State != "installed") return $"Install {app.Name} first.";
        lock (gate)
        {
            WriteFile(ReadFile() with { DefaultBrowser = id });
        }
        return null;
    }

    /// <summary>Whether the app can be opened now (built in, added web app, or an installed Flathub app).</summary>
    public bool CanOpen(string id) => Get(id) is { State: "installed" } app && (app.BuiltIn || app.OnHome);

    /// <summary>Adds the app to the home screen and, for a Flathub app, starts installing it. Returns an error or null.</summary>
    public async Task<string?> InstallAsync(string id, CancellationToken cancellationToken)
    {
        if (Find(id) is not { } app) return "That app is not in GrevStore.";
        var current = Describe(app, ReadHome(), null);
        if (current.State is "installing") return null;
        if (current.State is "removing") return $"{app.Name} is still being removed. Try again in a moment.";
        if (app.Kind != "flatpak" || current.State == "installed")
        {
            SetOnHome(id, true);
            return null;
        }
        var result = await runner.RunAsync("systemctl", ["start", "--no-block", $"grevos-store-install@{id}.service"], cancellationToken);
        if (result.ExitCode != 0) return $"Could not start installing {app.Name}: {FirstLine(result.Error) ?? "unknown error"}";
        SetOnHome(id, true);
        return null;
    }

    /// <summary>Takes the app off the home screen and, for a Flathub app, uninstalls it. Returns an error or null.</summary>
    public async Task<string?> RemoveAsync(string id, CancellationToken cancellationToken)
    {
        if (Find(id) is not { } app) return "That app is not in GrevStore.";
        var current = Describe(app, ReadHome(), null);
        if (current.State is "installing") return $"{app.Name} is still being installed. Try again when it has finished.";
        if (current.State is "removing") return null;
        if (app.Kind == "flatpak" && current.State is "installed" or "failed")
        {
            var result = await runner.RunAsync("systemctl", ["start", "--no-block", $"grevos-store-remove@{id}.service"], cancellationToken);
            if (result.ExitCode != 0) return $"Could not start removing {app.Name}: {FirstLine(result.Error) ?? "unknown error"}";
        }
        SetOnHome(id, false);
        return null;
    }

    private StoreApp Describe(CatalogueApp app, HashSet<string> home, string? defaultBrowser)
    {
        var onHome = home.Contains(app.Id);
        string state;
        string? message = null;
        switch (app.Kind)
        {
            case "browser":
                state = "installed";
                break;
            case "web":
                state = onHome ? "installed" : "available";
                break;
            default:
                var status = ReadInstallStatus(app.Id);
                (state, message) = status?.State switch
                {
                    "installing" or "removing" => (status.State, status.Message),
                    "installed" => ("installed", null),
                    "failed" => ("failed", status.Message),
                    _ => ("available", (string?)null),
                };
                break;
        }
        return new StoreApp(app.Id, app.Name, app.Kind, app.Icon, app.Colour, app.Category, app.Size, app.Summary,
            app.Description, state, onHome, app.Kind == "browser", message, app.IsBrowser, app.Id == defaultBrowser, app.Flatpak, app.Own);
    }

    private AppInstallStatus? ReadInstallStatus(string id)
    {
        var path = Path.Combine(options.SystemPath(options.StoreStatusDirectory), id + ".json");
        try
        {
            if (!File.Exists(path)) return null;
            var status = JsonSerializer.Deserialize<AppInstallStatus>(File.ReadAllText(path), Json);
            if (status is null || string.IsNullOrEmpty(status.State)) return null;
            if (BusyStates.Contains(status.State) && DateTimeOffset.TryParse(status.Time, out var time) && DateTimeOffset.UtcNow - time > StaleAfter)
            {
                return status with { State = "failed", Message = "The last try did not finish." };
            }
            return status;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            return null;
        }
    }

    private HashSet<string> ReadHome() => [.. ReadFile().OnHome ?? []];

    private HomeFileData ReadFile()
    {
        lock (gate)
        {
            try
            {
                if (!File.Exists(HomeFile)) return new HomeFileData([]);
                return JsonSerializer.Deserialize<HomeFileData>(File.ReadAllText(HomeFile), Json) ?? new HomeFileData([]);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
            {
                logger.LogWarning("GrevStore home screen list can't be read: {Message}", ex.Message);
                return new HomeFileData([]);
            }
        }
    }

    private void WriteFile(HomeFileData data)
    {
        Directory.CreateDirectory(options.DataDirectory);
        var tmp = HomeFile + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(data, Json));
        File.Move(tmp, HomeFile, overwrite: true);
    }

    private void SetOnHome(string id, bool on)
    {
        lock (gate)
        {
            var home = ReadHome();
            if (on ? !home.Add(id) : !home.Remove(id)) return;
            // Keep the order apps were added in, so new apps go to the end of the home screen.
            var ordered = ReadOrder().Where(home.Contains).ToList();
            ordered.AddRange(home.Where(a => !ordered.Contains(a)));
            WriteFile(ReadFile() with { OnHome = ordered });
        }
    }

    /// <summary>The apps on the home screen, in the order they were added.</summary>
    public IReadOnlyList<string> ReadOrder()
    {
        lock (gate)
        {
            return ReadFile().OnHome ?? [];
        }
    }

    private static bool IsValid(CatalogueApp app) =>
        app.Id is not null && IdPattern().IsMatch(app.Id) &&
        !string.IsNullOrWhiteSpace(app.Name) && Kinds.Contains(app.Kind) &&
        app.Kind switch
        {
            "web" => Uri.TryCreate(app.Url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps,
            "flatpak" => app.Flatpak is not null && FlatpakPattern().IsMatch(app.Flatpak),
            _ => true,
        };

    private static string? FirstLine(string text) =>
        text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault();

    /// <summary>Catalogue ids: also used in systemd unit names and file names, so kept very plain.</summary>
    [GeneratedRegex("^[a-z0-9][a-z0-9-]{0,39}$")]
    public static partial Regex IdPattern();

    [GeneratedRegex(@"^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)+$")]
    private static partial Regex FlatpakPattern();

    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private sealed record CatalogueFile([property: JsonPropertyName("apps")] List<CatalogueApp>? Apps);

    private sealed record HomeFileData(List<string>? OnHome, string? DefaultBrowser = null, List<CatalogueApp>? Found = null);
}
