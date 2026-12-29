using System.Net;
using Microsoft.Extensions.Hosting;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using GrevOS.Agent;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Organiser;
using GrevOS.Agent.Data;
using GrevOS.Agent.Kitchen;
using GrevOS.Agent.Online;
using GrevOS.Agent.SystemServices;
using GrevOS.Agent.Store;
using GrevOS.Agent.Assistant;
using Microsoft.Extensions.FileProviders;

var options = AgentOptions.FromEnvironment();
var app = AgentHost.Build(args, options);
app.Run();

public static partial class AgentHost
{
    public const string TokenHeader = "X-GrevOS-Token";
    private const string TokenPlaceholder = "__GREVOS_TOKEN__";

    public static WebApplication Build(string[] args, AgentOptions options, Action<IServiceCollection>? configureServices = null)
    {
        // Before anything opens the database. If it can't be done, Grev Home still starts, as it was.
        try { BackupService.FinishRestore(options); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { Console.Error.WriteLine($"Backup: could not put it back: {ex.Message}"); }
        var builder = WebApplication.CreateSlimBuilder(args);
        builder.WebHost.ConfigureKestrel(kestrel =>
        {
            kestrel.Listen(IPAddress.Loopback, options.Port);
            if (options.DotsPort > 0 && options.DotsPort != options.Port) kestrel.Listen(IPAddress.Any, options.DotsPort);
        });
        builder.Logging.SetMinimumLevel(LogLevel.Information);
        // The web server and HttpClient write several lines for every request (the screen makes many a minute), which
        // fills the journal and keeps writing to the drive. Their problems still show.
        builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);
        builder.Logging.AddFilter("System.Net.Http.HttpClient", LogLevel.Warning);
        // A background job going wrong (power button, calendar sync, grev.dad) must never stop the agent: the
        // screen depends on it.
        builder.Services.Configure<HostOptions>(host => host.BackgroundServiceExceptionBehavior = BackgroundServiceExceptionBehavior.Ignore);
        builder.Services.ConfigureHttpJsonOptions(json =>
            json.SerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase);

        // A new token every start. Only the Grev Home app page (served below) receives it, so other web
        // pages - including videos or apps embedded in frames - cannot call the agent.
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));

        builder.Services.AddSingleton(options);
        builder.Services.AddSingleton<HomeStore>();
        builder.Services.AddSingleton<MemberSessions>();
        builder.Services.AddSingleton<BackupService>();
        builder.Services.AddHostedService<BackupWorker>();
        builder.Services.AddSingleton<SystemInfoService>();
        builder.Services.AddSingleton<DeviceHealthService>();
        builder.Services.AddHostedService<DeviceHealthWorker>();
        builder.Services.AddSingleton<DisplayService>();
        builder.Services.AddSingleton<CoolingService>();
        builder.Services.AddSingleton<HeatService>();
        builder.Services.AddHostedService<HeatWorker>();
        builder.Services.AddSingleton<TaskService>();
        builder.Services.AddSingleton<PowerButtonService>();
        builder.Services.AddHostedService(sp => sp.GetRequiredService<PowerButtonService>());
        builder.Services.AddSingleton<TouchGestureService>();
        builder.Services.AddHostedService(sp => sp.GetRequiredService<TouchGestureService>());
        builder.Services.AddSingleton<ICommandRunner, ProcessCommandRunner>();
        builder.Services.AddSingleton<WifiService>();
        builder.Services.AddSingleton<PresenceService>();
        builder.Services.AddSingleton<ChangeFeed>();
        builder.Services.AddSingleton<GrevOS.Agent.Calendar.PhotoImport>();
        builder.Services.AddHostedService<PresenceWorker>();
        builder.Services.AddSingleton<SoundService>();
        builder.Services.AddSingleton<ScreenService>();
        builder.Services.AddSingleton<RemoteService>();
        builder.Services.AddSingleton<BluetoothService>();
        builder.Services.AddHttpClient<WeatherService>(client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.1");
        });
        builder.Services.AddHttpClient<GrevOS.Agent.Online.TravelService>(client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.4 (Grev Home family calendar)");
        });
        builder.Services.AddHttpClient(GrevOS.Agent.Calendar.PhotoImport.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.4 (Grev Home family organiser)");
        });
        builder.Services.AddHttpClient(CalendarService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(30);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.1");
        });
        builder.Services.AddHttpClient(UpdateService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(20);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.2");
        });
        builder.Services.AddSingleton<UpdateService>();
        builder.Services.AddSingleton<InstallerService>();
        builder.Services.AddSingleton<StoreService>();
        builder.Services.AddSingleton<AppSessionService>();
        builder.Services.AddHttpClient(VideoService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(10);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.2");
        });
        builder.Services.AddSingleton<VideoService>();
        builder.Services.AddHttpClient(GrevDadLinkService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.2");
        });
        builder.Services.AddSingleton<GrevDadLinkService>();
        builder.Services.AddSingleton<GrevDadLinks>();
        builder.Services.AddHostedService<GrevDadSyncWorker>();
        builder.Services.AddSingleton<CalendarService>();
        builder.Services.AddSingleton<HomeDates>();
        builder.Services.AddSingleton<BankHolidays>();
        builder.Services.AddSingleton<TimeOff>();
        builder.Services.AddSingleton<Clashes>();
        builder.Services.AddSingleton<GrevOS.Agent.Assistant.SearchService>();
        builder.Services.AddSingleton<GrevOS.Agent.Assistant.WeekSummaryService>();
        builder.Services.AddSingleton<CalendarAccountService>();
        builder.Services.AddSingleton<OrganiserService>();
        builder.Services.AddSingleton<PhoneLists>();
        builder.Services.AddSingleton<InventoryService>();
        builder.Services.AddSingleton<GrevOS.Agent.Family.RecordsService>();
        builder.Services.AddSingleton<GrevOS.Agent.Family.MoneyService>();
        builder.Services.AddSingleton<GrevOS.Agent.Family.PollService>();
        builder.Services.AddSingleton<GrevOS.Agent.Family.NoteMediaService>();
        builder.Services.AddSingleton<GrevOS.Agent.Family.FeelingsService>();
        builder.Services.AddSingleton<GrevOS.Agent.Family.SchoolService>();
        builder.Services.AddSingleton<HouseholdCommands>();
        builder.Services.AddSingleton<GrevOS.Agent.Assistant.HomeLookups>();
        builder.Services.AddSingleton<HouseholdActions>();
        builder.Services.AddSingleton<GrevOS.Agent.Dots.VoiceService>();
        builder.Services.AddSingleton<GrevOS.Agent.Dots.DotsService>();
        builder.Services.AddTransient<GrevOS.Agent.Assistant.BriefingService>();
        builder.Services.AddSingleton<MealShopping>();
        builder.Services.AddHttpClient(RecipeFinder.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
            client.MaxResponseContentBufferSize = 8 * 1024 * 1024;
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.3");
        });
        builder.Services.AddSingleton<RecipeFinder>();
        builder.Services.AddSingleton<MealIdeasService>();
        builder.Services.AddHttpClient(AiAgentService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(120); // local models on small machines can be slow
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.3");
        });
        builder.Services.AddHttpClient(GrevOS.Agent.SmartHome.SmartHomeService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.3");
        });
        builder.Services.AddSingleton<GrevOS.Agent.SmartHome.SmartHomeService>();
        builder.Services.AddSingleton<GrevOS.Agent.SmartHome.ListSync>();
        builder.Services.AddHttpClient(GrevOS.Agent.Servers.ZimaService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(20);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.3");
        }).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { ConnectTimeout = TimeSpan.FromSeconds(5) });
        builder.Services.AddSingleton<GrevOS.Agent.Servers.ZimaService>();
        builder.Services.AddHostedService<GrevOS.Agent.SmartHome.ListSyncWorker>();
        builder.Services.AddHttpClient(GrevOS.Agent.Photos.PhotoService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(20);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.3");
        });
        builder.Services.AddSingleton<GrevOS.Agent.Photos.PhotoService>();
        builder.Services.AddSingleton<GrevOS.Agent.Photos.KeptMedia>();
        builder.Services.AddHostedService<GrevOS.Agent.Photos.KeptMediaWorker>();
        builder.Services.AddHttpClient(GrevOS.Agent.Entertainment.RadioService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.3");
        });
        builder.Services.AddSingleton<GrevOS.Agent.Entertainment.RadioService>();
        builder.Services.AddHttpClient(GrevOS.Agent.Entertainment.StreamRelay.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(30); // to answer: a stream itself can go on for ever
            // Some stations only answer browsers.
            client.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36");
        }).ConfigurePrimaryHttpMessageHandler(GrevOS.Agent.Entertainment.StreamRelay.Handler);
        builder.Services.AddSingleton<GrevOS.Agent.Entertainment.StreamRelay>();
        builder.Services.AddHttpClient(FlathubService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(15);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("GrevOS-Agent/0.3");
        });
        builder.Services.AddSingleton<FlathubService>();
        builder.Services.AddSingleton<GrevOS.Agent.Entertainment.TvService>();
        builder.Services.AddSingleton<GrevOS.Agent.Files.FilesService>();
        builder.Services.AddSingleton<TabletControl>();
        builder.Services.AddSingleton<GrevMindLink>();
        builder.Services.AddSingleton<ScreenShows>();
        builder.Services.AddSingleton<ScreenActions>();
        builder.Services.AddSingleton<AiAgentService>();
        builder.Services.AddSingleton<DailyNews>();
        builder.Services.AddSingleton<NewsReader>();
        builder.Services.AddHostedService<GrevMindWorker>();
        builder.Services.AddHostedService<DailyNewsWorker>();
        builder.Services.AddHostedService<CalendarSyncWorker>();
        configureServices?.Invoke(builder.Services);

        var app = builder.Build();
        app.Services.GetRequiredService<HomeStore>(); // create/migrate the database at start
        app.Services.GetRequiredService<CalendarAccountService>(); // and the calendar, which it downloads accounts for
        app.Services.GetRequiredService<OrganiserService>();
        app.Services.GetRequiredService<GrevOS.Agent.Family.RecordsService>();
        app.Services.GetRequiredService<VideoService>();
        app.Services.GetRequiredService<AppSessionService>(); // closes open apps on a power tap or a swipe from the start
        app.Services.GetRequiredService<SoundService>().Apply();
        _ = app.Services.GetRequiredService<StoreService>().InstallMissingAsync();
        app.Services.GetRequiredService<ScreenService>().Apply();
        app.Services.GetRequiredService<RemoteService>().Apply();
        app.Services.GetRequiredService<CoolingService>().Apply();

        // The GrevDots port on the home network only answers the Dots: each call there needs a Dot's key (DotsApi).
        app.Use(async (context, next) =>
        {
            var dots = context.Request.Path.StartsWithSegments("/dots");
            if (options.DotsPort > 0 && context.Connection.LocalPort == options.DotsPort && !dots)
            {
                context.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }
            await next();
        });

        // Only answer requests addressed to this machine by name or loopback address (blocks DNS rebinding).
        app.Use(async (context, next) =>
        {
            if (context.Request.Path.StartsWithSegments("/dots")) { await next(); return; }
            var host = context.Request.Host.Host;
            if (host is not ("127.0.0.1" or "localhost" or "[::1]" or "::1"))
            {
                context.Response.StatusCode = StatusCodes.Status421MisdirectedRequest;
                return;
            }
            await next();
        });

        // Every API call needs this start's token.
        app.Use(async (context, next) =>
        {
            if (context.Request.Path.StartsWithSegments("/api") &&
                !context.Request.Path.StartsWithSegments("/api/health") &&
                !CryptographicOperations.FixedTimeEquals(
                    System.Text.Encoding.UTF8.GetBytes(RequestToken(context.Request)),
                    System.Text.Encoding.UTF8.GetBytes(token)))
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return;
            }
            await next();
        });

        // Something changed (anything sent that isn't a GET, but not the screen's and Dots' "still here", or camera frames looked at for a barcode): the screen's change feed says so.
        static bool IsChange(PathString path) =>
            (path.StartsWithSegments("/api") && !path.StartsWithSegments("/api/screen") && !path.StartsWithSegments("/api/display") && !path.StartsWithSegments("/api/barcode"))
            || path.StartsWithSegments("/dots/me/ask") || path.StartsWithSegments("/dots/me/press") || path.StartsWithSegments("/dots/list");
        var feed = app.Services.GetRequiredService<ChangeFeed>();
        app.Use(async (context, next) =>
        {
            await next();
            if (!HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method) && context.Response.StatusCode < 400
                && IsChange(context.Request.Path))
                feed.Data.Add();
        });

        // The Grev Home app's page, with the token written in.
        app.MapGet("/", () =>
        {
            var index = Path.Combine(options.WebRoot, "index.html");
            if (!File.Exists(index)) return Results.Text("Grev Home app is not installed.", "text/plain", statusCode: 503);
            var html = File.ReadAllText(index).Replace(TokenPlaceholder, token, StringComparison.Ordinal);
            return Results.Content(html, "text/html; charset=utf-8");
        });

        if (Directory.Exists(options.WebRoot))
        {
            app.UseStaticFiles(new StaticFileOptions
            {
                FileProvider = new PhysicalFileProvider(Path.GetFullPath(options.WebRoot)),
                OnPrepareResponse = context => context.Context.Response.Headers.CacheControl = "no-cache",
            });
        }

        // Google sends the browser on the screen back here after signing in to a calendar. Its state proves it's ours.
        app.MapGet("/oauth/google", async (string? state, string? code, CalendarAccountService accounts) =>
            Results.Text(await accounts.FinishGoogleAsync(state, code, CancellationToken.None)));

        MapApi(app, options);
        MapDotDevices(app);
        return app;
    }

    /// <summary>The token from the header, or (for photos and videos, whose elements can't send headers) from ?t=.</summary>
    private static string RequestToken(HttpRequest request)
    {
        var header = request.Headers[TokenHeader].ToString();
        if (header.Length > 0) return header;
        if (!HttpMethods.IsGet(request.Method) || !QueryTokenPaths.Any(p => request.Path.StartsWithSegments(p))) return "";
        return request.Query["t"].ToString();
    }

    private static void MapApi(WebApplication app, AgentOptions options)
    {
        var api = app.MapGroup("/api");

        api.MapGet("/health", () => Results.Ok(new { ok = true }));

        api.MapGet("/status", (HomeStore store, InstallerService installer, AiAgentService ai) => Results.Ok(new
        {
            installer = installer.IsActive,
            setupComplete = store.SetupComplete,
            household = store.HouseholdName,
            location = store.Location,
            members = store.GetMembers(),
            timeFormat = store.GetSetting("display.timeFormat") ?? "24h",
            dateFormat = store.GetSetting("display.dateFormat") ?? "words",
            familyAutoLock = store.FamilyAutoLock,
            appearance = ReadAppearance(store),
            aiButton = ai.Button,
            holiday = GrevOS.Agent.Family.Holiday.Read(store),
            bedtime = GrevOS.Agent.Family.Bedtime.Read(store),
            weekSummary = GrevOS.Agent.Assistant.WeekSummaryTime.Read(store),
            mealIdeas = MealIdeasTime.Read(store),
        }));

        // Who's home, from the family's phones on the Wi-Fi; linking someone's phone; what to do when everyone's out or back.
        api.MapGet("/presence", (PresenceService presence) => Results.Ok(new { people = presence.WhoIsHome(), actions = presence.Actions() }));
        api.MapGet("/presence/devices", async (bool? scan, PresenceService presence, CancellationToken ct) =>
        {
            if (scan == true) await presence.ScanAsync(ct, TimeSpan.FromSeconds(4));
            var phones = presence.Phones();
            return Results.Ok(presence.Devices().Select(d => new { d.Mac, d.Ip, d.FirstSeen, d.LastSeen, whose = phones.FirstOrDefault(p => p.Value == d.Mac).Key }));
        });
        api.MapPut("/presence/phone", (PhoneLink request, HomeStore store, PresenceService presence) =>
        {
            if (string.IsNullOrWhiteSpace(request.GrevId) || store.GetMember(request.GrevId) is null) return Problem("That family member was not found.");
            if (request.Mac is { } mac && !System.Text.RegularExpressions.Regex.IsMatch(mac, "^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}$")) return Problem("That isn't a device on the Wi-Fi.");
            presence.SetPhone(request.GrevId, request.Mac);
            return Results.Ok(new { people = presence.WhoIsHome() });
        });
        api.MapPut("/presence/actions", (PresenceActions request, PresenceService presence) =>
        {
            static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim()[..Math.Min(300, s.Trim().Length)];
            presence.SetActions(new PresenceActions(Clean(request.AllOut), Clean(request.FirstHome)));
            return Results.Ok(presence.Actions());
        });

        // Leave-by alerts: whether they're on, and the drive from home to a place.
        api.MapGet("/travel", async (string? to, GrevOS.Agent.Online.TravelService travel, HomeStore store, CancellationToken ct) =>
            Results.Ok(new { on = travel.On, home = store.Location is not null, time = string.IsNullOrWhiteSpace(to) ? null : await travel.ToAsync(to, ct) }));
        api.MapPut("/travel", (TravelSetting request, GrevOS.Agent.Online.TravelService travel) => { travel.On = request.On; return Results.Ok(new { on = travel.On }); });

        // Holiday mode: away from one day to another (or back, with null).
        // Bedtime wind-down (off with null).
        api.MapPut("/bedtime", (BedtimeRequest request, HomeStore store) =>
        {
            if (!request.On) { GrevOS.Agent.Family.Bedtime.Save(store, null); return Results.Ok(new { bedtime = (object?)null }); }
            if (!GrevOS.Agent.Family.Bedtime.IsTime(request.Time)) return Problem("Choose a time like 19:30.");
            var bedtime = new GrevOS.Agent.Family.Bedtime(request.Time!, request.Dim, request.Announce);
            GrevOS.Agent.Family.Bedtime.Save(store, bedtime);
            return Results.Ok(new { bedtime });
        });

        // Packing lists for going away: one each and one for the house, made again unticked.
        api.MapPost("/holiday/packing", (HomeStore store, OrganiserService organiser) => Results.Ok(organiser.PackingLists(store.GetMembers())));

        api.MapGet("/holiday", (HomeStore store) => Results.Ok(new { holiday = GrevOS.Agent.Family.Holiday.Read(store) }));
        api.MapPut("/holiday", (HolidayRequest request, HomeStore store) =>
        {
            if (request.Away is false) { GrevOS.Agent.Family.Holiday.Save(store, null); return Results.Ok(new { holiday = (object?)null }); }
            if (GrevOS.Agent.Family.Holiday.Parse(request.From) is not { } from || GrevOS.Agent.Family.Holiday.Parse(request.To) is not { } to) return Problem("Choose the first and last days away.");
            if (to < from) return Problem("The last day can't be before the first.");
            if (to.DayNumber - from.DayNumber > 120) return Problem("Holidays can be up to 120 days.");
            var note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim()[..Math.Min(120, request.Note.Trim().Length)];
            var holiday = new GrevOS.Agent.Family.Holiday(request.From!, request.To!, note);
            GrevOS.Agent.Family.Holiday.Save(store, holiday);
            return Results.Ok(new { holiday });
        });

        api.MapGet("/system", (SystemInfoService info) => Results.Ok(info.Read()));
        api.MapGet("/system/health", (DeviceHealthService health) => Results.Ok(health.Read()));

        // ---- first-run setup ------------------------------------------------------------------------

        api.MapPost("/setup", (SetupRequest request, HomeStore store) =>
        {
            if (store.SetupComplete) return Problem("Setup has already been completed.", StatusCodes.Status409Conflict);
            var error = ValidateName(request.HouseholdName, "Household name") ?? ValidateName(request.MemberName, "Your name")
                        ?? ValidateColour(request.Colour) ?? ValidatePin(request.Pin);
            if (error is not null) return Problem(error);

            store.SetSetting("household.name", request.HouseholdName!.Trim());
            if (request.Location is not null) store.SetLocation(request.Location);
            var member = store.AddMember(request.MemberName!, request.Colour!, EmptyToNull(request.Pin), "admin");
            store.SetSetting("setup.complete", "true");
            return Results.Ok(member);
        });

        // ---- members --------------------------------------------------------------------------------

        api.MapGet("/members", (HomeStore store) => Results.Ok(store.GetMembers()));

        api.MapPost("/members", (MemberRequest request, HomeStore store) =>
        {
            var error = ValidateName(request.Name, "Name") ?? ValidateColour(request.Colour) ?? ValidatePin(request.Pin);
            if (error is not null) return Problem(error);
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
            {
                return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            }
            var role = request.Role ?? (request.IsAdmin ? "admin" : "child");
            if (!HomeStore.Roles.Contains(role)) return Problem("Choose admin, adult or child.");
            return Results.Ok(store.AddMember(request.Name!, request.Colour!, EmptyToNull(request.Pin), role));
        });

        // Settings → Admin: an admin changes anyone. Without a pin theirs stays; an empty one removes it.
        api.MapPut("/members/{grevId}", (string grevId, MemberRequest request, HttpRequest http, HomeStore store, MemberSessions sessions) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            if (store.GetMember(grevId) is not { } member) return Results.NotFound();
            if ((ValidateName(request.Name, "Name") ?? ValidateColour(request.Colour) ?? ValidatePin(request.Pin)) is { } error) return Problem(error);
            if (request.Role is null || !HomeStore.Roles.Contains(request.Role)) return Problem("Choose admin, adult or child.");
            if (request.Role != "admin" && store.GetMembers().Where(m => m.IsAdmin).ToList() is [var last] && last.GrevId == grevId) return Problem("Someone has to be an admin. Make someone else one first.");
            store.SetProfile(grevId, request.Name!, request.Colour!, member.AutoLock);
            store.SetRole(grevId, request.Role);
            if (request.Pin is not null)
            {
                store.SetPin(grevId, EmptyToNull(request.Pin));
                if (sessions.Who(http) != grevId) sessions.Forget(grevId);
            }
            return Results.Ok(store.GetMember(grevId));
        });

        api.MapPut("/members/{grevId}/birthday", (string grevId, BirthdayRequest request, HomeStore store) =>
        {
            var birthday = string.IsNullOrWhiteSpace(request.Birthday) ? null : request.Birthday.Trim();
            if (birthday is not null)
            {
                var withYear = DateOnly.TryParseExact(birthday, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var born);
                if (withYear && (born > DateOnly.FromDateTime(DateTime.Now) || born.Year < 1900)) return Problem("That birthday isn't right.");
                if (!withYear && (!birthday.StartsWith("--", StringComparison.Ordinal) || HomeStore.NextBirthday(birthday, DateOnly.FromDateTime(DateTime.Now)) is null)) return Problem("Choose the birthday.");
            }
            return store.SetBirthday(grevId, birthday) ? Results.Ok(store.GetMember(grevId)) : Results.NotFound();
        });

        // Account settings: each member changes their own, once unlocked as themselves.
        api.MapPut("/members/{grevId}/profile", (string grevId, ProfileRequest request, HttpRequest http, HomeStore store, MemberSessions sessions) =>
        {
            if (sessions.Who(http) != grevId) return Problem("Lock the screen and unlock as yourself first.", StatusCodes.Status403Forbidden);
            var error = ValidateName(request.Name, "Name") ?? ValidateColour(request.Colour) ?? ValidateAutoLock(request.AutoLock);
            if (error is not null) return Problem(error);
            return store.SetProfile(grevId, request.Name!, request.Colour!, request.AutoLock) ? Results.Ok(store.GetMember(grevId)) : Results.NotFound();
        });

        // Admins can set how long everyone's screen stays unlocked.
        api.MapPut("/members/{grevId}/auto-lock", (string grevId, AutoLockRequest request, HttpRequest http, HomeStore store, MemberSessions sessions) =>
        {
            if (sessions.Who(http) is not { } who || (who != grevId && store.GetMember(who) is not { IsAdmin: true })) return Problem("An admin needs to unlock first.", StatusCodes.Status403Forbidden);
            if (ValidateAutoLock(request.Minutes) is { } error) return Problem(error);
            if (store.GetMember(grevId) is not { } member) return Results.NotFound();
            store.SetProfile(grevId, member.Name, member.Colour, request.Minutes);
            return Results.Ok(store.GetMember(grevId));
        });

        // When someone works or is at school: their own, or anyone's for an admin.
        foreach (var routine in new[] { "work", "school" })
        {
            var school = routine == "school";
            IResult Save(string grevId, WorkPattern? pattern, HttpRequest http, HomeStore store, MemberSessions sessions) =>
                sessions.Who(http) is not { } who || (who != grevId && store.GetMember(who) is not { IsAdmin: true })
                    ? Problem("Lock the screen and unlock as yourself first.", StatusCodes.Status403Forbidden)
                    : store.SetWork(grevId, pattern, school) ? Results.Ok(store.GetMember(grevId)) : Results.NotFound();

            api.MapPut($"/members/{{grevId}}/{routine}", (string grevId, WorkPattern request, HttpRequest http, HomeStore store, MemberSessions sessions) =>
                request.Problem() is { } error ? Problem(error) : Save(grevId, request with
                {
                    DaysOff = school ? null : store.GetMember(grevId)?.Work?.DaysOff,
                    More = request.More?.Select(m => m with { DaysOff = null, More = null }).ToArray(),
                }, http, store, sessions));
            api.MapDelete($"/members/{{grevId}}/{routine}", (string grevId, HttpRequest http, HomeStore store, MemberSessions sessions) => Save(grevId, null, http, store, sessions));
        }

        // From the calendar, so like other shared events anyone in the family can change it.
        api.MapPut("/members/{grevId}/day-off", (string grevId, DayOffRequest request, HomeStore store) =>
        {
            if (store.GetMember(grevId)?.Work is not { } work) return Results.NotFound();
            if (!work.WorksOn(request.Day)) return Problem("There's no shift that day.");
            store.SetWork(grevId, work.WithDayOff(request.Day, request.Off));
            return Results.Ok(store.GetMember(grevId));
        });

        api.MapPut("/members/{grevId}/pin", (string grevId, PinRequest request, HttpRequest http, HomeStore store, MemberSessions sessions) =>
        {
            if (sessions.Who(http) != grevId) return Problem("Lock the screen and unlock as yourself first.", StatusCodes.Status403Forbidden);
            if (!store.VerifyPin(grevId, request.Current)) return Problem("That's not your current PIN or password.", StatusCodes.Status403Forbidden);
            if (ValidatePin(request.Pin) is { } error) return Problem(error);
            return store.SetPin(grevId, EmptyToNull(request.Pin)) ? Results.Ok(store.GetMember(grevId)) : Results.NotFound();
        });

        // Who's unlocked on the screen, for a Dot that's asked something.
        api.MapPost("/screen", async (HttpRequest http, MemberSessions sessions) =>
        {
            var locked = false;
            if (http.HasJsonContentType())
                try { locked = (await http.ReadFromJsonAsync<ScreenReport>())?.Locked ?? false; } catch (System.Text.Json.JsonException) { }
            sessions.OnScreen(sessions.Who(http), locked);
            return Results.Ok(new { ok = true });
        });

        api.MapPost("/members/lock", (HttpRequest http, MemberSessions sessions) =>
        {
            sessions.End(http);
            return Results.Ok(new { locked = true });
        });

        // Without a PIN, a session from before the screen was locked opens the account again (Grev Home ends it in time).
        api.MapPost("/members/{grevId}/unlock", (string grevId, UnlockRequest request, HttpRequest http, HomeStore store, MemberSessions sessions) =>
            store.GetMember(grevId) is null
                ? Results.NotFound()
                : request.Pin is null && sessions.Who(http) == grevId ? Results.Ok(new { unlocked = true, session = http.Headers[MemberSessions.Header].ToString() })
                : store.VerifyPin(grevId, request.Pin)
                    ? Results.Ok(new { unlocked = true, session = sessions.Start(grevId) })
                    : Problem(store.GetMember(grevId)?.PinKind == "words" ? "That password is not right." : "That PIN is not right.", StatusCodes.Status403Forbidden));

        api.MapPost("/members/{grevId}/remove", (string grevId, AdminApproval request, HomeStore store, CalendarService calendar, OrganiserService organiser, InventoryService inventory, GrevOS.Agent.Family.RecordsService records, GrevOS.Agent.Family.MoneyService money, GrevOS.Agent.Family.PollService polls, GrevOS.Agent.Family.SchoolService school, AppSessionService apps, MemberSessions sessions, GrevDadLinks links, TimeOff timeOff, GrevOS.Agent.Family.FeelingsService feelings, DailyNews news) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
            {
                return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            }
            var admins = store.GetMembers().Where(m => m.IsAdmin).ToList();
            if (admins.Count == 1 && admins[0].GrevId == grevId) return Problem("The last admin cannot be removed.");
            if (!store.RemoveMember(grevId)) return Results.NotFound();
            sessions.Forget(grevId);
            _ = links.For(grevId).RemoveAsync(CancellationToken.None); // grev.dad may be slow to answer
            foreach (var theirs in organiser.GetRoutines().Where(r => r.MemberId == grevId)) calendar.DeleteLocalEvent(theirs.Id);
            calendar.ForgetMember(grevId);
            timeOff.SetAllowance(grevId, null);
            organiser.ForgetMember(grevId);
            inventory.ForgetMember(grevId);
            records.ForgetMember(grevId);
            money.ForgetMember(grevId);
            polls.ForgetMember(grevId);
            school.ForgetMember(grevId);
            feelings.ForgetMember(grevId);
            news.ForgetMember(grevId);
            apps.ForgetMember(grevId, store.GetMembers().Select(m => m.GrevId)); // their sign-ins in GrevStore apps
            return Results.Ok(new { removed = true });
        });

        // ---- settings -------------------------------------------------------------------------------

        api.MapPut("/settings/location", (Place place, HomeStore store) =>
        {
            if (string.IsNullOrWhiteSpace(place.Name) || Math.Abs(place.Latitude) > 90 || Math.Abs(place.Longitude) > 180)
            {
                return Problem("That place is not valid.");
            }
            store.SetLocation(place);
            return Results.Ok(store.Location);
        });

        api.MapPut("/settings/date-format", (TimeFormatRequest request, HomeStore store) =>
        {
            if (request.Format is not ("words" or "dmy" or "mdy" or "ymd")) return Problem("Choose one of the date formats.");
            store.SetSetting("display.dateFormat", request.Format);
            return Results.Ok(new { format = request.Format });
        });

        api.MapPut("/settings/time-format", (TimeFormatRequest request, HomeStore store) =>
        {
            if (request.Format is not ("12h" or "24h")) return Problem("Time format must be 12h or 24h.");
            store.SetSetting("display.timeFormat", request.Format);
            return Results.Ok(new { format = request.Format });
        });

        api.MapPut("/settings/family-auto-lock", (AutoLockRequest request, HomeStore store) =>
        {
            if (ValidateAutoLock(request.Minutes) is { } error) return Problem(error);
            store.SetSetting("family.autoLock", request.Minutes.ToString(System.Globalization.CultureInfo.InvariantCulture));
            return Results.Ok(new { minutes = request.Minutes });
        });

        // ---- display --------------------------------------------------------------------------------

        api.MapGet("/display/brightness", (DisplayService display) => Results.Ok(display.Get()));
        // Normal or cooler: how quickly the processor speeds up.
        api.MapGet("/device/cooling", (CoolingService cooling) => Results.Ok(cooling.Get()));
        api.MapPut("/device/cooling", (CoolingRequest request, CoolingService cooling) =>
            CoolingService.Modes.Contains(request.Mode) ? Results.Ok(cooling.Set(request.Mode)) : Problem("That isn't a choice."));
        api.MapGet("/device/heat", (HeatService heat) => Results.Ok(heat.Get()));
        api.MapPut("/device/heat", (HeatRequest request, HeatService heat) => Results.Ok(heat.Set(request.On)));
        api.MapGet("/device/tasks", (TaskService tasks) => Results.Ok(tasks.List()));
        api.MapPost("/display/sleep", (DisplayService display) => Results.Ok(new { off = display.Sleep() }));
        api.MapPost("/display/wake", (DisplayService display) => Results.Ok(new { on = display.Wake() }));
        // One long poll for the screen: answers (or after 25 s) when the power button, a volume button, a Dot's
        // "show this" or the family's things changed since the counts it last saw. Without them it answers straight away.
        api.MapGet("/changes", async (long? show, long? presses, long? sound, long? data, PowerButtonService button, SoundService volume,
            GrevOS.Agent.Dots.DotsService dots, ChangeFeed changes, IHostApplicationLifetime lifetime, CancellationToken ct) =>
        {
            if (show is { } s && presses is { } p && sound is { } v && data is { } d)
            {
                // It lets go when the agent stops, which otherwise waits for it.
                using var first = CancellationTokenSource.CreateLinkedTokenSource(ct, lifetime.ApplicationStopping);
                var wait = TimeSpan.FromSeconds(25);
                var waits = new Task[]
                {
                    dots.WaitShowAsync(s, wait, first.Token),
                    button.WaitAsync(p, wait, first.Token),
                    volume.WaitAsync(v, first.Token),
                    changes.Data.WaitAsync(d, wait, first.Token),
                };
                try { await Task.WhenAny(waits); }
                finally { first.Cancel(); }
                try { await Task.WhenAll(waits); } catch (OperationCanceledException) { }
                ct.ThrowIfCancellationRequested();
            }
            var shown = show is { } after ? await dots.WaitShowAsync(after, TimeSpan.Zero, ct) : null;
            return Results.Ok(new { show = shown?.Id ?? dots.Shows, shown, presses = button.Presses, sound = volume.Get(), data = changes.Data.Count });
        });

        // Long poll: answers when the power button has been tapped more than `after` times (or after 25 s).
        // Without `after` it answers straight away with the current count.
        api.MapGet("/power/button", async (long? after, PowerButtonService button, CancellationToken ct) =>
            Results.Ok(new { presses = after is { } a ? await button.WaitAsync(a, TimeSpan.FromSeconds(25), ct) : button.Presses }));

        api.MapPut("/display/brightness", (BrightnessRequest request, DisplayService display) =>
        {
            try { return Results.Ok(display.Set(request.Percent)); }
            catch (Exception ex) when (ex is InvalidOperationException or IOException or UnauthorizedAccessException)
            {
                return Problem(ex.Message, StatusCodes.Status503ServiceUnavailable);
            }
        });

        // ---- Wi-Fi ----------------------------------------------------------------------------------

        api.MapGet("/wifi/status", async (WifiService wifi, CancellationToken ct) => Results.Ok(await wifi.GetStatusAsync(ct)));

        api.MapGet("/wifi/networks", async (WifiService wifi, CancellationToken ct) =>
        {
            try { return Results.Ok(await wifi.ScanAsync(ct)); }
            catch (InvalidOperationException ex) { return Problem(ex.Message, StatusCodes.Status503ServiceUnavailable); }
        });

        api.MapPost("/wifi/connect", async (WifiConnectRequest request, WifiService wifi, CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(request.Ssid)) return Problem("Choose a network.");
            try
            {
                await wifi.ConnectAsync(request.Ssid, request.Password, ct);
                return Results.Ok(await wifi.GetStatusAsync(ct, fresh: true));
            }
            catch (InvalidOperationException ex) { return Problem(ex.Message); }
        });

        api.MapPost("/wifi/disconnect", async (WifiService wifi, CancellationToken ct) =>
        {
            try { await wifi.DisconnectAsync(ct); return Results.Ok(await wifi.GetStatusAsync(ct, fresh: true)); }
            catch (InvalidOperationException ex) { return Problem(ex.Message); }
        });

        api.MapPost("/wifi/forget", async (WifiForgetRequest request, WifiService wifi, CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(request.Ssid)) return Problem("Choose a network.");
            try { await wifi.ForgetAsync(request.Ssid, ct); return Results.Ok(await wifi.GetStatusAsync(ct, fresh: true)); }
            catch (InvalidOperationException ex) { return Problem(ex.Message); }
        });

        // ---- weather --------------------------------------------------------------------------------

        api.MapGet("/weather", async (WeatherService weather, CancellationToken ct) =>
            await weather.GetAsync(ct) is { } report ? Results.Ok(report) : Results.NoContent());

        api.MapGet("/places", async (string q, WeatherService weather, CancellationToken ct) =>
        {
            try { return Results.Ok(await weather.SearchPlacesAsync(q, ct)); }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
            {
                return Problem(OnlineProblem.Describe("Place search", ex), StatusCodes.Status503ServiceUnavailable);
            }
        });

        MapCalendarApi(api);
        MapOrganiserApi(api);
        MapUpdateApi(api);
        MapKitchenApi(api);
        MapGrevDadApi(api);
        MapInstallerApi(api);
        MapStoreApi(api);
        MapInventoryApi(api);
        MapAssistantApi(api);
        MapNewsApi(api);
        MapDotsApi(api, options);
        MapRecordsApi(api);
        MapMoneyApi(api);
        MapPollApi(api);
        MapNoteMediaApi(api);
        MapGuestApi(api);
        MapBackupApi(api);
        MapSchoolApi(api);
        MapSmartHomeApi(api);
        MapServerApi(api);
        MapAppearanceApi(api);
        MapPhotoApi(api);
        MapHomeLayoutApi(api);
        MapDeviceApi(api);
        MapRadioApi(api);
        MapTvApi(api);
        MapFilesApi(api);
        MapMealShoppingApi(api);
    }

    private static bool IsAdminApproved(HomeStore store, string? adminGrevId, string? adminPin) =>
        adminGrevId is not null && store.GetMember(adminGrevId) is { IsAdmin: true } && store.VerifyPin(adminGrevId, adminPin);

    private static IResult Problem(string message, int status = StatusCodes.Status400BadRequest) =>
        Results.Json(new { error = message }, statusCode: status);

    private static string? EmptyToNull(string? value) => string.IsNullOrWhiteSpace(value) ? null : value;

    private static string? ValidateName(string? value, string label) =>
        string.IsNullOrWhiteSpace(value) ? $"{label} is needed."
        : value.Trim().Length > 40 ? $"{label} must be 40 characters or fewer."
        : null;

    private static string? ValidateColour(string? value) =>
        value is not null && ColourPattern().IsMatch(value) ? null : "Choose a colour.";

    private static string? ValidatePin(string? value) =>
        string.IsNullOrEmpty(value) || PinPattern().IsMatch(value) ? null
        : value.All(char.IsAsciiDigit) ? "A PIN must be 4, 6 or 8 digits."
        : value.Trim() == value && value.Length is >= 4 and <= 64 ? null
        : "A password must be 4 to 64 characters.";

    private static string? ValidateAutoLock(int minutes) =>
        HomeStore.AutoLockChoices.Contains(minutes) ? null : "Choose how long before the screen locks.";

    [GeneratedRegex("^#[0-9a-fA-F]{6}$")]
    private static partial Regex ColourPattern();

    [GeneratedRegex("^(?:[0-9]{4}|[0-9]{6}|[0-9]{8})$")]
    private static partial Regex PinPattern();
}

