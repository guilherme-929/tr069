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
    const out: Record<string, any> = pick(data, ['name', 'document', 'contract', 'email', 'phone', 'plan', 'isActive']);
    if (creating && !String(out.name || '').trim()) throw new BadRequestException('Informe o nome do cliente');
    return out;
  }
}
