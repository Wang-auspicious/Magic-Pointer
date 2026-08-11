using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

using MagicPointer.WindowsHost.Capture;

namespace MagicPointer.WindowsHost.Protocol;

/// <summary>
/// Bounded JSONL server over stdio. One JSON object per line, UTF-8, line
/// length capped at 64 KiB, one response per request, flushed immediately.
/// stdout carries protocol only; diagnostics go to stderr.
/// </summary>
internal static class JsonlServer
{
    public const int MaxLineChars = 64 * 1024;

    public static int Run(WindowsHostService service, Stream input, Stream output)
    {
        using var reader = new StreamReader(
            input,
            new UTF8Encoding(false),
            detectEncodingFromByteOrderMarks: false,
            bufferSize: 64 * 1024,
            leaveOpen: true);
        using var writer = new StreamWriter(
            output,
            new UTF8Encoding(false),
            bufferSize: 64 * 1024,
            leaveOpen: true)
        {
            AutoFlush = true,
        };

        while (true)
        {
            string? line = reader.ReadLine();
            if (line is null)
            {
                return 0;
            }

            JsonObject response;
            if (line.Length > MaxLineChars)
            {
                response = ErrorResponse(service, null, "line_too_large", $"request exceeds {MaxLineChars} characters");
            }
            else
            {
                response = Dispatch(service, line);
            }

            writer.WriteLine(response.ToJsonString());
            if (service.Closed)
            {
                return 0;
            }
        }
    }

    private static JsonObject Dispatch(WindowsHostService service, string line)
    {
        JsonNode? parsed;
        try
        {
            parsed = JsonNode.Parse(line);
        }
        catch (JsonException)
        {
            return ErrorResponse(service, null, "invalid_json", "line is not valid JSON");
        }

        if (parsed is not JsonObject request
            || request["method"] is not JsonValue methodValue
            || methodValue.GetValue<string>() is not { } methodName)
        {
            return ErrorResponse(service, null, "invalid_json", "request must be an object with a string method");
        }

        JsonNode? id = request["id"]?.DeepClone();
        JsonObject? parameters = request["params"] as JsonObject;
        try
        {
            JsonObject result = service.Handle(methodName, parameters);
            return new JsonObject
            {
                ["id"] = id ?? JsonValue.Create((string?)null),
                ["hostInstanceId"] = service.HostInstanceId,
                ["hostGeneration"] = service.HostGeneration,
                ["result"] = result,
            };
        }
        catch (ProtocolError exc)
        {
            return ErrorResponse(service, id, exc.Code, exc.Message);
        }
        catch (Exception exc)
        {
            return ErrorResponse(service, id, "internal_error", $"{exc.GetType().Name}: {exc.Message}");
        }
    }

    private static JsonObject ErrorResponse(
        WindowsHostService service,
        JsonNode? id,
        string code,
        string message) => new()
        {
            ["id"] = id ?? JsonValue.Create((string?)null),
            ["hostInstanceId"] = service.HostInstanceId,
            ["hostGeneration"] = service.HostGeneration,
            ["error"] = new JsonObject { ["code"] = code, ["message"] = message },
        };
}
