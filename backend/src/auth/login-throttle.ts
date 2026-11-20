import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Limite de tentativas de login em memória (instância única do backend).
 * - por e-mail + IP: 5 falhas em 15 min
 * - por IP: 30 falhas em 15 min
 * Login com sucesso zera o contador do par e-mail+IP.
 */
const WINDOW_MS = 15 * 60_000;
const LIMITS = { pair: 5, ip: 30 };

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

function bucket(key: string, now: number): Bucket {
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + WINDOW_MS };
    buckets.set(key, b);
  }
  return b;
}

export function assertLoginAllowed(email: string, ip: string) {
  const now = Date.now();
  const pair = bucket(`p:${email.toLowerCase()}|${ip}`, now);
  const byIp = bucket(`i:${ip}`, now);
  if (pair.count >= LIMITS.pair || byIp.count >= LIMITS.ip) {
    const wait = Math.ceil((Math.max(pair.count >= LIMITS.pair ? pair.resetAt : 0, byIp.count >= LIMITS.ip ? byIp.resetAt : 0) - now) / 60_000);
    throw new HttpException(`Muitas tentativas de login. Tente novamente em ${wait} min.`, HttpStatus.TOO_MANY_REQUESTS);
  }
}

export function registerLoginFailure(email: string, ip: string) {
  const now = Date.now();
  bucket(`p:${email.toLowerCase()}|${ip}`, now).count++;
  bucket(`i:${ip}`, now).count++;
  if (buckets.size > 10_000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }
}

export function registerLoginSuccess(email: string, ip: string) {
  buckets.delete(`p:${email.toLowerCase()}|${ip}`);
}
