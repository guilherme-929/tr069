import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { pick, pageParams } from '../common/pick';

@Injectable()
export class FirmwareService {
  constructor(private prisma: PrismaService) {}

  async findAll(tenantId: string, query: { page?: number; limit?: number; modelId?: string }) {
    const { page, limit, skip } = pageParams(query);
    const where: any = { tenantId };
    if (query.modelId) where.modelId = query.modelId;

    const [data, total] = await Promise.all([
      this.prisma.firmware.findMany({
        where, skip, take: limit, orderBy: { createdAt: 'desc' },
        include: { model: true, _count: { select: { devices: true } } },
      }),
      this.prisma.firmware.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(id: string) {
    const firmware = await this.prisma.firmware.findUnique({
      where: { id },
      include: { model: true },
    });
    if (!firmware) throw new NotFoundException('Firmware not found');
    return firmware;
  }

  async create(data: any, tenantId: string) {
    return this.prisma.firmware.create({ data: { ...this.clean(data, true), tenantId } as any });
  }

  async update(id: string, data: any, tenantId?: string) {
    const firmware = await this.prisma.firmware.findFirst({ where: { id, ...(tenantId && { tenantId }) } });
    if (!firmware) throw new NotFoundException('Firmware not found');
    return this.prisma.firmware.update({ where: { id }, data: this.clean(data, false) as any });
  }

  async remove(id: string, tenantId?: string) {
    const firmware = await this.prisma.firmware.findFirst({ where: { id, ...(tenantId && { tenantId }) } });
    if (!firmware) throw new NotFoundException('Firmware not found');
    const n = await this.prisma.firmware.findUnique({ where: { id }, include: { _count: { select: { devices: true } } } }) as any;
    if (n._count.devices > 0) throw new ConflictException('Firmware está associado a equipamentos e não pode ser excluído. Marque como "Descontinuado".');
    await this.prisma.firmware.delete({ where: { id } });
    return { message: 'Firmware removed' };
  }

  /** Só campos editáveis pelo usuário. */
  private clean(data: any, creating: boolean): Record<string, any> {
    const out: Record<string, any> = pick(data, ['version', 'changelog', 'status', 'fileName', 'fileSize', 'filePath', 'modelId']);
    if (out.filePath !== undefined && out.filePath !== null && out.filePath !== '' && !/^https?:\/\//i.test(String(out.filePath))) {
      throw new BadRequestException('A URL do arquivo deve começar com http:// ou https://');
    }
    if (out.fileSize !== undefined && out.fileSize !== null) out.fileSize = parseInt(String(out.fileSize), 10) || null;
    if (creating && (!out.version || !out.modelId)) throw new BadRequestException('Informe a versão e o modelo');
    return out;
  }
}
