using System.Text;

namespace FdeAiYoloLauncher;

public static class ResilientLog
{
    private static readonly object Gate = new();

    public static void Append(string path, string? line)
    {
        if (line is null) return;
        var text = $"{DateTime.Now:O} {line}{Environment.NewLine}";
        lock (Gate)
        {
            for (var attempt = 0; attempt < 4; attempt++)
            {
                try
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                    using var stream = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
                    using var writer = new StreamWriter(stream, new UTF8Encoding(false));
                    writer.Write(text);
                    return;
                }
                catch (IOException) when (attempt < 3)
                {
                    Thread.Sleep(25 * (attempt + 1));
                }
                catch (IOException)
                {
                    return;
                }
            }
        }
    }
}
