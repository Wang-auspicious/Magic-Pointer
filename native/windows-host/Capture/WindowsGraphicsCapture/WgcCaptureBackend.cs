using System.Runtime.InteropServices;
using System.Text.Json;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;

namespace MagicPointer.WindowsHost.Capture;

/// <summary>
/// Clean-room WGC capture backend. Owns one D3D11 device, one capture item
/// and one frame pool while armed; FrameArrived copies pixels to CPU and
/// pushes them into a WgcFrameBuffer; Capture() drains latest-wins.
/// Desktop-only: unit tests exercise WgcFrameBuffer and a fake subclass.
/// </summary>
internal class WgcCaptureBackend : ICaptureBackend
{
    private readonly Func<long> _monotonicMs;
    private readonly Func<long> _utcMs;
    private readonly string _mode; // "wgc-window" or "wgc-display"
    private readonly WgcFrameBuffer _buffer = new();

    private IntPtr _d3dDevicePtr;
    private IntPtr _contextPtr;
    private IDirect3DDevice? _device;
    private GraphicsCaptureItem? _item;
    private Direct3D11CaptureFramePool? _pool;
    private GraphicsCaptureSession? _session;

    public WgcCaptureBackend(string mode, Func<long>? monotonicMs = null, Func<long>? utcMs = null)
    {
        _mode = mode is "wgc-window" or "wgc-display" ? mode : "wgc-window";
        _monotonicMs = monotonicMs ?? WindowsHostService.MonotonicNow;
        _utcMs = utcMs ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
    }

    public string Source => _mode;

    public virtual void Arm(long targetHwnd, int left, int top, int right, int bottom, bool overlayExcluded)
    {
        Disarm();

        try
        {
            EnsureDevice();
            _item = CreateItem(targetHwnd, left, top, right, bottom);
            _item.Closed += OnItemClosed;
            _pool = Direct3D11CaptureFramePool.CreateFreeThreaded(
                _device!, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, _item.Size);
            _pool.FrameArrived += OnFrameArrived;
            _session = _pool.CreateCaptureSession(_item);
            _session.IsCursorCaptureEnabled = false;
            _session.StartCapture();
        }
        catch (Exception exc)
        {
            Disarm();
            throw new InvalidOperationException($"wgc_arm_failed: {exc.Message}", exc);
        }
    }

    public virtual void Disarm()
    {
        if (_session is not null)
        {
            _session.Dispose();
            _session = null;
        }

        if (_pool is not null)
        {
            _pool.FrameArrived -= OnFrameArrived;
            _pool.Dispose();
            _pool = null;
        }

        if (_item is not null)
        {
            _item.Closed -= OnItemClosed;
            _item = null;
        }

        _buffer.Clear();
    }

    public virtual TimedRawFrame? Capture(long sequence, long monotonicMs, long utcMs)
    {
        return _buffer.TryTake();
    }

    private void EnsureDevice()
    {
        if (_device is not null)
        {
            return;
        }

        int hr = WgcInterop.D3D11CreateDevice(
            IntPtr.Zero, 5 /* D3D_DRIVER_TYPE_HARDWARE */, IntPtr.Zero, 0x40 /* BGRA_SUPPORT */,
            IntPtr.Zero, 0, 7, out IntPtr d3dDevice, out _, out IntPtr context);
        if (hr != 0)
        {
            Marshal.ThrowExceptionForHR(hr);
        }

        try
        {
            Guid iidDxgiDevice = WgcInterop.IID_IDXGIDevice;
            hr = Marshal.QueryInterface(d3dDevice, ref iidDxgiDevice, out IntPtr dxgiDevice);
            if (hr != 0)
            {
                Marshal.ThrowExceptionForHR(hr);
            }

            try
            {
                if (WgcInterop.DeviceFactory is null)
                {
                    throw new InvalidOperationException(
                        "wgc_device_interop_unavailable: CreateDirect3D11DeviceFromDXGIDevice not found in any system library");
                }

                hr = WgcInterop.DeviceFactory(dxgiDevice, out IntPtr graphicsDevice);
                if (hr != 0)
                {
                    Marshal.ThrowExceptionForHR(hr);
                }

                _device = WinRT.MarshalInterface<IDirect3DDevice>.FromAbi(graphicsDevice);
            }
            finally
            {
                Marshal.Release(dxgiDevice);
            }
        }
        finally
        {
            _d3dDevicePtr = d3dDevice;
            _contextPtr = context;
        }
    }

