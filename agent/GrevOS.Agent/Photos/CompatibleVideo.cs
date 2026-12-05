using System.Diagnostics;

namespace GrevOS.Agent.Photos;

/// <summary>Decode an incompatible family video into a Chromium-friendly stream. Only the authorised media bytes reach FFmpeg.</summary>
internal static class CompatibleVideo
{
    private static readonly SemaphoreSlim Slots = new(2);
    private const long MaxInput = 512L * 1024 * 1024;

    public static async Task Send(Stream input, HttpContext http, CancellationToken ct)
    {
        if (!await Slots.WaitAsync(0, ct)) { http.Response.StatusCode = 503; return; }
        try
        {
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
            deadline.CancelAfter(TimeSpan.FromHours(2));
            var token = deadline.Token;
            // A seekable input also works for phone MOVs whose index is at the end.
            var path = Path.Combine(Path.GetTempPath(), Path.GetRandomFileName());
            var options = new FileStreamOptions {
                Mode = FileMode.CreateNew, Access = FileAccess.ReadWrite, Share = FileShare.Read,
                Options = FileOptions.Asynchronous | FileOptions.DeleteOnClose
            };
            if (OperatingSystem.IsLinux()) options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
            await using var file = new FileStream(path, options);
            var buffer = new byte[81920];
            int n;
            while ((n = await input.ReadAsync(buffer, token)) > 0)
            {
                if (file.Length + n > MaxInput) { http.Response.StatusCode = 413; return; }
                await file.WriteAsync(buffer.AsMemory(0, n), token);
            }
            await file.FlushAsync(token);
            var start = new ProcessStartInfo("/usr/bin/ffmpeg") { RedirectStandardOutput = true, UseShellExecute = false };
            foreach (var arg in new[] { "-nostdin", "-loglevel", "error", "-protocol_whitelist", "file",
                "-format_whitelist", "mov,matroska,webm,ogg", "-threads", "2", "-i", path,
                "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale=w='min(1280,iw)':h=-2,format=yuv420p",
                "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2", "-c:a", "aac",
                "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-g", "30", "-f", "mp4", "pipe:1" })
                start.ArgumentList.Add(arg);
            using var process = Process.Start(start)!;
            try
            {
                http.Response.ContentType = "video/mp4";
                http.Response.Headers.CacheControl = "no-store";
                await process.StandardOutput.BaseStream.CopyToAsync(http.Response.Body, token);
                await process.WaitForExitAsync(token);
                if (process.ExitCode != 0 && !http.Response.HasStarted) http.Response.StatusCode = 415;
            }
            finally { if (!process.HasExited) process.Kill(); }
        }
        finally { Slots.Release(); }
    }
}
