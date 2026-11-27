using System.Net;
using System.Text;
using FdeAiYoloLauncher;
using Xunit;

namespace FdeAiYoloLauncher.Tests;

public sealed class ProductHealthProbeTests
{
    [Fact]
    public async Task AcceptsOnlyExpectedProductIdentity()
    {
        using var server = new TinyServer(
            ("/api/system/health", "{\"status\":\"ok\"}"),
            ("/api/system/info", "{\"name\":\"YoloWebAgentStarter\"}"),
            ("/__health", "{\"status\":\"ok\",\"product\":\"fde-ai-yolo-frontend\"}"));
        using var http = new HttpClient();
        var probe = new ProductHealthProbe(http);

        Assert.True(await probe.IsBackendHealthyAsync(
            new Uri(server.BaseUri, "/api/system/health"),
            new Uri(server.BaseUri, "/api/system/info"), CancellationToken.None));
        Assert.True(await probe.IsFrontendHealthyAsync(
            new Uri(server.BaseUri, "/__health"), CancellationToken.None));
    }

    [Fact]
    public async Task RejectsForeignServiceOnExpectedPort()
    {
        using var server = new TinyServer(
            ("/api/system/health", "{\"status\":\"ok\"}"),
            ("/api/system/info", "{\"name\":\"AnotherApp\"}"),
            ("/__health", "{\"status\":\"ok\",\"product\":\"other\"}"));
        using var http = new HttpClient();
        var probe = new ProductHealthProbe(http);

        Assert.False(await probe.IsBackendHealthyAsync(
            new Uri(server.BaseUri, "/api/system/health"),
            new Uri(server.BaseUri, "/api/system/info"), CancellationToken.None));
        Assert.False(await probe.IsFrontendHealthyAsync(
            new Uri(server.BaseUri, "/__health"), CancellationToken.None));
    }

    private sealed class TinyServer : IDisposable
    {
        private readonly HttpListener listener = new();
        private readonly Dictionary<string, string> responses;
        private readonly Task loop;

        public TinyServer(params (string Path, string Body)[] responses)
        {
            this.responses = responses.ToDictionary(item => item.Path, item => item.Body);
            var port = GetFreePort();
            BaseUri = new Uri($"http://127.0.0.1:{port}/");
            listener.Prefixes.Add(BaseUri.ToString());
            listener.Start();
            loop = Task.Run(RunAsync);
        }

        public Uri BaseUri { get; }

        private async Task RunAsync()
        {
            while (listener.IsListening)
            {
                try
                {
                    var context = await listener.GetContextAsync();
                    if (!responses.TryGetValue(context.Request.Url!.AbsolutePath, out var body))
                    {
                        context.Response.StatusCode = 404;
                    }
                    else
                    {
                        var bytes = Encoding.UTF8.GetBytes(body);
                        context.Response.ContentType = "application/json";
                        context.Response.ContentLength64 = bytes.Length;
                        await context.Response.OutputStream.WriteAsync(bytes);
                    }
                    context.Response.Close();
                }
                catch when (!listener.IsListening) { }
            }
        }

        private static int GetFreePort()
        {
            var socket = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
            socket.Start();
            var port = ((IPEndPoint)socket.LocalEndpoint).Port;
            socket.Stop();
            return port;
        }

        public void Dispose()
        {
            listener.Close();
            try { loop.Wait(TimeSpan.FromSeconds(2)); } catch { }
        }
    }
}
