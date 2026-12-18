// 这个模块定义相册相关枚举值。

const AlbumPublicEnum = {
  DISABLE: 1,
  ENABLE: 2,
} as const;

const ALBUM_SORT_COOKIE = 'albumSort';
const albumSortOptions = ['name', 'taken', 'created'] as const;
type AlbumSort = typeof albumSortOptions[number];

// 缺少排序偏好或 Cookie 值无效时，按名称排列。
function parseAlbumSort(value?: string): AlbumSort {
  // 兼容之前选择了“最近更新”的浏览器。
  if (value === 'updated') return 'taken';
  return albumSortOptions.find((option) => option === value) ?? 'name';
}

export { AlbumPublicEnum, ALBUM_SORT_COOKIE, albumSortOptions, parseAlbumSort };
export type { AlbumSort };
