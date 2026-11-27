using System.Text.Json;

namespace FdeAiYoloLauncher;

public sealed class ProductHealthProbe(HttpClient http)
{
    public async Task<bool> IsBackendHealthyAsync(Uri health, Uri info, CancellationToken token)
    {
        try
        {
            using var healthDoc = await GetJsonAsync(health, token);
            using var infoDoc = await GetJsonAsync(info, token);
            return healthDoc.RootElement.TryGetProperty("status", out var status)
                && status.GetString() == "ok"
                && infoDoc.RootElement.TryGetProperty("name", out var name)
                && name.GetString() == "YoloWebAgentStarter";
        }
        catch { return false; }
    }

    public async Task<bool> IsFrontendHealthyAsync(Uri health, CancellationToken token)
    {
        try
        {
            using var document = await GetJsonAsync(health, token);
            return document.RootElement.TryGetProperty("status", out var status)
                && status.GetString() == "ok"
                && document.RootElement.TryGetProperty("product", out var product)
                && product.GetString() == "fde-ai-yolo-frontend";
        }
        catch { return false; }
    }

    private async Task<JsonDocument> GetJsonAsync(Uri uri, CancellationToken token)
    {
        using var response = await http.GetAsync(uri, token);
        response.EnsureSuccessStatusCode();
        return JsonDocument.Parse(await response.Content.ReadAsStreamAsync(token));
    }
}
