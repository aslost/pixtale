// Windows Edge 视频预览：读取第一个可显示样本和时长，向 libvips 提供未压缩 RGB。
#include <windows.h>
#include <mfapi.h>
#include <mferror.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <wrl/client.h>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <vector>

using Microsoft::WRL::ComPtr;

// 将 Media Foundation 错误交给入口处理，便于 Dart 记录出错阶段。
static void Check(HRESULT result, const char* operation) {
  if (FAILED(result)) {
    std::fprintf(stderr, "%s failed (0x%08lX)\n", operation, static_cast<unsigned long>(result));
    throw result;
  }
}

// ConvertToContiguousBuffer 后按 RGB32 的实际行跨度读取，兼容自下而上的位图。
static void WriteFrame(IMFSample* sample, IMFMediaType* type, UINT32 rotation) {
  UINT32 width = 0, height = 0;
  Check(MFGetAttributeSize(type, MF_MT_FRAME_SIZE, &width, &height), "Frame size");
  if (!width || !height || width > 32768 || height > 32768) {
    Check(MF_E_INVALIDMEDIATYPE, "Frame dimensions");
  }
  ComPtr<IMFMediaBuffer> buffer;
  Check(sample->ConvertToContiguousBuffer(&buffer), "Frame buffer");
  ComPtr<IMF2DBuffer> surface;
  const bool is2d = SUCCEEDED(buffer.As(&surface));
  BYTE* top = nullptr;
  LONG stride = 0;
  const bool sideways = rotation == 90 || rotation == 270;
  const UINT32 outWidth = sideways ? height : width;
  const UINT32 outHeight = sideways ? width : height;
  std::vector<BYTE> row(outWidth * 3);
  std::ofstream output("frame.ppm", std::ios::binary);
  output << "P6\n" << outWidth << ' ' << outHeight << "\n255\n";
  if (is2d) {
    Check(surface->Lock2D(&top, &stride), "Lock video surface");
  } else {
    stride = static_cast<LONG>(MFGetAttributeUINT32(type, MF_MT_DEFAULT_STRIDE, width * 4));
    const auto pitch = std::abs(static_cast<long long>(stride));
    DWORD length = 0;
    Check(buffer->GetCurrentLength(&length), "Frame length");
    if (pitch < width * 4 || pitch * (height - 1) + width * 4 > length) {
      Check(MF_E_BUFFERTOOSMALL, "Frame stride");
    }
    Check(buffer->Lock(&top, nullptr, nullptr), "Lock frame");
    if (stride < 0) top += pitch * (height - 1);
  }
  // 按显示方向写入 PPM，跳过 RGB32 的保留字节。
  for (UINT32 y = 0; y < outHeight; ++y) {
    for (UINT32 x = 0; x < outWidth; ++x) {
      UINT32 sx = x, sy = y;
      switch (rotation) {
        case 90: sx = y; sy = height - 1 - x; break;
        case 180: sx = width - 1 - x; sy = height - 1 - y; break;
        case 270: sx = width - 1 - y; sy = x; break;
      }
      const BYTE* pixel = top + static_cast<ptrdiff_t>(sy) * stride + sx * 4;
      row[x * 3] = pixel[2];
      row[x * 3 + 1] = pixel[1];
      row[x * 3 + 2] = pixel[0];
    }
    output.write(reinterpret_cast<const char*>(row.data()), row.size());
  }
  if (is2d) surface->Unlock2D();
  else buffer->Unlock();
  output.close();
  if (!output) Check(STG_E_WRITEFAULT, "Save video frame");
}

// 仅选择首个视频轨，跳过流间隙和未携带图像的通知。
static void Extract(const wchar_t* path) {
  ComPtr<IMFAttributes> attributes;
  Check(MFCreateAttributes(&attributes, 1), "Create attributes");
  Check(attributes->SetUINT32(MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, TRUE), "Enable RGB conversion");
  ComPtr<IMFSourceReader> reader;
  Check(MFCreateSourceReaderFromURL(path, attributes.Get(), &reader), "Open video");
  constexpr DWORD stream = static_cast<DWORD>(MF_SOURCE_READER_FIRST_VIDEO_STREAM);
  Check(reader->SetStreamSelection(static_cast<DWORD>(MF_SOURCE_READER_ALL_STREAMS), FALSE), "Disable streams");
  Check(reader->SetStreamSelection(stream, TRUE), "Select video");
  ComPtr<IMFMediaType> original;
  Check(reader->GetNativeMediaType(stream, 0, &original), "Read video format");
  const auto rotation = MFGetAttributeUINT32(original.Get(), MF_MT_VIDEO_ROTATION, 0);
  ComPtr<IMFMediaType> rgb;
  Check(MFCreateMediaType(&rgb), "Create video format");
  Check(rgb->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video), "Set video type");
  Check(rgb->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_RGB32), "Set RGB32");
  Check(reader->SetCurrentMediaType(stream, nullptr, rgb.Get()), "Select Windows video decoder");
  ComPtr<IMFSample> sample;
  while (!sample) {
    DWORD flags = 0;
    Check(reader->ReadSample(stream, 0, nullptr, &flags, nullptr, &sample), "Decode first frame");
    if (!sample && (flags & (MF_SOURCE_READERF_ENDOFSTREAM | MF_SOURCE_READERF_ERROR))) {
      Check(MF_E_END_OF_STREAM, "No video frame");
    }
  }
  ComPtr<IMFMediaType> actual;
  Check(reader->GetCurrentMediaType(stream, &actual), "Read output format");
  WriteFrame(sample.Get(), actual.Get(), rotation);
  PROPVARIANT duration{};
  if (SUCCEEDED(reader->GetPresentationAttribute(static_cast<DWORD>(MF_SOURCE_READER_MEDIASOURCE), MF_PD_DURATION, &duration)) &&
      duration.vt == VT_UI8) {
    std::printf("%llu\n", duration.uhVal.QuadPart);
  }
  PropVariantClear(&duration);
}

// 由 Dart 在每个任务的临时目录中启动，结束时释放解码器和 COM。
int wmain(int argc, wchar_t** argv) {
  if (argc != 2) return 2;
  if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return 1;
  int status = 0;
  if (SUCCEEDED(MFStartup(MF_VERSION))) {
    try {
      Extract(argv[1]);
    } catch (HRESULT) {
      status = 1;
    }
    MFShutdown();
  } else {
    std::fprintf(stderr, "Media Foundation unavailable\n");
    status = 1;
  }
  CoUninitialize();
  return status;
}
