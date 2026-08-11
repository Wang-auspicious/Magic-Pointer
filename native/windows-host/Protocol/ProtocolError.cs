namespace MagicPointer.WindowsHost.Protocol;

/// <summary>A structured protocol failure with a stable machine-readable code.</summary>
internal sealed class ProtocolError : Exception
{
    public ProtocolError(string code, string message)
        : base(message)
    {
        Code = code;
    }

    public string Code { get; }
}
