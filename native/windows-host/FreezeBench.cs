using System.Text.Json.Nodes;

using MagicPointer.WindowsHost.Capture;

namespace MagicPointer.WindowsHost;

/// <summary>
/// In-process freeze benchmark against the deterministic test backend with
/// real clocks. Measures the pointerup-to-lease latency (selection + copy)
/// exactly as the protocol would, without subprocess round trips.
/// </summary>
internal static class FreezeBench
{
    public static int Run(int rounds, string artifactRoot)
    {
        var service = new WindowsHostService(
            new TestCaptureBackend(),
            artifactRoot,
            captureIntervalMs: 0,
            leaseTtlMs: 60_000);
        var latencies = new List<double>(rounds);
        int succeeded = 0;
        string? error = null;

        for (int round = 0; round < rounds; round++)
        {
            try
            {
                service.Handle("arm", ArmParams(round));
                service.TickCaptureForTest();
                JsonObject lease = service.Handle("commit", CommitParams(round));
                latencies.Add((double)lease["freezeLatencyMs"]!);
                succeeded++;
            }
            catch (Exception exc)
            {
                error = $"{exc.GetType().Name}: {exc.Message}";
                break;
            }
        }

        service.Handle("shutdown", null);

        double p50 = Percentile(latencies, 0.50);
        double p95 = Percentile(latencies, 0.95);
        double max = latencies.Count > 0 ? latencies.Max() : 0;
        var report = new JsonObject
        {
            ["backend"] = "test",
            ["roundsRequested"] = rounds,
            ["roundsCompleted"] = succeeded,
            ["freezeLatencyMs"] = new JsonObject
            {
                ["p50"] = Math.Round(p50, 3),
                ["p95"] = Math.Round(p95, 3),
                ["max"] = Math.Round(max, 3),
            },
            ["error"] = error,
        };
        Console.WriteLine(report.ToJsonString());
        return error is null && succeeded == rounds ? 0 : 1;
    }

    private static double Percentile(List<double> values, double quantile)
    {
        if (values.Count == 0)
        {
            return 0;
        }

        List<double> sorted = values.OrderBy(value => value).ToList();
        int index = (int)Math.Ceiling(quantile * sorted.Count) - 1;
        return sorted[Math.Max(0, Math.Min(index, sorted.Count - 1))];
    }

    private static JsonObject ArmParams(int round)
    {
        var bounds = new JsonArray();
        bounds.Add(0);
        bounds.Add(0);
        bounds.Add(320);
        bounds.Add(200);
        return new JsonObject
        {
            ["epochId"] = $"bench-{round}",
            ["targetWindow"] = new JsonObject
            {
                ["hwnd"] = 42,
                ["processId"] = 7,
                ["processName"] = "demo.exe",
                ["title"] = "Demo",
            },
            ["surfaceBoundsPx"] = bounds,
            ["displayId"] = "display-1",
            ["scaleFactor"] = 1.0,
            ["overlayExcluded"] = false,
            ["captureIntervalMs"] = 0,
            ["leaseTtlMs"] = 60000,
        };
    }

    private static JsonObject CommitParams(int round)
    {
        var strokes = new JsonArray();
        var points = new JsonArray();
        points.Add(new JsonObject { ["x"] = 0, ["y"] = 0, ["t"] = 0 });
        points.Add(new JsonObject { ["x"] = 10, ["y"] = 10, ["t"] = 20 });
        strokes.Add(new JsonObject { ["points"] = points });
        return new JsonObject
        {
            ["epochId"] = $"bench-{round}",
            ["committedAtUtcMs"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 1000,
            ["gesture"] = new JsonObject
            {
                ["coordinateSpace"] = "physical_screen_pixels",
                ["strokes"] = strokes,
            },
        };
    }
}
