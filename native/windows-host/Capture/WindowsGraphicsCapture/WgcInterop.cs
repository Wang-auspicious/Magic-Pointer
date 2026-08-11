using System.Runtime.InteropServices;

namespace MagicPointer.WindowsHost.Capture;

/// <summary>
/// Clean-room COM/WinRT interop for Windows Graphics Capture. No packages.
/// </summary>
internal static class WgcInterop
{
    // IGraphicsCaptureItemInterop (Windows SDK)
    [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IGraphicsCaptureItemInterop
    {
        IntPtr CreateForWindow([In] IntPtr hwnd, [In] ref Guid riid);

        IntPtr CreateForMonitor([In] IntPtr hmonitor, [In] ref Guid riid);
    }

    // IDirect3DDXGIInterfaceAccess (Windows.Graphics.DirectX.Direct3D11)
    [ComImport, Guid("A9B3D012-3DF2-4EE3-B8D1-8695F457D3C1")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IDirect3DDXGIInterfaceAccess
    {
        int GetInterface([In] ref Guid iid, out IntPtr p);
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct D3D11Texture2DDesc
    {
        public uint Width;
        public uint Height;
        public uint MipLevels;
        public uint ArraySize;
        public uint Format; // DXGI_FORMAT
        public uint SampleDescCount;
        public uint SampleDescQuality;
        public uint Usage; // D3D11_USAGE
        public uint BindFlags;
        public uint CpuAccessFlags;
        public uint MiscFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct D3D11Box
    {
        public uint Left;
        public uint Top;
        public uint Front;
        public uint Right;
        public uint Bottom;
        public uint Back;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct D3D11MappedSubresource
    {
        public IntPtr Data;
        public uint RowPitch;
        public uint DepthPitch;
    }

    // ID3D11Texture2D (only the slots after IUnknown; used as a QI target only)
    [ComImport, Guid("6f15aaf2-d208-4e89-9899-248cb9bb6561")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface ID3D11Texture2DCom
    {
        void GetDesc(out D3D11Texture2DDesc desc);

        void GetType(out uint resourceDimension);

        void GetEvictionPriority(out uint priority);

        void SetEvictionPriority(uint priority);
    }

    // ID3D11Device: IUnknown(3) + ID3D11DeviceChild(4) + 40 methods.
    // Only CreateTexture2D / GetImmediateContext / GetDeviceRemovedReason matter;
    // earlier slots must exist for positional ABI mapping.
    [ComImport, Guid("db6f6ddb-ac77-4e88-8253-819df9bbf140")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface ID3D11DeviceCom
    {
        void GetDevice(out IntPtr device);

        void GetPrivateData();

        void SetPrivateData();

        void SetPrivateDataInterface();

        void CreateBuffer();

        void CreateTexture1D();

        int CreateTexture2D([In] ref D3D11Texture2DDesc desc, IntPtr initialData, out IntPtr texture);

        void CreateTexture3D();

        void CreateShaderResourceView();

        void CreateUnorderedAccessView();

        void CreateRenderTargetView();

        void CreateDepthStencilView();

        void CreateInputLayout();

        void CreateVertexShader();

        void CreateGeometryShader();

        void CreateGeometryShaderWithStreamOutput();

        void CreatePixelShader();

        void CreateHullShader();

        void CreateDomainShader();

        void CreateComputeShader();

        void CreateClassLinkage();

        void CreateBlendState();

        void CreateDepthStencilState();

        void CreateRasterizerState();

        void CreateSamplerState();

        void CreateQuery();

        void CreatePredicate();

        void CreateCounter();

        void CreateDeferredContext();

        void OpenSharedResource();

        void CheckFormatSupport();

        void CheckMultisampleQualityLevels();

        void CheckCounterInfo();

        void CheckCounter();

        void CheckFeatureSupport();

        void GetPrivateDataChildSlot();

        void SetPrivateDataChildSlot();

        void SetPrivateDataInterfaceChildSlot();

        void GetFeatureLevel();

        void GetCreationFlags();

        int GetDeviceRemovedReason();

        int GetImmediateContext(out IntPtr immediateContext);

        void SetExceptionMode();

        void GetExceptionMode();
    }

    // ID3D11DeviceContext: IUnknown(3) + ID3D11DeviceChild(4) + 100+ methods.
    // Only Map/Unmap/CopySubresourceRegion are used; earlier slots are placeholders.
    [ComImport, Guid("c1bfad61-6eb1-4efa-ba10-6ad6f6d3c9fb")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface ID3D11DeviceContextCom
    {
        void GetDevice(out IntPtr device);

        void GetPrivateData();

        void SetPrivateData();

        void SetPrivateDataInterface();

        void VSSetConstantBuffers();

        void PSSetShaderResources();

        void PSSetShader();

        void PSSetSamplers();

        void VSSetShader();

        void DrawIndexed();

        void Draw();

        int Map(IntPtr resource, uint subresource, uint mapType, uint mapFlags, out D3D11MappedSubresource mapped);

        void Unmap(IntPtr resource, uint subresource);

        void PSSetConstantBuffers();

        void IASetInputLayout();

        void IASetVertexBuffers();

        void IASetIndexBuffer();

        void DrawIndexedInstanced();

        void DrawInstanced();

        void GSSetConstantBuffers();

        void GSSetShader();

        void IASetPrimitiveTopology();

        void VSSetShaderResources();

        void VSSetSamplers();

        void Begin();

        void End();

        void GetData();

        void SetPredication();

        void GSSetShaderResources();

        void GSSetSamplers();

        void OMSetRenderTargets();

        void OMSetRenderTargetsAndUnorderedAccessViews();

        void OMSetBlendState();

        void OMSetDepthStencilState();

        void SOSetTargets();

        void DrawAuto();

        void DrawIndexedInstancedIndirect();

        void DrawInstancedIndirect();

        void Dispatch();

        void DispatchIndirect();

        void RSSetState();

        void RSSetViewports();

        void RSSetScissorRects();

        void CopySubresourceRegion(
            IntPtr destination, uint destinationSubresource, uint destinationX, uint destinationY, uint destinationZ,
            [In] ref D3D11Box sourceBox, IntPtr source, uint sourceSubresource);

        void CopyResource();

        void UpdateSubresource();

        void CopyStructureCount();

        void ClearRenderTargetView();

        void ClearUnorderedAccessViewUint();

        void ClearUnorderedAccessViewFloat();

        void ClearDepthStencilView();

        void GenerateMips();

        void SetResourceMinLOD();

        void ResolveSubresource();

        void ExecuteCommandList();

        void HSSetShaderResources();

        void HSSetShader();

        void HSSetSamplers();

        void HSSetConstantBuffers();

        void DSSetShaderResources();

        void DSSetShader();

        void DSSetSamplers();

        void DSSetConstantBuffers();

        void CSSetShaderResources();

        void CSSetUnorderedAccessViews();

        void CSSetShader();

        void CSSetSamplers();

        void CSSetConstantBuffers();
    }

    [DllImport("d3d11.dll", SetLastError = true)]
    public static extern int D3D11CreateDevice(
        IntPtr adapter, uint driverType, IntPtr software, uint flags,
        IntPtr featureLevels, uint featureLevelCount, uint sdkVersion,
        out IntPtr device, out uint featureLevel, out IntPtr immediateContext);

    public delegate int CreateDirect3DDeviceFromDxgiDevice(IntPtr dxgiDevice, out IntPtr graphicsDevice);

    /// <summary>
    /// The device-wrap export moved between OS builds (d3d11.dll on current
    /// builds, windows.graphics.directx.dll on older ones). Probe each in order.
    /// </summary>
    public static readonly CreateDirect3DDeviceFromDxgiDevice? DeviceFactory = LoadDeviceFactory();

    private static CreateDirect3DDeviceFromDxgiDevice? LoadDeviceFactory()
    {
        foreach (string library in new[] { "d3d11.dll", "windows.graphics.directx.dll", "Windows.Graphics.dll" })
        {
            try
            {
                IntPtr handle = NativeLibrary.Load(library);
                if (NativeLibrary.TryGetExport(handle, "CreateDirect3D11DeviceFromDXGIDevice", out IntPtr address))
                {
                    return Marshal.GetDelegateForFunctionPointer<CreateDirect3DDeviceFromDxgiDevice>(address);
                }
            }
            catch (Exception)
            {
                // Try the next candidate library.
            }
        }

        return null;
    }

    [DllImport("combase.dll")]
    public static extern int RoGetActivationFactory(IntPtr activatableClassId, ref Guid iid, out IntPtr factory);

    [DllImport("combase.dll", CharSet = CharSet.Unicode)]
    public static extern int WindowsCreateString(string sourceString, int length, out IntPtr hstring);

    [DllImport("combase.dll")]
    public static extern int WindowsDeleteString(IntPtr hstring);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromRect(ref Win32Rect rect, uint flags);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);

    [StructLayout(LayoutKind.Sequential)]
    public struct Win32Rect
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public static readonly Guid IID_GraphicsCaptureItem = new("79C3F95B-31F7-4EC2-A464-632EF5D30760");
    public static readonly Guid IID_IGraphicsCaptureItemInterop = new("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356");
    public static readonly Guid IID_IDXGIDevice = new("54ec77fa-1377-44e6-8c32-88fd5f44c84c");
    public static readonly Guid IID_ID3D11Texture2D = new("6f15aaf2-d208-4e89-9899-248cb9bb6561");

    public const uint DXGI_FORMAT_B8G8R8A8_UNORM = 87;
    public const uint D3D11_USAGE_STAGING = 3;
    public const uint D3D11_CPU_ACCESS_READ = 0x20000;
    public const uint D3D11_MAP_READ = 1;
    public const uint D3D11_RESOURCE_MISC_SHARED = 0x2;

    public static IntPtr CreateFactoryFor(string runtimeClassName, Guid iid)
    {
        int hr = WindowsCreateString(runtimeClassName, runtimeClassName.Length, out IntPtr hstring);
        if (hr != 0)
        {
            Marshal.ThrowExceptionForHR(hr);
        }

        try
        {
            hr = RoGetActivationFactory(hstring, ref iid, out IntPtr factory);
            if (hr != 0)
            {
                Marshal.ThrowExceptionForHR(hr);
            }

            return factory;
        }
        finally
        {
            WindowsDeleteString(hstring);
        }
    }
}
