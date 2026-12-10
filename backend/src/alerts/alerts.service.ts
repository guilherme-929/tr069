import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../common/prisma.service';
import { WebsocketGateway } from '../websocket/websocket.gateway';
import { AlertSeverity, AlertType } from '@prisma/client';

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    private prisma: PrismaService,
    private ws: WebsocketGateway,
  ) {}

  async findAll(tenantId: string, query: { page?: number; limit?: number; resolved?: string; severity?: string }) {
    const page = Math.max(parseInt(String(query.page ?? 1), 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(String(query.limit ?? 20), 10) || 20, 1), 200);
    const skip = (page - 1) * limit;
    const where: any = { tenantId };
    if (query.resolved === 'true') where.resolved = true;
    if (query.resolved === 'false') where.resolved = false;
    if (query.severity) where.severity = query.severity;

    const [data, total] = await Promise.all([
      this.prisma.alert.findMany({
        where, skip, take: limit, orderBy: { createdAt: 'desc' },
        include: { device: { select: { serial: true, modelName: true } } },
      }),
      this.prisma.alert.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async resolve(id: string) {
    return this.prisma.alert.update({
      where: { id },
      data: { resolved: true },
    });
  }

  async create(data: {
    type: AlertType;
    severity: AlertSeverity;
    title: string;
    message?: string;
    deviceId?: string;
    tenantId: string;
  }) {
    const alert = await this.prisma.alert.create({ data });
    this.ws.broadcast('alert:new', alert);
    return alert;
  }

  /**
   * Margem para considerar um equipamento offline. O Inform periódico padrão é
   * de 300 s; com limite de 5 min qualquer atraso de rede gerava alerta falso.
   */
  private offlineThresholdMs(): number {
    const min = parseInt(process.env.DEVICE_OFFLINE_THRESHOLD_MIN || '15', 10);
    return (Number.isFinite(min) && min > 0 ? min : 15) * 60 * 1000;
  }

  @Cron('*/1 * * * *')
  async checkOfflineDevices() {
    const now = Date.now();
    // Nunca carregar Device.parameters aqui: a árvore tem MBs por equipamento e,
    // multiplicada por centenas de alertas, estoura o limite de string do Prisma.
    const deviceSelect = { id: true, serial: true, tenantId: true, lastContact: true, createdAt: true } as const;

    // 1) Equipamentos que voltaram a falar com o ACS: resolve alertas de offline abertos.
    const recovered = await this.prisma.alert.updateMany({
      where: { type: 'DEVICE_OFFLINE', resolved: false, device: { status: 'ONLINE' } },
      data: { resolved: true },
    });
    if (recovered.count) this.logger.log(`${recovered.count} alerta(s) de offline resolvido(s) — equipamento voltou`);

    // 2) Equipamentos ONLINE sem contato além do limite → OFFLINE + um único alerta aberto.
    const offlineDevices = await this.prisma.device.findMany({
      where: { status: 'ONLINE', lastContact: { lt: new Date(now - this.offlineThresholdMs()) } },
      select: deviceSelect,
    });

    for (const device of offlineDevices) {
      await this.prisma.device.update({ where: { id: device.id }, data: { status: 'OFFLINE' } });

      const open = await this.prisma.alert.count({
        where: { deviceId: device.id, type: 'DEVICE_OFFLINE', resolved: false },
      });
      if (open) continue;

      const elapsed = now - (device.lastContact?.getTime() || 0);
      await this.create({
        type: 'DEVICE_OFFLINE',
        severity: elapsed > 24 * 60 * 60 * 1000 ? 'CRITICAL' : 'WARNING',
        title: `Device ${device.serial} went offline`,
        message: `Last contact: ${device.lastContact?.toISOString()}. Elapsed: ${Math.round(elapsed / 60000)} min`,
        deviceId: device.id,
        tenantId: device.tenantId,
      });
    }

    // 3) Escala para CRITICAL os alertas de offline com mais de 24h sem contato.
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const toEscalate = await this.prisma.alert.findMany({
      where: { type: 'DEVICE_OFFLINE', resolved: false, severity: 'WARNING', createdAt: { lt: new Date(dayAgo) } },
      select: { id: true, createdAt: true, device: { select: { serial: true, lastContact: true } } },
      take: 500,
    });

    for (const alert of toEscalate) {
      if (!alert.device) continue;
      const last = alert.device.lastContact?.getTime() || alert.createdAt.getTime();
      if (last < dayAgo) {
        await this.prisma.alert.update({
          where: { id: alert.id },
          data: { severity: 'CRITICAL', title: `[CRITICAL] Device ${alert.device.serial} offline > 24h` },
        });
        this.ws.broadcast('alert:update', { id: alert.id, severity: 'CRITICAL' });
      }
    }

    // 4) Equipamentos cadastrados há >30 min que nunca conectaram.
    const neverConnected = await this.prisma.device.findMany({
      where: { lastContact: null, createdAt: { lt: new Date(now - 30 * 60 * 1000) } },
      select: deviceSelect,
    });

    for (const device of neverConnected) {
      const existingAlert = await this.prisma.alert.findFirst({
        where: { deviceId: device.id, type: 'DEVICE_OFFLINE', resolved: false, message: { contains: 'never connected' } },
        select: { id: true },
      });
      if (!existingAlert) {
        await this.create({
          type: 'DEVICE_OFFLINE',
          severity: 'WARNING',
          title: `Device ${device.serial} never connected`,
          message: `Device created ${device.createdAt.toISOString()} but never connected to ACS`,
          deviceId: device.id,
          tenantId: device.tenantId,
        });
      }
    }
  }

  @Cron('0 6 * * *')
  async checkOldFirmware() {
    const devices = await this.prisma.device.findMany({
      where: { firmware: { status: { not: 'LATEST' } } },
      select: { id: true, serial: true, tenantId: true, firmwareVersion: true, firmware: { select: { status: true } } },
    });

    for (const device of devices) {
      if (device.firmware && device.firmware.status !== 'LATEST') {
        await this.create({
          type: 'OLD_FIRMWARE',
          severity: 'INFO',
          title: `Device ${device.serial} has outdated firmware`,
          message: `Current: ${device.firmwareVersion}`,
          deviceId: device.id,
          tenantId: device.tenantId,
        });
      }
    }
  }
}
