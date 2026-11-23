// 这个模块用 Web Crypto 生成和校验密码哈希。

const encoder = new TextEncoder();

interface HashResult {
  salt: string;
  hash: string;
}

// 生成密码哈希使用的随机盐。
export function generateSalt(length: number = 16): string {
  const array = new Uint8Array(length);
  crypto.getRandomValues(array);
  return btoa(String.fromCharCode(...array));
}

// 生成带盐密码哈希。
export async function hashPassword(password: string): Promise<HashResult> {
  const salt = generateSalt();
  const hash = await genHashPassword(password, salt);
  return { salt, hash };
}

// 根据密码和盐生成 SHA-256 哈希。
export async function genHashPassword(password: string, salt: string): Promise<string> {
  const data = encoder.encode(salt + password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return btoa(String.fromCharCode(...hashArray));
}

// 校验输入密码是否匹配保存的哈希。
export async function verifyPassword(inputPassword: string, salt: string, storedHash: string): Promise<boolean> {
  const hash = await genHashPassword(inputPassword, salt);
  return hash === storedHash;
}
