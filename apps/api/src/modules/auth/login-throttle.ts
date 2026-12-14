import { HttpException, HttpStatus } from '@nestjs/common';

// Простий захист від підбору пароля без зовнішніх залежностей:
// 5 невдалих спроб за 15 хв для пари email+IP або 20 — з одного IP → 429.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_KEY = 5;
const MAX_PER_IP = 20;

const failures = new Map<string, number[]>();

function recent(key: string, now: number): number[] {
  const list = (failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length) failures.set(key, list);
  else failures.delete(key);
  return list;
}

const keysFor = (email: string, ip: string) => [
  `e:${(email || '').trim().toLowerCase()}|${ip}`,
  `ip:${ip}`,
];

export function assertLoginAllowed(email: string, ip: string) {
  const now = Date.now();
  const [k, ipKey] = keysFor(email, ip);
  const a = recent(k, now);
  const b = recent(ipKey, now);
  if (a.length >= MAX_PER_KEY || b.length >= MAX_PER_IP) {
    const oldest = Math.min(a[0] ?? now, b[0] ?? now);
    const mins = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 60000));
    throw new HttpException(
      `Забагато невдалих спроб входу. Спробуйте через ${mins} хв.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export function registerLoginFailure(email: string, ip: string) {
  const now = Date.now();
  for (const key of keysFor(email, ip)) {
    const list = recent(key, now);
    list.push(now);
    failures.set(key, list);
  }
  // чистимо пам'ять, щоб мапа не росла безмежно
  if (failures.size > 10000) {
    for (const key of [...failures.keys()]) recent(key, now);
  }
}

export function clearLoginFailures(email: string, ip: string) {
  failures.delete(keysFor(email, ip)[0]);
}
