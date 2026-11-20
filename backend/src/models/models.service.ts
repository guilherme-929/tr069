import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { pick, pageParams } from '../common/pick';

@Injectable()
export class ModelsService {
  constructor(private prisma: PrismaService) {}

  async findAll(tenantId: string, query: { page?: number; limit?: number; search?: string }) {
    const { page, limit, skip } = pageParams(query);
    const where: any = { tenantId };
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { manufacturer: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const [data, total] = await Promise.all([
      this.prisma.deviceModel.findMany({
        where, skip, take: limit, orderBy: { createdAt: 'desc' },
        include: {
          _count: { select: { devices: true, firmwares: true } },
          firmwares: { where: { status: 'LATEST' }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, version: true } },
        },
      }),
      this.prisma.deviceModel.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(id: string) {
    const model = await this.prisma.deviceModel.findUnique({
      where: { id },
      include: {
        firmwares: { orderBy: { createdAt: 'desc' } },
        devices: { take: 5, orderBy: { lastContact: 'desc' } },
      },
    });
    if (!model) throw new NotFoundException('Model not found');
    return model;
  }

  async create(data: any, tenantId: string) {
    return this.prisma.deviceModel.create({ data: { ...this.clean(data, true), tenantId } as any });
  }

  async update(id: string, data: any, tenantId?: string) {
    const model = await this.prisma.deviceModel.findFirst({ where: { id, ...(tenantId && { tenantId }) } });
    if (!model) throw new NotFoundException('Model not found');
    return this.prisma.deviceModel.update({ where: { id }, data: this.clean(data, false) as any });
  }

  async remove(id: string, tenantId?: string) {
    const model = await this.prisma.deviceModel.findFirst({ where: { id, ...(tenantId && { tenantId }) } });
    if (!model) throw new NotFoundException('Model not found');
    const n = await this.prisma.deviceModel.findUnique({ where: { id }, include: { _count: { select: { devices: true, firmwares: true } } } }) as any;
    if ((n._count.devices + (n._count as any).firmwares || 0) > 0) throw new ConflictException('Modelo possui equipamentos ou firmwares vinculados e não pode ser excluído.');
    await this.prisma.deviceModel.delete({ where: { id } });
    return { message: 'Model removed' };
  }

  /** Só campos editáveis pelo usuário. */
  private clean(data: any, creating: boolean): Record<string, any> {
    const out: Record<string, any> = pick(data, ['manufacturer', 'name', 'hwVersion', 'dataModel', 'description', 'defaultParameters', 'defaultAcsUrl', 'provisioningScript']);
    if (creating && (!out.manufacturer || !out.name)) throw new BadRequestException('Informe fabricante e nome do modelo');
    return out;
  }
}
