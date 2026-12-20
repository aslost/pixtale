# Cache verified x64 media tools outside the source tree. Each tool has its own DLL directory.
set(media_cache "${CMAKE_BINARY_DIR}/edge-tools")
file(MAKE_DIRECTORY "${media_cache}")
function(edge_archive name url digest root variable)
  set(archive "${media_cache}/${digest}.archive")
  set(output "${media_cache}/${digest}")
  if(NOT EXISTS "${output}/ready")
    if(NOT EXISTS "${archive}")
      # Windows 自带 curl 支持断线重试，解压前统一校验固定版本的 SHA-256。
      execute_process(COMMAND curl.exe --fail --location --silent --show-error
        --ssl-revoke-best-effort --retry 3 --retry-all-errors --connect-timeout 30
        --output "${archive}.part" "${url}" RESULT_VARIABLE status)
      if(NOT status EQUAL 0)
        message(FATAL_ERROR "Could not download ${name}: ${url}")
      endif()
      file(SHA256 "${archive}.part" actual)
      if(NOT actual STREQUAL digest)
        message(FATAL_ERROR "Invalid download: ${name}")
      endif()
      file(RENAME "${archive}.part" "${archive}")
    endif()
    file(SHA256 "${archive}" actual)
    if(NOT actual STREQUAL digest)
      message(FATAL_ERROR "Invalid media archive: ${archive}")
    endif()
    file(MAKE_DIRECTORY "${output}")
    execute_process(COMMAND "${CMAKE_COMMAND}" -E tar xf "${archive}" WORKING_DIRECTORY "${output}" RESULT_VARIABLE result)
    if(NOT result EQUAL 0)
      message(FATAL_ERROR "Could not unpack ${name}")
    endif()
    file(TOUCH "${output}/ready")
  endif()
  set(${variable} "${output}/${root}" PARENT_SCOPE)
endfunction()

function(edge_tool name url digest root)
  edge_archive(${name} "${url}" ${digest} ${root} tool_dir)
  set(dest "${INSTALL_BUNDLE_DATA_DIR}/media/${name}")
  install(DIRECTORY "${tool_dir}/bin/" DESTINATION "${dest}" COMPONENT Runtime
    PATTERN "libheif.dll" EXCLUDE
    PATTERN "vipsedit.exe" EXCLUDE PATTERN "vipsthumbnail.exe" EXCLUDE)
  file(GLOB licenses "${tool_dir}/LICENSE*")
  install(FILES ${licenses} DESTINATION "${dest}" COMPONENT Runtime)
endfunction()

edge_tool(vips "https://github.com/libvips/build-win64-mxe/releases/download/v8.19.0/vips-dev-x64-all-8.19.0.zip"
  93ec360ed025340fc50772a1cf708713c2b2f0031f79aaa56887073ec9ca49e9 vips-dev-8.19)

# libvips 的预编译包缺少 HEVC 解码器，使用同版本 libheif 链接 libde265。
include(ExternalProject)
edge_archive(libde265 "https://github.com/strukturag/libde265/releases/download/v1.1.3/libde265-1.1.3.tar.gz"
  554228bd17788c99a7e63b37ab5634722190e6e2bf60c1dcb01cef328e133905 libde265-1.1.3 de265_src)
edge_archive(libheif "https://github.com/strukturag/libheif/releases/download/v1.23.7/libheif-1.23.7.tar.gz"
  f7483e818503ea6224c8863e4a56ac02c7089021a98472c811c12aa19faf2475 libheif-1.23.7 heif_src)

# 两个独立工程始终生成优化版 DLL，供 Debug 和 Release 的 vips.exe 共用。
set(codec_dir "${media_cache}/codecs")
function(edge_codec name source)
  ExternalProject_Add(${name}
    SOURCE_DIR "${source}" PREFIX "${media_cache}/${name}"
    CMAKE_ARGS "-DCMAKE_INSTALL_PREFIX=${codec_dir}" -DBUILD_SHARED_LIBS=ON
      "-DCMAKE_CXX_FLAGS=/MP4 /EHsc /utf-8" ${ARGN}
    BUILD_COMMAND "${CMAKE_COMMAND}" --build <BINARY_DIR> --config Release
    INSTALL_COMMAND "${CMAKE_COMMAND}" --install <BINARY_DIR> --config Release)
endfunction()
# ENABLE_DECODER 控制独立的 dec265 命令行工具，解码库始终构建。
edge_codec(edge_de265 "${de265_src}" -DENABLE_SDL=OFF -DENABLE_DECODER=OFF)
edge_codec(edge_heif "${heif_src}" "-DCMAKE_PREFIX_PATH=${codec_dir}"
  -DCMAKE_REQUIRE_FIND_PACKAGE_LIBDE265=ON -DWITH_LIBDE265=ON
  -DENABLE_PLUGIN_LOADING=OFF -DWITH_EXAMPLES=OFF -DBUILD_TESTING=OFF
  -DWITH_GDK_PIXBUF=OFF -DBUILD_DOCUMENTATION=OFF -DWITH_X265=OFF
  -DWITH_AOM_DECODER=OFF -DWITH_AOM_ENCODER=OFF -DWITH_X264=OFF
  -DWITH_OpenH264_DECODER=OFF -DWITH_LIBSHARPYUV=OFF)
add_dependencies(edge_heif edge_de265)
add_dependencies(${BINARY_NAME} edge_heif)

set(vips_dir "${INSTALL_BUNDLE_DATA_DIR}/media/vips")
install(FILES "${codec_dir}/bin/heif.dll" DESTINATION "${vips_dir}" RENAME libheif.dll COMPONENT Runtime)
install(FILES "${codec_dir}/bin/libde265.dll" DESTINATION "${vips_dir}" COMPONENT Runtime)
install(FILES "${heif_src}/COPYING" DESTINATION "${vips_dir}" RENAME LICENSE-libheif COMPONENT Runtime)
install(FILES "${de265_src}/COPYING" DESTINATION "${vips_dir}" RENAME LICENSE-libde265 COMPONENT Runtime)

# 通过独立进程调用系统解码器，取消同步时可直接停止正在解码的任务。
add_executable(video_frame video_frame.cpp)
target_compile_options(video_frame PRIVATE /utf-8 /EHsc /W4)
target_compile_features(video_frame PRIVATE cxx_std_20)
target_link_libraries(video_frame PRIVATE mfplat mfreadwrite mfuuid ole32 shell32 propsys windowsapp)
add_dependencies(${BINARY_NAME} video_frame)
install(TARGETS video_frame RUNTIME DESTINATION "${INSTALL_BUNDLE_DATA_DIR}/media" COMPONENT Runtime)

# 增量构建时清除旧版本打包到构建目录的两个媒体工具。
install(CODE "
  file(REMOVE_RECURSE \"${INSTALL_BUNDLE_DATA_DIR}/media/ffmpeg\" \"${INSTALL_BUNDLE_DATA_DIR}/media/exiftool\")
" COMPONENT Runtime)
