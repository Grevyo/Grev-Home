using System.Net.Sockets;
using System.Security.Authentication;

namespace GrevOS.Agent.Online;

/// <summary>Turns a failed internet request into a message that says what actually went wrong.</summary>
public static class OnlineProblem
{
    public static string Describe(string what, Exception ex)
    {
        var socket = Find<SocketException>(ex);
        if (ex is TaskCanceledException or TimeoutException)
            return $"{what} timed out. The internet connection may be slow or blocked.";
        if (socket?.SocketErrorCode is SocketError.HostNotFound or SocketError.TryAgain or SocketError.NoData)
            return $"{what} needs the internet: this screen can't look up web addresses (DNS). Check the Wi-Fi network has internet.";
        if (socket?.SocketErrorCode is SocketError.NetworkUnreachable or SocketError.HostUnreachable)
            return $"{what} needs the internet: this screen has no route to the internet.";
        if (socket?.SocketErrorCode is SocketError.ConnectionRefused or SocketError.ConnectionReset or SocketError.TimedOut)
            return $"{what} could not connect ({socket.SocketErrorCode}). Try again in a moment.";
        if (Find<AuthenticationException>(ex) is not null)
            return $"{what} failed: the secure connection was refused. Check the date and time are right.";
        if (ex is HttpRequestException { StatusCode: { } status })
            return $"{what} failed: the service answered {(int)status}. Try again later.";
        return $"{what} needs the internet ({Find<Exception>(ex.InnerException ?? ex)?.Message ?? ex.Message}).";
    }

    private static T? Find<T>(Exception? ex) where T : Exception
    {
        for (var e = ex; e is not null; e = e.InnerException)
            if (e is T match) return match;
        return null;
    }
}
