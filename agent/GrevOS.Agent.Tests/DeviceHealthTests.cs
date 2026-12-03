using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.SystemServices;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

public sealed class DeviceHealthTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private void Write(string relative, string text)
    {
        var path = Path.Combine(agent.SysRoot, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, text + "\n");
    }

    [Fact]
    public async Task Health_shows_battery_wear_temperatures_and_how_it_last_stopped()
    {
        // A Surface on its charger with Battery Limit on: held at 50%, "Not charging". Battery holds 3/4 of new.
        Write("sys/class/power_supply/BAT1/type", "Battery");
        Write("sys/class/power_supply/BAT1/capacity", "50");
        Write("sys/class/power_supply/BAT1/status", "Not charging");
        Write("sys/class/power_supply/BAT1/charge_full", "4500000");
        Write("sys/class/power_supply/BAT1/charge_full_design", "6000000");
        Write("sys/class/power_supply/BAT1/cycle_count", "212");
        Write("sys/class/power_supply/ADP1/type", "Mains");
        Write("sys/class/power_supply/ADP1/online", "1");
        Write("sys/class/thermal/thermal_zone0/type", "acpitz");
        Write("sys/class/thermal/thermal_zone0/temp", "41000");
        Write("sys/class/thermal/thermal_zone1/type", "x86_pkg_temp");
        Write("sys/class/thermal/thermal_zone1/temp", "91500");
        Write("sys/class/thermal/thermal_zone2/type", "broken");
        Write("sys/class/thermal/thermal_zone2/temp", "-274000");
        Write("proc/meminfo", "MemTotal:        8000000 kB\nMemFree:  100 kB\nMemAvailable:    2000000 kB");

        var health = agent.Services.GetRequiredService<DeviceHealthService>();
        // The last run lost power (no proper stop), then this one starts.
        health.Beat(keep: true);
        health.Started();

        var json = await agent.Client.GetFromJsonAsync<JsonElement>("/api/system/health");
        var battery = json.GetProperty("battery");
        Assert.Equal(50, battery.GetProperty("percent").GetInt32());
        Assert.True(battery.GetProperty("onCharger").GetBoolean());
        Assert.Equal(75, battery.GetProperty("healthPercent").GetInt32());
        Assert.Equal(212, battery.GetProperty("cycles").GetInt32());
        Assert.Equal(["Board", "Processor"], json.GetProperty("temperatures").EnumerateArray().Select(t => t.GetProperty("name").GetString()).ToList());
        Assert.Equal(91.5, json.GetProperty("processor").GetDouble());
        Assert.Equal(8000000L * 1024, json.GetProperty("memoryTotal").GetInt64());

        var stop = json.GetProperty("stops")[0];
        Assert.False(stop.GetProperty("clean").GetBoolean());
        Assert.Equal(91.5, stop.GetProperty("last").GetProperty("processor").GetDouble());
        var warnings = json.GetProperty("warnings").EnumerateArray().Select(w => w.GetString()!).ToList();
        Assert.Contains(warnings, w => w.StartsWith("The processor is very hot (92°C)"));
        Assert.Contains(warnings, w => w.Contains("didn't shut down properly recently, and it was 92°C just before"));
        Assert.DoesNotContain(warnings, w => w.Contains("battery is worn")); // 75% is fine

        // A proper stop is recorded as one.
        health.Stopping();
        health.Started();
        Assert.True(health.Stops()[0].Clean);
    }
}
