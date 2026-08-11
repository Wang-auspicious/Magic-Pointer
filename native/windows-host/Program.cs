using System.Text;
using System.Text.Json;

using MagicPointer.WindowsHost.Capture;
using MagicPointer.WindowsHost.Protocol;

namespace MagicPointer.WindowsHost;

internal static class Program
{
    public const string HostVersion = "0.2.0";

    private sealed class Options
    {
        public string Backend = "test";
        public string ArtifactRoot = Path.Combine(Directory.GetCurrentDirectory(), "data", "runtime", "frame-leases");
        public long CaptureIntervalMs = 16;
        public long LeaseTtlMs = 60_000;
        public bool ShowVersion;
        public bool SelfTest;
        public int? FreezeBenchRounds;
    }

    public static int Main(string[] args)
    {
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;

        Options options;
        try
        {
            options = ParseArgs(args);
        }
        catch (ArgumentException exc)
        {
            Console.Error.WriteLine(JsonSerializer.Serialize(new
            {
                error = new { code = "invalid_args", message = exc.Message },
            }));
            return 2;
        }

        if (options.ShowVersion)
        {
            Console.WriteLine(JsonSerializer.Serialize(new
            {
                name = "MagicPointer.WindowsHost",
                version = HostVersion,
                protocolReady = true,
            }));
            return 0;
        }

        if (options.SelfTest) { return SelfTest.Run(); }

        if (options.FreezeBenchRounds is int rounds)
        {
            return FreezeBench.Run(rounds, options.ArtifactRoot);
        }

        ICaptureBackend backend = options.Backend switch
        {
            "test" => new TestCaptureBackend(),
            "wgc-window" => new WgcCaptureBackend("wgc-window"),
            "wgc-display" => new WgcCaptureBackend("wgc-display"),
            _ => throw new ArgumentException($"unknown backend: {options.Backend}"),
        };

        var service = new WindowsHostService(
            backend,
            options.ArtifactRoot,
            options.CaptureIntervalMs,
            options.LeaseTtlMs);
        return JsonlServer.Run(service, Console.OpenStandardInput(), Console.OpenStandardOutput());
    }

    private static Options ParseArgs(string[] args)
    {
        var options = new Options();
        for (int index = 0; index < args.Length; index++)
        {
            switch (args[index])
            {
                case "--backend" when index + 1 < args.Length:
                    options.Backend = args[++index];
                    break;
                case "--artifact-root" when index + 1 < args.Length:
                    options.ArtifactRoot = args[++index];
                    break;
                case "--capture-interval-ms" when index + 1 < args.Length:
                    if (!long.TryParse(args[++index], out long interval) || interval < 0)
                    {
                        throw new ArgumentException("--capture-interval-ms must be a non-negative integer");
                    }

                    options.CaptureIntervalMs = interval;
                    break;
                case "--lease-ttl-ms" when index + 1 < args.Length:
                    if (!long.TryParse(args[++index], out long ttl) || ttl <= 0)
                    {
                        throw new ArgumentException("--lease-ttl-ms must be a positive integer");
                    }

                    options.LeaseTtlMs = ttl;
                    break;
                case "--version":
                    options.ShowVersion = true;
                    break;
                case "--selftest":
                    options.SelfTest = true;
                    break;
                case "--freeze-bench" when index + 1 < args.Length:
                    if (!int.TryParse(args[++index], out int benchRounds) || benchRounds <= 0)
                    {
                        throw new ArgumentException("--freeze-bench must be a positive integer");
                    }

                    options.FreezeBenchRounds = benchRounds;
                    break;
                default:
                    throw new ArgumentException($"unknown argument: {args[index]}");
            }
        }

        return options;
    }
}




