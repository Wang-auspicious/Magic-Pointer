using System.Text.Json;

namespace MagicPointer.WindowsHost;

internal static class Program
{
    private const string HostVersion = "0.1.0";

    public static int Main(string[] args)
    {
        Console.InputEncoding = System.Text.Encoding.UTF8;
        Console.OutputEncoding = System.Text.Encoding.UTF8;

        if (args.Length == 1 && args[0] == "--version")
        {
            Console.WriteLine(JsonSerializer.Serialize(new
            {
                name = "MagicPointer.WindowsHost",
                version = HostVersion,
                protocolReady = false,
            }));
            return 0;
        }

        Console.Error.WriteLine(JsonSerializer.Serialize(new
        {
            error = new
            {
                code = "windows_host_not_ready",
                message = "The pinned native host toolchain is ready; the JSONL protocol is implemented in the next task.",
            },
        }));
        return 2;
    }
}
