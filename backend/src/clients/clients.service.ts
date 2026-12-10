import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { pick, pageParams } from '../common/pick';

@Injectable()
export class ClientsService {
  constructor(private prisma: PrismaService) {}

  async findAll(tenantId: string, query: { page?: number; limit?: number; search?: string }) {
    const { page, limit, skip } = pageParams(query);
    const where: any = { tenantId };
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { document: { contains: query.search, mode: 'insensitive' } },
        { contract: { contains: query.search, mode: 'insensitive' } },
        { code: { contains: query.search, mode: 'insensitive' } },
        { pppoeLogin: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const [data, total] = await Promise.all([
      this.prisma.client.findMany({
        where, skip, take: limit, orderBy: { createdAt: 'desc' },
        include: { _count: { select: { devices: true } } },
      }),
      this.prisma.client.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(id: string) {
    const client = await this.prisma.client.findUnique({
      where: { id },
      include: { devices: { orderBy: { lastContact: 'desc' } } },
    });
    if (!client) throw new NotFoundException('Client not found');
    return client;
  }

  async create(data: any, tenantId: string) {
    return this.prisma.client.create({ data: { ...this.clean(data, true), tenantId } as any });
  }

  async update(id: string, data: any, tenantId?: string) {
    const client = await this.prisma.client.findFirst({ where: { id, ...(tenantId && { tenantId }) } });
    if (!client) throw new NotFoundException('Client not found');
    return this.prisma.client.update({ where: { id }, data: this.clean(data, false) as any });
  }

  async remove(id: string, tenantId?: string) {
    const client = await this.prisma.client.findFirst({ where: { id, ...(tenantId && { tenantId }) } });
    if (!client) throw new NotFoundException('Client not found');
    const n = await this.prisma.client.findUnique({ where: { id }, include: { _count: { select: { devices: true } } } }) as any;
    if (n._count.devices > 0) throw new ConflictException('Cliente possui equipamentos vinculados. Desvincule os equipamentos antes de excluir.');
    await this.prisma.client.delete({ where: { id } });
    return { message: 'Client removed' };
  }

  /** Só campos editáveis pelo usuário. */
  private clean(data: any, creating: boolean): Record<string, any> {
    const out: Record<string, any> = pick(data, ['name', 'document', 'contract', 'email', 'phone', 'plan', 'isActive', 'code', 'address', 'city', 'planPrice', 'dueDay', 'pppoeLogin']);
    if (typeof out.pppoeLogin === 'string') out.pppoeLogin = out.pppoeLogin.trim() || null;
    if (creating && !String(out.name || '').trim()) throw new BadRequestException('Informe o nome do cliente');
    if ('planPrice' in out) {
      const raw = out.planPrice === null || out.planPrice === '' ? null : String(out.planPrice).replace(/[^\d,.-]/g, '');
      // "149,90" ou "1.149,90" (padrão brasileiro) ou "149.90"
      const normalized = raw === null ? null : raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
      const price = normalized === null ? null : Number(normalized);
      if (price !== null && (!Number.isFinite(price) || price < 0)) throw new BadRequestException('Valor do plano inválido');
      out.planPrice = price;
    }
    if ('dueDay' in out) {
      const day = out.dueDay === null || out.dueDay === '' ? null : parseInt(String(out.dueDay), 10);
      if (day !== null && !(day >= 1 && day <= 31)) throw new BadRequestException('Dia de vencimento deve ser entre 1 e 31');
      out.dueDay = day;
    }
    return out;
  }
}
