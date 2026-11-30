import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** 使用 Node 原生 scrypt 生成加盐密码哈希（格式：scrypt$<saltHex>$<hashHex>） */
export function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(plain, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/** 常量时间校验明文密码与 scrypt 哈希 */
export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts as [string, string, string];
  const derived = scryptSync(plain, salt, 32);
  const expected = Buffer.from(hex, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}
