using GrevOS.Agent.Kitchen;

public static partial class AgentHost
{
    private static void MapKitchenApi(RouteGroupBuilder api)
    {
        api.MapGet("/videos", (VideoService videos) => Results.Ok(videos.GetVideos()));

        api.MapPost("/videos", async (NewVideoRequest request, VideoService videos, CancellationToken ct) =>
        {
            var (video, error) = await videos.AddAsync(request.Link, ct);
            return video is null ? Problem(error!) : Results.Ok(video);
        });

        api.MapDelete("/videos/{id}", (string id, VideoService videos) => videos.Remove(id) ? Results.Ok(new { removed = true }) : Results.NotFound());
    }
}

public sealed record NewVideoRequest(string? Link);
