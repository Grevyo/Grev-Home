using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.SystemServices;

namespace GrevOS.Agent.Tests;

public sealed class InstallerTests : IAsyncLifetime
{
    private readonly AgentFixture _agent = new();
    private HttpClient Client => _agent.Client;
    private string RunDirectory => Path.Combine(_agent.SysRoot, "run", "grevos-install");

    // The installer USB stick (sda, mounted at /run/live/medium), the Surface's NVMe drive, and a small SD card.
    private const string Lsblk = """
        {"blockdevices":[
          {"name":"sda","path":"/dev/sda","size":31914983424,"model":"SanDisk 3.2Gen1","tran":"usb","rm":true,"ro":false,"type":"disk","mountpoints":[null],
           "children":[{"name":"sda1","path":"/dev/sda1","size":31914983424,"model":null,"tran":null,"rm":true,"ro":false,"type":"part","mountpoints":["/run/live/medium"]}]},
          {"name":"nvme0n1","path":"/dev/nvme0n1","size":256060514304,"model":"KBG40ZPZ256G TOSHIBA MEMORY ","tran":"nvme","rm":false,"ro":false,"type":"disk","mountpoints":[null],
           "children":[{"name":"nvme0n1p1","path":"/dev/nvme0n1p1","size":272629760,"type":"part","mountpoints":[null]}]},
          {"name":"mmcblk0","path":"/dev/mmcblk0","size":8053063680,"model":null,"tran":null,"rm":true,"ro":false,"type":"disk","mountpoints":[null]},
          {"name":"loop0","path":"/dev/loop0","size":900000000,"type":"loop","ro":true,"mountpoints":["/run/live/rootfs/filesystem.squashfs"]}
        ]}
        """;

    public async Task InitializeAsync()
    {
        await _agent.InitializeAsync();
        _agent.Commands.Respond = args => args.Count > 0 && args[0] == "--json"
            ? new CommandResult(0, Lsblk, "")
            : new CommandResult(0, "", "");
    }

    public Task DisposeAsync() => _agent.DisposeAsync();

    private void BootFromInstaller()
    {
        Directory.CreateDirectory(Path.Combine(_agent.SysRoot, "proc"));
        File.WriteAllText(Path.Combine(_agent.SysRoot, "proc", "cmdline"), "BOOT_IMAGE=/live/vmlinuz boot=live quiet splash grevos.installer\n");
    }

    [Fact]
    public async Task An_installed_system_is_not_the_installer()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        Assert.False(status.GetProperty("installer").GetBoolean());
        var info = await Client.GetFromJsonAsync<JsonElement>("/api/installer");
        Assert.False(info.GetProperty("active").GetBoolean());
        var start = await Client.PostAsJsonAsync("/api/installer/start", new { disk = "/dev/nvme0n1" });
        Assert.Equal(HttpStatusCode.BadRequest, start.StatusCode);
        Assert.DoesNotContain(_agent.Commands.Calls, c => c.Contains("grevos-install.service") || c.Contains("reboot"));
    }

    [Fact]
    public async Task Offers_the_internal_drive_and_never_the_usb_stick()
    {
        BootFromInstaller();
        Assert.True((await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("installer").GetBoolean());
        var info = await Client.GetFromJsonAsync<JsonElement>("/api/installer");
        Assert.True(info.GetProperty("active").GetBoolean());
        var disks = info.GetProperty("disks").EnumerateArray().Select(d => d.GetProperty("path").GetString()).ToList();
        Assert.Equal(["/dev/nvme0n1"], disks); // not the USB stick it started from, not the 8 GB card, not loop devices
        Assert.Equal("/dev/nvme0n1", info.GetProperty("recommendedDisk").GetString());
        Assert.Equal("KBG40ZPZ256G TOSHIBA MEMORY", info.GetProperty("disks")[0].GetProperty("model").GetString());
    }

    [Fact]
    public async Task Starts_the_install_with_the_chosen_disk()
    {
        BootFromInstaller();
        var refused = await Client.PostAsJsonAsync("/api/installer/start", new { disk = "/dev/sda" });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        var shortPassword = await Client.PostAsJsonAsync("/api/installer/start", new { disk = "/dev/nvme0n1", password = "abc" });
        Assert.Equal(HttpStatusCode.BadRequest, shortPassword.StatusCode);

        var started = await Client.PostAsJsonAsync("/api/installer/start", new { disk = "/dev/nvme0n1", password = "kitchen-screen" });
        Assert.Equal(HttpStatusCode.Accepted, started.StatusCode);
        var request = JsonDocument.Parse(File.ReadAllText(Path.Combine(RunDirectory, InstallerService.RequestFile))).RootElement;
        Assert.Equal("/dev/nvme0n1", request.GetProperty("disk").GetString());
        Assert.Equal("kitchen-screen", request.GetProperty("password").GetString());
        Assert.Contains(_agent.Commands.Calls, c => c.SequenceEqual(["start", "--no-block", "grevos-install.service"]));
    }

    [Fact]
    public async Task Reports_progress_and_refuses_a_second_start()
    {
        BootFromInstaller();
        Directory.CreateDirectory(RunDirectory);
        File.WriteAllText(Path.Combine(RunDirectory, InstallerService.StatusFile),
            """{"state":"copying","message":"Copying GrevOS","percent":42,"time":"2026-12-02T20:00:00Z"}""");
        var info = await Client.GetFromJsonAsync<JsonElement>("/api/installer");
        Assert.True(info.GetProperty("busy").GetBoolean());
        Assert.Equal(42, info.GetProperty("status").GetProperty("percent").GetInt32());
        var again = await Client.PostAsJsonAsync("/api/installer/start", new { disk = "/dev/nvme0n1" });
        Assert.Equal(HttpStatusCode.BadRequest, again.StatusCode);
    }

    [Fact]
    public async Task Restart_and_turn_off_only_on_the_installer()
    {
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Client.PostAsJsonAsync("/api/installer/restart", new { })).StatusCode);
        BootFromInstaller();
        Assert.Equal(HttpStatusCode.OK, (await Client.PostAsJsonAsync("/api/installer/restart", new { })).StatusCode);
        Assert.Contains(_agent.Commands.Calls, c => c.SequenceEqual(["reboot"]));
    }
}
