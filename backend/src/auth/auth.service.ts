import { Injectable, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../common/prisma.service';
import { getJwtSecrets } from './jwt-secrets';
import { assertPasswordPolicy } from './password-policy';
import { assertLoginAllowed, registerLoginFailure, registerLoginSuccess } from './login-throttle';

/** Tokens emitidos antes de user/tenant.tokensValidAfter são recusados. */
export function isTokenRevoked(iatSeconds: number | undefined, user: { tokensValidAfter?: Date | null; tenant?: { tokensValidAfter?: Date | null } | null }): boolean {
  if (!iatSeconds) return true;
  const limits = [user.tokensValidAfter, user.tenant?.tokensValidAfter].filter(Boolean) as Date[];
  return limits.some((d) => iatSeconds < Math.floor(d.getTime() / 1000));
}

// Hash fixo para comparar mesmo quando o e-mail não existe (tempo de resposta igual).
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 12);

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
  ) {}

  async login(email: string, password: string, ip: string) {
    const normalized = String(email || '').trim().toLowerCase();
    assertLoginAllowed(normalized, ip);

    const user = await this.prisma.user.findUnique({ where: { email: normalized } });
    const ok = await bcrypt.compare(String(password || ''), user?.password || DUMMY_HASH);
    if (!user || !ok || !user.isActive) {
      registerLoginFailure(normalized, ip);
      if (user) {
        await this.prisma.log.create({
          data: { action: 'LOGIN_FAILED', entity: 'USER', entityId: user.id, detail: `Falha de login para ${user.email} (IP ${ip})`, userId: user.id, tenantId: user.tenantId },
        });
      }
      throw new UnauthorizedException('E-mail ou senha inválidos');
    }
    registerLoginSuccess(normalized, ip);

    await this.prisma.log.create({
      data: { action: 'LOGIN', entity: 'USER', entityId: user.id, detail: `User ${user.email} logged in (IP ${ip})`, userId: user.id, tenantId: user.tenantId },
    });

    return this.generateTokens(user);
  }

  async refresh(refreshToken: string) {
    let payload: any;
    try {
      payload = this.jwtService.verify(refreshToken, { secret: getJwtSecrets().refresh });
    } catch {
      throw new UnauthorizedException('Sessão expirada');
    }
    if (payload.typ !== 'refresh') throw new UnauthorizedException('Sessão expirada');
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub }, include: { tenant: true } });
    if (!user || !user.isActive || isTokenRevoked(payload.iat, user)) {
      throw new UnauthorizedException('Sessão expirada');
    }
    return this.generateTokens(user);
  }

  async getProfile(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        avatar: true,
        isActive: true,
        mustChangePassword: true,
        tenant: { select: { id: true, name: true, slug: true } },
      },
    });
  }

  /** Troca a própria senha. Encerra as outras sessões do usuário. */
  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) throw new UnauthorizedException();
    if (!(await bcrypt.compare(String(currentPassword || ''), user.password))) {
      throw new BadRequestException('Senha atual incorreta');
    }
    if (currentPassword === newPassword) throw new BadRequestException('A nova senha deve ser diferente da atual');
    assertPasswordPolicy(newPassword, { email: user.email, name: user.name });

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        password: await bcrypt.hash(newPassword, 12),
        mustChangePassword: false,
        // Tokens emitidos até agora (outras abas/dispositivos) deixam de valer.
        tokensValidAfter: new Date(),
        refreshToken: null,
      },
    });
    await this.prisma.log.create({
      data: { action: 'PASSWORD_CHANGED', entity: 'USER', entityId: user.id, detail: `${user.email} alterou a própria senha`, userId: user.id, tenantId: user.tenantId },
    });
    return this.generateTokens(updated);
  }

  /** Encerra todas as sessões de todos os usuários do tenant (inclui quem chamou). */
  async revokeAllSessions(tenantId: string, actorId: string) {
    await this.prisma.tenant.update({ where: { id: tenantId }, data: { tokensValidAfter: new Date() } });
    await this.prisma.log.create({
      data: { action: 'SESSIONS_REVOKED', entity: 'TENANT', entityId: tenantId, detail: 'Todas as sessões foram encerradas', userId: actorId, tenantId },
    });
    return { message: 'Todas as sessões foram encerradas. Faça login novamente.' };
  }

  private generateTokens(user: { id: string; email: string; name: string; role: string; mustChangePassword: boolean }) {
    const payload = { sub: user.id, email: user.email, role: user.role };
    return {
      accessToken: this.jwtService.sign({ ...payload, typ: 'access' }),
      refreshToken: this.jwtService.sign(
        { ...payload, typ: 'refresh' },
        { secret: getJwtSecrets().refresh, expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d' },
      ),
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }
}
