import { randomBytes } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';

/**
 * Segredos de assinatura dos tokens JWT, gerenciados pelo próprio sistema.
 *
 * - Se JWT_SECRET / JWT_REFRESH_SECRET estiverem no ambiente com 32+ caracteres,
 *   são usados (permite gerenciar externamente).
 * - Senão, o sistema gera segredos aleatórios fortes na primeira inicialização e
 *   os guarda em <DATA_DIR>/jwt-secrets.json (volume persistente do backend).
 *
 * Nunca há valor padrão fixo no código: um segredo conhecido permitiria a
 * qualquer pessoa forjar tokens de administrador.
 */
export interface JwtSecrets {
  access: string;
  refresh: string;
}

const MIN_LENGTH = 32;
const WEAK = ['super-secret', 'refresh-secret', 'secret', 'changeme', 'change-me'];
const logger = new Logger('JwtSecrets');
let cached: JwtSecrets | null = null;

function strong(value: string | undefined): value is string {
  return !!value && value.length >= MIN_LENGTH && !WEAK.some((w) => value.toLowerCase().includes(w));
}

export function dataDir(): string {
  return process.env.DATA_DIR || join(process.cwd(), 'data');
}

export function getJwtSecrets(): JwtSecrets {
  if (cached) return cached;

  const envAccess = process.env.JWT_SECRET;
  const envRefresh = process.env.JWT_REFRESH_SECRET;
  if (strong(envAccess) && strong(envRefresh) && envAccess !== envRefresh) {
    cached = { access: envAccess, refresh: envRefresh };
    return cached;
  }

  const dir = dataDir();
  const file = join(dir, 'jwt-secrets.json');
  if (existsSync(file)) {
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    if (strong(stored.access) && strong(stored.refresh)) {
      cached = { access: stored.access, refresh: stored.refresh };
      return cached;
    }
  }

  const generated: JwtSecrets = {
    access: randomBytes(48).toString('hex'),
    refresh: randomBytes(48).toString('hex'),
  };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(generated), { mode: 0o600 });
  logger.warn(`JWT_SECRET/JWT_REFRESH_SECRET ausentes ou fracos — segredos gerados e salvos em ${file}`);
  cached = generated;
  return cached;
}