    private GraphicsCaptureItem CreateItem(long targetHwnd, int left, int top, int right, int bottom)
    {
        IntPtr factory = WgcInterop.CreateFactoryFor(
            "Windows.Graphics.Capture.GraphicsCaptureItem", WgcInterop.IID_IGraphicsCaptureItemInterop);
        try
        {
            var interop = (WgcInterop.IGraphicsCaptureItemInterop)Marshal.GetTypedObjectForIUnknown(
                factory, typeof(WgcInterop.IGraphicsCaptureItemInterop));
            IntPtr itemPtr;
            Guid iidItem = WgcInterop.IID_GraphicsCaptureItem;
            if (_mode == "wgc-display")
            {
                var rect = new WgcInterop.Win32Rect { Left = left, Top = top, Right = right, Bottom = bottom };
                IntPtr monitor = WgcInterop.MonitorFromRect(ref rect, 2 /* MONITOR_DEFAULTTONEAREST */);
                if (monitor == IntPtr.Zero)
                {
                    throw new InvalidOperationException("no monitor intersects the requested bounds");
                }

                itemPtr = interop.CreateForMonitor(monitor, ref iidItem);
            }
            else
            {
                if (targetHwnd == 0)
                {
                    throw new InvalidOperationException("wgc-window requires a target window handle");
                }

                itemPtr = interop.CreateForWindow(new IntPtr(targetHwnd), ref iidItem);
            }

            return GraphicsCaptureItem.FromAbi(itemPtr);
        }
        finally
        {
            Marshal.Release(factory);
        }
    }

    private void OnFrameArrived(Direct3D11CaptureFramePool sender, object args)
    {
        try
        {
            if (_pool is null)
            {
                return;
            }

            using Direct3D11CaptureFrame frame = _pool.TryGetNextFrame();
            if (frame is null)
            {
                return;
            }

            CopyFrameToBuffer(frame);
        }
        catch (Exception exc)
        {
            Console.Error.WriteLine(
                $"{{\"event\":\"wgc_frame_failed\",\"message\":{JsonSerializer.Serialize(exc.ToString())}}}");
        }
    }

    private void OnItemClosed(GraphicsCaptureItem sender, object args)
    {
        Console.Error.WriteLine("{\"event\":\"wgc_target_closed\"}");
    }

