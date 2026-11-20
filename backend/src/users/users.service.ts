import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../common/prisma.service';
import { assertPasswordPolicy, generateTemporaryPassword } from '../auth/password-policy';

const PUBLIC_FIELDS = {
  id: true,
  email: true,
  name: true,
  role: true,
  isActive: true,
  mustChangePassword: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async list(tenantId: string) {
    const users = await this.prisma.user.findMany({
      where: { tenantId },
      select: PUBLIC_FIELDS,
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    // Último login de cada usuário (a partir do log de auditoria)
    const logins = await this.prisma.log.groupBy({
      by: ['userId'],
      where: { tenantId, action: 'LOGIN', userId: { in: users.map((u) => u.id) } },
      _max: { createdAt: true },
    });
    const last = new Map(logins.map((l) => [l.userId, l._max.createdAt]));
    return users.map((u) => ({ ...u, lastLoginAt: last.get(u.id) ?? null }));
  }

  /** Cria usuário. Sem senha informada, gera uma temporária (exibida uma única vez). */
  async create(tenantId: string, actorId: string, data: { email: string; name: string; role: Role; password?: string }) {
    const email = data.email.trim().toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('Já existe um usuário com este e-mail');
    const name = data.name.trim();
    if (!name) throw new BadRequestException('Informe o nome');

    const temporary = !data.password;
    const password = data.password || generateTemporaryPassword();
    if (!temporary) assertPasswordPolicy(password, { email, name });

    const user = await this.prisma.user.create({
      data: {
        email,
        name,
        role: data.role,
        password: await bcrypt.hash(password, 12),
        // Senha definida pelo admin também é trocada no primeiro acesso.
        mustChangePassword: true,
        tenantId,
      },
      select: PUBLIC_FIELDS,
    });
    await this.audit(tenantId, actorId, 'USER_CREATED', user.id, `Usuário ${email} criado (${data.role})`);
    return { user, temporaryPassword: temporary ? password : undefined };
  }

  async update(tenantId: string, actorId: string, id: string, data: { name?: string; role?: Role; isActive?: boolean }) {
    const user = await this.get(tenantId, id);
    if (id === actorId && (data.isActive === false || (data.role && data.role !== Role.ADMIN))) {
      throw new BadRequestException('Você não pode desativar nem rebaixar o seu próprio usuário');
    }
    const losingAdmin = user.role === Role.ADMIN && user.isActive && ((data.role && data.role !== Role.ADMIN) || data.isActive === false);
    if (losingAdmin) await this.assertAnotherActiveAdmin(tenantId, id);

    const deactivating = data.isActive === false && user.isActive;
    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name.trim() }),
        ...(data.role !== undefined && { role: data.role }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
        // Mudança de papel/desativação derruba as sessões abertas do usuário.
        ...((deactivating || (data.role && data.role !== user.role)) && { tokensValidAfter: new Date() }),
      },
      select: PUBLIC_FIELDS,
    });
    const changes = Object.entries(data).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join(', ');
    await this.audit(tenantId, actorId, 'USER_UPDATED', id, `Usuário ${user.email} alterado: ${changes}`);
    return updated;
  }

  /** Gera nova senha temporária e encerra as sessões do usuário. */
  async resetPassword(tenantId: string, actorId: string, id: string) {
    const user = await this.get(tenantId, id);
    const temporaryPassword = generateTemporaryPassword();
    await this.prisma.user.update({
      where: { id },
      data: {
        password: await bcrypt.hash(temporaryPassword, 12),
        mustChangePassword: true,
        tokensValidAfter: new Date(),
        refreshToken: null,
      },
    });
    await this.audit(tenantId, actorId, 'USER_PASSWORD_RESET', id, `Senha de ${user.email} redefinida pelo administrador`);
    return { temporaryPassword };
  }

  async revokeSessions(tenantId: string, actorId: string, id: string) {
    const user = await this.get(tenantId, id);
    await this.prisma.user.update({ where: { id }, data: { tokensValidAfter: new Date(), refreshToken: null } });
    await this.audit(tenantId, actorId, 'USER_SESSIONS_REVOKED', id, `Sessões de ${user.email} encerradas`);
    return { message: 'Sessões encerradas' };
  }

  private async get(tenantId: string, id: string) {
    const user = await this.prisma.user.findFirst({ where: { id, tenantId } });
    if (!user) throw new NotFoundException('Usuário não encontrado');
    return user;
  }

  private async assertAnotherActiveAdmin(tenantId: string, exceptId: string) {
    const admins = await this.prisma.user.count({ where: { tenantId, role: Role.ADMIN, isActive: true, id: { not: exceptId } } });
    if (admins === 0) throw new BadRequestException('O sistema precisa de pelo menos um administrador ativo');
  }

  private audit(tenantId: string, userId: string, action: string, entityId: string, detail: string) {
    return this.prisma.log.create({ data: { action, entity: 'USER', entityId, detail, userId, tenantId } });
  }
}
