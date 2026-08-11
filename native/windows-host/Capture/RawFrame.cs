namespace MagicPointer.WindowsHost.Capture;

/// <summary>One capture backend result. Pixel data is BGRA8, row-major, row-padded.</summary>
internal sealed class RawFrame
{
    public RawFrame(byte[] bgra, int width, int height, int rowPitch)
    {
        Bgra = bgra;
        Width = width;
        Height = height;
        RowPitch = rowPitch;
    }

    public byte[] Bgra { get; }

    public int Width { get; }

    public int Height { get; }

    public int RowPitch { get; }
}