public sealed record TravelSetting(bool On);
public sealed record PhoneLink(string? GrevId, string? Mac);
public sealed record BedtimeRequest(bool On, string? Time, bool Dim = true, bool Announce = false);
public sealed record HolidayRequest(bool? Away, string? From, string? To, string? Note);
public sealed record SetupRequest(string? HouseholdName, string? MemberName, string? Colour, string? Pin, Place? Location);
public sealed record BirthdayRequest(string? Birthday);
public sealed record MemberRequest(string? Name, string? Colour, string? Pin, bool IsAdmin, string? AdminGrevId, string? AdminPin, string? Role = null);
public sealed record AdminApproval(string? AdminGrevId, string? AdminPin);
public sealed record UnlockRequest(string? Pin);
public sealed record ProfileRequest(string? Name, string? Colour, int AutoLock);
public sealed record DayOffRequest(DateOnly Day, bool Off);
public sealed record PinRequest(string? Current, string? Pin);
public sealed record AutoLockRequest(int Minutes);
public sealed record BrightnessRequest(int Percent);
public sealed record CoolingRequest(string Mode);
public sealed record HeatRequest(bool On);
public sealed record WifiConnectRequest(string? Ssid, string? Password);
public sealed record WifiForgetRequest(string? Ssid);
public sealed record TimeFormatRequest(string? Format);

/// <summary>What the screen says about itself for the Dots: whether it's on the lock screen.</summary>
public sealed record ScreenReport(bool Locked);
