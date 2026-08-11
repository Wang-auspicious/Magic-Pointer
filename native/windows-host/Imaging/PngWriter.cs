using System.IO.Compression;

namespace MagicPointer.WindowsHost.Imaging;

/// <summary>
/// Minimal dependency-free PNG encoder for BGRA8 frames. Produces RGBA
/// (color type 6) PNGs with filter type 0 rows and zlib-compressed IDAT.
/// The caller is responsible for atomic publication (write temp, then move).
/// </summary>
internal static class PngWriter
{
    private static readonly uint[] CrcTable = BuildCrcTable();
    private static readonly byte[] Signature = { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A };

    public static void EncodeBgra8(string path, byte[] bgra, int width, int height, int rowPitch)
    {
        if (width <= 0 || height <= 0)
        {
            throw new ArgumentException("PNG dimensions must be positive");
        }

        if (rowPitch < width * 4)
        {
            throw new ArgumentException("rowPitch must hold one full BGRA8 row");
        }

        if (bgra.Length < rowPitch * height)
        {
            throw new ArgumentException("BGRA buffer is smaller than the declared surface");
        }

        using var output = new MemoryStream();
        output.Write(Signature);

        var header = new byte[13];
        WriteUInt32(header, 0, (uint)width);
        WriteUInt32(header, 4, (uint)height);
        header[8] = 8;  // bit depth
        header[9] = 6;  // color type: RGBA
        header[10] = 0; // compression
        header[11] = 0; // filter
        header[12] = 0; // interlace
        WriteChunk(output, "IHDR"u8, header);

        var rawRow = new byte[1 + width * 4];
        using var compressed = new MemoryStream();
        using (var zlib = new ZLibStream(compressed, CompressionLevel.Optimal, leaveOpen: true))
        {
            for (int y = 0; y < height; y++)
            {
                rawRow[0] = 0; // filter: None
                int rowOffset = y * rowPitch;
                for (int x = 0; x < width; x++)
                {
                    int source = rowOffset + x * 4;
                    int target = 1 + x * 4;
                    rawRow[target] = bgra[source + 2];     // R
                    rawRow[target + 1] = bgra[source + 1]; // G
                    rawRow[target + 2] = bgra[source];     // B
                    rawRow[target + 3] = bgra[source + 3]; // A
                }

                zlib.Write(rawRow);
            }
        }

        WriteChunk(output, "IDAT"u8, compressed.ToArray());
        WriteChunk(output, "IEND"u8, Array.Empty<byte>());
        File.WriteAllBytes(path, output.ToArray());
    }

    private static void WriteChunk(Stream output, ReadOnlySpan<byte> type, byte[] data)
    {
        WriteUInt32(output, (uint)data.Length);
        output.Write(type);
        output.Write(data);

        var crcInput = new byte[type.Length + data.Length];
        type.CopyTo(crcInput);
        data.CopyTo(crcInput, type.Length);
        WriteUInt32(output, Crc32(crcInput));
    }

    private static void WriteUInt32(Stream output, uint value)
    {
        output.WriteByte((byte)(value >> 24));
        output.WriteByte((byte)(value >> 16));
        output.WriteByte((byte)(value >> 8));
        output.WriteByte((byte)value);
    }

    private static void WriteUInt32(byte[] target, int offset, uint value)
    {
        target[offset] = (byte)(value >> 24);
        target[offset + 1] = (byte)(value >> 16);
        target[offset + 2] = (byte)(value >> 8);
        target[offset + 3] = (byte)value;
    }

    private static uint[] BuildCrcTable()
    {
        var table = new uint[256];
        for (uint index = 0; index < 256; index++)
        {
            uint value = index;
            for (int bit = 0; bit < 8; bit++)
            {
                value = (value & 1) != 0 ? 0xEDB88320U ^ (value >> 1) : value >> 1;
            }

            table[index] = value;
        }

        return table;
    }

    private static uint Crc32(ReadOnlySpan<byte> data)
    {
        uint crc = 0xFFFFFFFFU;
        foreach (byte item in data)
        {
            crc = CrcTable[(crc ^ item) & 0xFF] ^ (crc >> 8);
        }

        return crc ^ 0xFFFFFFFFU;
    }
}
