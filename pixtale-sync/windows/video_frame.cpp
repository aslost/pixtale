// Windows Edge 视频预览：向 libvips 提供首帧，向 Dart 返回视频元数据。
#include <windows.h>
#include <mfapi.h>
#include <mferror.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <wrl/client.h>
#include <shobjidl.h>
#include <propkey.h>
#include <winrt/Windows.Data.Json.h>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <vector>

using Microsoft::WRL::ComPtr;
using winrt::Windows::Data::Json::JsonObject;
using winrt::Windows::Data::Json::JsonValue;

// 属性缺失时返回空值，由调用方按字段跳过。
class Property : public PROPVARIANT {
 public:
  // Windows 属性处理程序根据容器提供可用标签。
  Property(IPropertyStore* store, REFPROPERTYKEY key) : PROPVARIANT{} {
    store->GetValue(key, this);
  }
  ~Property() { PropVariantClear(this); }
  Property(const Property&) = delete;
  Property& operator=(const Property&) = delete;
};

// 将 Windows 的 Unicode 文本直接交给 JSON 编码器。
static void ReadText(IPropertyStore* store, REFPROPERTYKEY key, const wchar_t* name, const JsonObject& data) {
  Property value(store, key);
  if (value.vt == VT_LPWSTR && value.pwszVal && *value.pwszVal) {
    data.SetNamedValue(name, JsonValue::CreateStringValue(value.pwszVal));
  }
}

// FILETIME 已使用 UTC，直接输出带毫秒的 ISO 日期。
static void ReadDate(IPropertyStore* store, REFPROPERTYKEY key, const wchar_t* name, const JsonObject& data) {
  Property value(store, key);
  SYSTEMTIME time{};
  if (value.vt != VT_FILETIME || !FileTimeToSystemTime(&value.filetime, &time) || time.wYear <= 1904) return;
  wchar_t iso[32];
  swprintf_s(iso, L"%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", time.wYear, time.wMonth,
             time.wDay, time.wHour, time.wMinute, time.wSecond, time.wMilliseconds);
  data.SetNamedValue(name, JsonValue::CreateStringValue(iso));
}

// 将度分秒和方位转换成带符号的十进制度，缺少方位时跳过。
static double ReadCoordinate(IPropertyStore* store, bool latitude) {
  Property decimal(store, latitude ? PKEY_GPS_LatitudeDecimal : PKEY_GPS_LongitudeDecimal);
  if (decimal.vt == VT_R8 && std::isfinite(decimal.dblVal)) return decimal.dblVal;
  Property value(store, latitude ? PKEY_GPS_Latitude : PKEY_GPS_Longitude);
  Property ref(store, latitude ? PKEY_GPS_LatitudeRef : PKEY_GPS_LongitudeRef);
  if (value.vt != (VT_VECTOR | VT_R8) || value.cadbl.cElems != 3 ||
      ref.vt != VT_LPWSTR || !ref.pwszVal) return NAN;
  const double* dms = value.cadbl.pElems;
  if (dms[0] < 0 || dms[1] < 0 || dms[1] >= 60 || dms[2] < 0 || dms[2] >= 60) return NAN;
  const double degrees = dms[0] + dms[1] / 60 + dms[2] / 3600;
  if (*ref.pwszVal == (latitude ? L'S' : L'W')) return -degrees;
  if (*ref.pwszVal == (latitude ? L'N' : L'E')) return degrees;
  return NAN;
}

// 读取原视频的系统属性，保留独立的拍摄日期和编码日期供后端选择。
static void ReadProperties(IPropertyStore* store, const JsonObject& data) {
  ReadDate(store, PKEY_Photo_DateTaken, L"DateTimeOriginal", data);
  ReadDate(store, PKEY_Media_DateEncoded, L"CreateDate", data);
  ReadText(store, PKEY_Photo_CameraManufacturer, L"Make", data);
  ReadText(store, PKEY_Photo_CameraModel, L"Model", data);
  ReadText(store, PKEY_SoftwareUsed, L"Software", data);
  const double latitude = ReadCoordinate(store, true);
  const double longitude = ReadCoordinate(store, false);
  if (!(std::abs(latitude) <= 90 && std::abs(longitude) <= 180)) return;
  data.SetNamedValue(L"GPSLatitude", JsonValue::CreateNumberValue(latitude));
  data.SetNamedValue(L"GPSLongitude", JsonValue::CreateNumberValue(longitude));
  Property altitude(store, PKEY_GPS_Altitude);
  Property ref(store, PKEY_GPS_AltitudeRef);
  if (altitude.vt == VT_R8 && std::isfinite(altitude.dblVal) && ref.vt == VT_UI1 && ref.bVal <= 1) {
    const double meters = ref.bVal == 1 ? -altitude.dblVal : altitude.dblVal;
    data.SetNamedValue(L"GPSAltitude", JsonValue::CreateNumberValue(meters));
  }
}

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
static void Extract(const wchar_t* path, const JsonObject& data) {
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
    data.SetNamedValue(L"Duration", JsonValue::CreateNumberValue(
        std::round(static_cast<double>(duration.uhVal.QuadPart) / 10000000.0)));
  }
  PropVariantClear(&duration);
}

// 由 Dart 在每个任务的临时目录中启动，结束时释放解码器和 COM。
int wmain(int argc, wchar_t** argv) {
  if (argc != 2) return 2;
  if (FAILED(RoInitialize(RO_INIT_MULTITHREADED))) return 1;
  int status = 0;
  if (SUCCEEDED(MFStartup(MF_VERSION))) {
    try {
      JsonObject data;
      Extract(argv[1], data);
      ComPtr<IPropertyStore> store;
      if (SUCCEEDED(SHGetPropertyStoreFromParsingName(argv[1], nullptr, GPS_DEFAULT, IID_PPV_ARGS(&store)))) {
        ReadProperties(store.Get(), data);
      }
      std::puts(winrt::to_string(data.Stringify()).c_str());
    } catch (const winrt::hresult_error& error) {
      std::fprintf(stderr, "Video metadata: %s\n", winrt::to_string(error.message()).c_str());
      status = 1;
    } catch (HRESULT) {
      status = 1;
    }
    MFShutdown();
  } else {
    std::fprintf(stderr, "Media Foundation unavailable\n");
    status = 1;
  }
  RoUninitialize();
  return status;
}
