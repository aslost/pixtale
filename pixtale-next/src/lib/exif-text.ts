// 这个模块清洗 EXIF 文本。相机常把固件二进制写在 ASCII 字符串后面。

// 去掉 C 字符串结束符、控制字符，以及 ASCII 固件串后面的 Latin-1 垃圾字节。
export function sanitizeExifText(value: string) {
  return value
    .split("\0")[0]
    .replace(/[\u0000-\u001F\u007F-\u009F\uFFFD]/g, "")
    .replace(/[\u0080-\u00FF]+$/g, "")
    .trim()
}
