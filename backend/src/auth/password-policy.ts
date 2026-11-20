import { BadRequestException } from '@nestjs/common';
import { randomInt } from 'crypto';

export const PASSWORD_MIN_LENGTH = 10;

/** Regras mínimas de senha do painel. Lança 400 com mensagem em português. */
export function assertPasswordPolicy(password: string, context: { email?: string; name?: string } = {}) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    throw new BadRequestException(`A senha deve ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres`);
  }
  if (password.length > 128) throw new BadRequestException('A senha deve ter no máximo 128 caracteres');
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new BadRequestException('A senha deve conter letras e números');
  }
  const lower = password.toLowerCase();
  const local = context.email?.split('@')[0]?.toLowerCase();
  if ((local && local.length >= 3 && lower.includes(local)) || ['admin123', 'password', 'senha123', '1234567890'].includes(lower)) {
    throw new BadRequestException('Senha fraca: não use o e-mail ou senhas comuns');
  }
}

/** Senha temporária forte e legível (sem caracteres ambíguos como 0/O, 1/l). */
export function generateTemporaryPassword(length = 14): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  const chars = [letters[randomInt(letters.length)], digits[randomInt(digits.length)]];
  while (chars.length < length) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
