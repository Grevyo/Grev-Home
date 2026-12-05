using System.Collections.Concurrent;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;

namespace GrevOS.Agent.Photos;

/// <summary>
/// Makes family photos and videos easy for the tablet to show, once, and keeps the result: videos Chromium can't play
/// (iPhone HEVC) become H.264, on the graphics chip when it can, and big photos become screen-sized. Kept in
/// &lt;data&gt;/cache, at most <see cref="Most"/> bytes; the copies used least recently go first. Only the authorised media
/// bytes reach FFmpeg.
/// </summary>
internal static class CompatibleVideo
{
    public const long Most = 2L * 1024 * 1024 * 1024;
    private const long MaxInput = 512L * 1024 * 1024;
    private static readonly SemaphoreSlim Slots = new(2);
    private static readonly ConcurrentDictionary<string, SemaphoreSlim> Making = new();

    /// <summary>A video Chromium can play. <paramref name="key"/> names the original (and changes when it does).</summary>
    public static Task Send(AgentOptions options, string key, Func<CancellationToken, Task<Stream?>> open, HttpContext http, CancellationToken ct) =>
        SendMade(options, "video", key, ".mp4", "video/mp4", open, http, ct, (input, output) => [
            // The graphics chip decodes, shrinks and encodes; the agent is in the render group (grevos-agent postinst).
            ["-hwaccel", "vaapi", "-hwaccel_device", "/dev/dri/renderD128", "-hwaccel_output_format", "vaapi", "-i", input,
                "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale_vaapi=w=min(1280\\,iw):h=-2:format=nv12", "-c:v", "h264_vaapi",
                "-c:a", "aac", "-movflags", "+faststart", "-f", "mp4", output],
            // Without it, the processor.
            ["-threads", "2", "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale=w=min(1280\\,iw):h=-2,format=yuv420p",
                "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-c:a", "aac", "-movflags", "+faststart", "-f", "mp4", output],
        ]);

    /// <summary>A photo no bigger than the screen (2736 by 1824), turned the right way up.</summary>
    public static Task SendScreenSized(AgentOptions options, string key, Func<CancellationToken, Task<Stream?>> open, HttpContext http, CancellationToken ct) =>
        SendMade(options, "photo", key, ".jpg", "image/jpeg", open, http, ct, (input, output) => [
            ["-i", input, "-vf", "scale=w=min(2736\\,iw):h=min(1824\\,ih):force_original_aspect_ratio=decrease", "-frames:v", "1", "-q:v", "3", "-f", "image2", output],
        ]);

    private static async Task SendMade(AgentOptions options, string kind, string key, string extension, string type,
        Func<CancellationToken, Task<Stream?>> open, HttpContext http, CancellationToken ct, Func<string, string, string[][]> ways)
    {
        var folder = Path.Combine(options.DataDirectory, "cache", kind);
        var made = Path.Combine(folder, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key)))[..32] + extension);
        var gate = Making.GetOrAdd(made, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            if (!File.Exists(made))
            {
                // Waits for a turn, but not for ever: two at a time, so the tablet stays usable.
                if (!await Slots.WaitAsync(TimeSpan.FromSeconds(30), ct)) { http.Response.StatusCode = 503; return; }
                try
                {
                    var status = await MakeAsync(folder, made, open, ways, ct);
                    if (status != 0) { http.Response.StatusCode = status; return; }
                }
                finally { Slots.Release(); }
                Trim(Path.Combine(options.DataDirectory, "cache"));
            }
            else File.SetLastWriteTimeUtc(made, DateTime.UtcNow); // used: kept longest
        }
        finally { gate.Release(); }
        http.Response.Headers.CacheControl = "private, max-age=86400";
        await Results.File(made, type, enableRangeProcessing: true).ExecuteAsync(http);
    }

    /// <returns>0 when it's made, or the status to answer with.</returns>
    private static async Task<int> MakeAsync(string folder, string made, Func<CancellationToken, Task<Stream?>> open, Func<string, string, string[][]> ways, CancellationToken ct)
    {
        Directory.CreateDirectory(folder);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromMinutes(30));
        var token = deadline.Token;
        var input = Path.Combine(folder, Path.GetRandomFileName() + ".in");
        var output = Path.Combine(folder, Path.GetRandomFileName() + ".part" + Path.GetExtension(made));
        try
        {
            // A seekable input also works for phone MOVs whose index is at the end.
            await using (var source = await open(token))
            {
                if (source is null) return 404;
                var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write, Options = FileOptions.Asynchronous };
                if (OperatingSystem.IsLinux()) options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
                await using var file = new FileStream(input, options);
                var buffer = new byte[81920];
                int n;
                while ((n = await source.ReadAsync(buffer, token)) > 0)
                {
                    if (file.Length + n > MaxInput) return 413;
                    await file.WriteAsync(buffer.AsMemory(0, n), token);
                }
            }
            foreach (var way in ways(input, output))
            {
                // At the lowest priority for the processor and the disk, so the screen always comes first.
                var start = new ProcessStartInfo("/usr/bin/nice") { UseShellExecute = false, RedirectStandardError = true };
                foreach (var arg in new[] { "-n", "19", "/usr/bin/ionice", "-c", "3", "/usr/bin/ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-protocol_whitelist", "file" }.Concat(way)) start.ArgumentList.Add(arg);
                using var process = Process.Start(start)!;
                try
                {
                    _ = process.StandardError.ReadToEndAsync(token);
                    await process.WaitForExitAsync(token);
                }
                finally { if (!process.HasExited) process.Kill(); }
                if (process.ExitCode == 0 && File.Exists(output) && new FileInfo(output).Length > 0)
                {
                    File.Move(output, made, overwrite: true);
                    return 0;
                }
                File.Delete(output);
            }
            return 415;
        }
        finally
        {
            File.Delete(input);
            File.Delete(output);
        }
    }

    /// <summary>Keeps the cache under <see cref="Most"/>, deleting the copies used least recently.</summary>
    internal static void Trim(string cache, long most = Most)
    {
        if (!Directory.Exists(cache)) return;
        var files = new DirectoryInfo(cache).EnumerateFiles("*", SearchOption.AllDirectories)
            .Where(f => !f.Name.Contains(".part") && !f.Name.EndsWith(".in", StringComparison.Ordinal))
            .OrderByDescending(f => f.LastWriteTimeUtc).ToList();
        long total = 0;
        foreach (var file in files)
        {
            total += file.Length;
            if (total > most) { try { file.Delete(); } catch (IOException) { } }
        }
    }
}