    private void CopyFrameToBuffer(Direct3D11CaptureFrame frame)
    {
        IDirect3DSurface surface = frame.Surface;
        Direct3DSurfaceDescription description = surface.Description;
        if (description.Width <= 0 || description.Height <= 0)
        {
            return;
        }

        // CsWinRT objects intercept raw QI; go through the native object
        // reference instead. Probe which D3D/DXGI interfaces the surface
        // exposes on this OS build (it moved between releases).
        var native = ((WinRT.IWinRTObject)surface).NativeObject;
        var candidates = new[]
        {
            ("ID3D11Texture2D", new Guid("6f15aaf2-d208-4e89-9899-248cb9bb6561")),
            ("ID3D11Texture2D1", new Guid("2892a254-7f65-4d13-a4d1-1c9b1ebce323")),
            ("ID3D11Resource", new Guid("dc8e63f3-d12b-4952-b47b-5e45026a862d")),
            ("IDXGISurface1", new Guid("4ae63092-6327-4c1b-80ae-bfe12ea32b86")),
            ("IDXGISurface", new Guid("cafcb56c-6c4a-4c97-b8f8-6fa6f562d4e4")),
            ("IDirect3DDXGIInterfaceAccess", new Guid("A9B3D012-3DF2-4EE3-B8D1-8695F457D3C1")),
        };
        WinRT.IObjectReference? textureRef = null;
        string? chosen = null;
        foreach ((string name, Guid iid) in candidates)
        {
            try
            {
                textureRef = native.As(iid);
                chosen = name;
                Console.Error.WriteLine($"{{\"event\":\"wgc_surface_iid\",\"name\":\"{name}\"}}");
                break;
            }
            catch (Exception)
            {
                // not supported; try next
            }
        }

        if (textureRef is null || chosen is null)
        {
            throw new InvalidOperationException("wgc_surface_exposes_no_supported_d3d_interface");
        }

        IntPtr texturePtr = textureRef.ThisPtr;
        if (texturePtr == IntPtr.Zero)
        {
            textureRef.Dispose();
            throw new InvalidOperationException("wgc_surface_texture_query returned null");
        }

        try
        {
            var device = (WgcInterop.ID3D11DeviceCom)Marshal.GetObjectForIUnknown(_d3dDevicePtr);
            var context = (WgcInterop.ID3D11DeviceContextCom)Marshal.GetObjectForIUnknown(_contextPtr);

            var stagingDesc = new WgcInterop.D3D11Texture2DDesc
            {
                Width = (uint)description.Width,
                Height = (uint)description.Height,
                MipLevels = 1,
                ArraySize = 1,
                Format = WgcInterop.DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDescCount = 1,
                Usage = WgcInterop.D3D11_USAGE_STAGING,
                CpuAccessFlags = WgcInterop.D3D11_CPU_ACCESS_READ,
            };
            int hr = device.CreateTexture2D(ref stagingDesc, IntPtr.Zero, out IntPtr stagingPtr);
            if (hr != 0)
            {
                Marshal.ThrowExceptionForHR(hr);
            }

            try
            {
                var box = new WgcInterop.D3D11Box
                {
                    Left = 0,
                    Top = 0,
                    Front = 0,
                    Right = (uint)description.Width,
                    Bottom = (uint)description.Height,
                    Back = 1,
                };
                context.CopySubresourceRegion(stagingPtr, 0, 0, 0, 0, ref box, texturePtr, 0);

                var mapped = new WgcInterop.D3D11MappedSubresource();
                hr = context.Map(stagingPtr, 0, WgcInterop.D3D11_MAP_READ, 0, out mapped);
                if (hr != 0)
                {
                    Marshal.ThrowExceptionForHR(hr);
                }

                try
                {
                    int width = (int)description.Width;
                    int height = (int)description.Height;
                    int rowPitch = (int)mapped.RowPitch;
                    var pixels = new byte[rowPitch * height];
                    Marshal.Copy(mapped.Data, pixels, 0, pixels.Length);
                    long mono = _monotonicMs();
                    long utc = _utcMs();
                    _buffer.Push(pixels, width, height, rowPitch, mono, utc);
                }
                finally
                {
                    context.Unmap(stagingPtr, 0);
                }
            }
            finally
            {
                Marshal.Release(stagingPtr);
            }
        }
        finally
        {
            textureRef.Dispose();
        }
    }

    /// <summary>Fake-driven deterministic backend for selftests (no desktop).</summary>
    internal sealed class FakeWgcCaptureBackend : WgcCaptureBackend
    {
        private readonly Queue<TimedRawFrame?> _script = new();
        private readonly object _lock = new();

        public FakeWgcCaptureBackend()
            : base("wgc-window", () => 1000, () => 1_700_000_000_000)
        {
        }

        public bool Armed { get; private set; }

        public override void Arm(long targetHwnd, int left, int top, int right, int bottom, bool overlayExcluded)
        {
            Armed = true;
        }

        public override void Disarm()
        {
            Armed = false;
            base.Disarm();
        }

        public void Enqueue(params TimedRawFrame?[] frames)
        {
            lock (_lock)
            {
                foreach (TimedRawFrame? frame in frames)
                {
                    _script.Enqueue(frame);
                }
            }
        }

        public override TimedRawFrame? Capture(long sequence, long monotonicMs, long utcMs)
        {
            lock (_lock)
            {
                if (_script.Count > 0)
                {
                    return _script.Dequeue();
                }

                return null;
            }
        }
    }
}
