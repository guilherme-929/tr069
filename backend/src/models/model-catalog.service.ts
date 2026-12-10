import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DeviceModel, HomologationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { OuiService } from './oui.service';
import { buildProfile, ModelProfile } from './model-profile';
import { firmwareList, isFirmwareApproved, normalizeFirmware, PILOT_TAG } from './homologation-gate';

export { PILOT_TAG };

export type CheckState = 'ok' | 'warn' | 'fail' | 'pending';
export interface HomologationCheck {
  id: string;
  label: string;
  category: string;
  state: CheckState;
  evidence: string;
}

/** Formato portátil do catálogo (sem IDs nem dados de tenant). */
export interface CatalogEntry {
  manufacturer: string;
  name: string;
  hardwareModelName?: string | null;
  hwVersion?: string | null;
  oui?: string | null;
  dataModel: string;
  homologationStatus: HomologationStatus;
  homologationNotes?: string | null;
  approvedFirmwares?: string[] | null;
  defaultParameters?: Record<string, string> | null;
  unsupportedParameters?: string[] | null;
  capabilities?: ModelProfile | null;
}

const RECENT_MS = 15 * 60 * 1000;

@Injectable()
export class ModelCatalogService {
  private readonly logger = new Logger(ModelCatalogService.name);
  /** tenant|fabricante|productclass → modelId (evita uma consulta por Inform) */
  private cache = new Map<string, { id: string; at: number }>();

  constructor(private prisma: PrismaService, private oui: OuiService) {}

  private key(tenantId: string, manufacturer: string, productClass: string) {
    return `${tenantId}|${manufacturer.trim().toLowerCase()}|${productClass.trim().toLowerCase()}`;
  }

  /**
   * Modelo do equipamento pela identidade do Inform (fabricante + ProductClass).
   * Se não existir, cria um modelo novo "aguardando revisão" com o nome real —
   * nunca reaproveita outro modelo do mesmo fabricante.
   */
  async resolveForDevice(input: {
    tenantId: string;
    manufacturer: string;
    productClass: string;
    oui?: string;
    serial?: string;
    parameters?: Record<string, any>;
  }): Promise<DeviceModel | null> {
    const manufacturer = (input.manufacturer || '').trim();
    const productClass = (input.productClass || '').trim();
    if (!manufacturer || !productClass) return null;

    const k = this.key(input.tenantId, manufacturer, productClass);
    const hit = this.cache.get(k);
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) {
      const m = await this.prisma.deviceModel.findUnique({ where: { id: hit.id } });
      if (m) return m;
    }

    const params = input.parameters || {};
    const hardwareModelName = String(params['Device.DeviceInfo.ModelName'] || params['InternetGatewayDevice.DeviceInfo.ModelName'] || '') || null;

    let model = await this.prisma.deviceModel.findFirst({
      where: {
        tenantId: input.tenantId,
        manufacturer: { equals: manufacturer, mode: 'insensitive' },
        name: { equals: productClass, mode: 'insensitive' },
      },
    });

    if (!model) {
      const profile = buildProfile(params);
      try {
        model = await this.prisma.deviceModel.create({
          data: {
            tenantId: input.tenantId,
            manufacturer,
            name: productClass,
            hardwareModelName,
            oui: (input.oui || profile.oui || '').toUpperCase() || null,
            hwVersion: profile.hardwareVersion || undefined,
            dataModel: profile.dataModel === 'unknown' ? 'TR-181' : profile.dataModel,
            description: `Detectado automaticamente${input.serial ? ` no equipamento ${input.serial}` : ''}`,
            catalogSource: 'AUTO',
            homologationStatus: 'PENDING_REVIEW',
          },
        });
        this.logger.warn(`[HOMOLOG] Novo modelo detectado: ${manufacturer} ${productClass} — aguardando homologação`);
      } catch (err) {
        // Corrida entre dois Informs simultâneos: o outro já criou.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          model = await this.prisma.deviceModel.findFirst({
            where: { tenantId: input.tenantId, manufacturer, name: productClass },
          });
        } else {
          throw err;
        }
      }
    }

    if (model) this.cache.set(k, { id: model.id, at: Date.now() });
    return model;
  }

  invalidate() {
    this.cache.clear();
  }

  /** Equipamento de referência: o que falou com o ACS mais recentemente. */
  private async referenceDevice(modelId: string) {
    return this.prisma.device.findFirst({
      where: { modelId },
      orderBy: { lastInform: 'desc' },
      select: { id: true, serial: true, parameters: true, lastInform: true, status: true, firmwareVersion: true, tags: true },
    });
  }

  /** Recalcula o perfil de capacidades a partir do equipamento de referência. */
  async refreshProfile(modelId: string): Promise<ModelProfile | null> {
    const ref = await this.referenceDevice(modelId);
    if (!ref) return null;
    const profile = buildProfile((ref.parameters as Record<string, any>) || {});
    if (profile.totalParameters === 0) return null;
    await this.prisma.deviceModel.update({
      where: { id: modelId },
      data: {
        capabilities: profile as any,
        ...(profile.oui && { oui: profile.oui.toUpperCase() }),
        ...(profile.hardwareModelName && { hardwareModelName: profile.hardwareModelName }),
      },
    });
    return profile;
  }

  /**
   * Painel de homologação: perfil detectado + verificação automática de cada
   * item do checklist com a evidência encontrada.
   */
  async homologationReport(modelId: string) {
    const model = await this.prisma.deviceModel.findUnique({ where: { id: modelId } });
    if (!model) throw new NotFoundException('Modelo não encontrado');

    const devices = await this.prisma.device.findMany({
      where: { modelId },
      orderBy: { lastInform: 'desc' },
      take: 50,
      select: { id: true, serial: true, status: true, lastInform: true, firmwareVersion: true, tags: true, ipAddress: true, wanIp: true },
    });
    const profile = await this.refreshProfile(modelId);
    const ref = devices[0];
    const deviceIds = devices.map((d) => d.id);

    const taskCount = (type: string | string[], status: 'COMPLETED' | 'FAILED') =>
      deviceIds.length
        ? this.prisma.task.count({ where: { deviceId: { in: deviceIds }, type: Array.isArray(type) ? { in: type } : type, status } })
        : Promise.resolve(0);

    const [gpvOk, gpvFail, setOk, setFail, rebootOk, recentEvents, lastFailure] = await Promise.all([
      taskCount('GetParameterValues', 'COMPLETED'),
      taskCount('GetParameterValues', 'FAILED'),
      taskCount(['SetParameterValues', 'Provision'], 'COMPLETED'),
      taskCount(['SetParameterValues', 'Provision'], 'FAILED'),
      taskCount('Reboot', 'COMPLETED'),
      ref ? this.prisma.event.count({ where: { deviceId: ref.id, createdAt: { gte: new Date(Date.now() - RECENT_MS) } } }) : 0,
      deviceIds.length
        ? this.prisma.task.findFirst({ where: { deviceId: { in: deviceIds }, status: 'FAILED' }, orderBy: { updatedAt: 'desc' }, select: { type: true, error: true, updatedAt: true } })
        : null,
    ]);

    const checks: HomologationCheck[] = [];
    const add = (id: string, label: string, category: string, state: CheckState, evidence: string) =>
      checks.push({ id, label, category, state, evidence });

    const informAge = ref?.lastInform ? Date.now() - ref.lastInform.getTime() : Infinity;
    add('inform', 'Inform periódico chegando', 'connectivity',
      !ref ? 'pending' : informAge < RECENT_MS ? 'ok' : 'fail',
      !ref ? 'Nenhum equipamento deste modelo conectou ainda' : `Último Inform de ${ref.serial}: ${ref.lastInform?.toISOString() ?? 'nunca'}`);

    add('discovery', 'Árvore de parâmetros descoberta', 'discovery',
      !profile ? 'pending' : profile.totalParameters > 50 ? 'ok' : 'warn',
      profile ? `${profile.totalParameters} parâmetros · ${profile.dataModel}` : 'Aguardando primeira leitura completa');

    add('gpv', 'Leitura de parâmetros (GetParameterValues) sem falha', 'discovery',
      gpvOk === 0 ? 'pending' : gpvFail > 0 ? 'warn' : 'ok',
      `${gpvOk} leitura(s) concluída(s), ${gpvFail} com falha`);

    const w24 = profile?.primaryWifi['2.4GHz'];
    const w5 = profile?.primaryWifi['5GHz'];
    add('wifi24', 'Wi-Fi 2.4 GHz mapeado', 'wifi', !profile ? 'pending' : w24 ? 'ok' : 'fail',
      w24 ? `"${w24.ssid}" em ${w24.ssidPath}${w24.passwordPath ? '' : ' · caminho da senha não encontrado'}` : 'Nenhuma rede 2.4 GHz identificada');
    add('wifi5', 'Wi-Fi 5 GHz mapeado', 'wifi', !profile ? 'pending' : w5 ? 'ok' : 'warn',
      w5 ? `"${w5.ssid}" em ${w5.ssidPath}${w5.passwordPath ? '' : ' · caminho da senha não encontrado'}` : 'Sem rádio 5 GHz (normal em modelos single-band)');

    add('connected', 'Dispositivos conectados (Hosts)', 'wifi', !profile ? 'pending' : profile.hostsCountPath ? 'ok' : 'warn',
      profile?.hostsCountPath ? `${profile.hostsCount ?? '?'} host(s) em ${profile.hostsCountPath}` : 'Tabela de hosts não encontrada');

    add('wan', 'WAN / PPPoE identificados', 'connectivity', !profile ? 'pending' : profile.pppUsernamePath || profile.wanIpPath ? 'ok' : 'warn',
      [profile?.pppUsernamePath && `PPP: ${profile.pppUsernamePath}`, profile?.wanIpPath && `IP: ${profile.wanIpPath}`].filter(Boolean).join(' · ') || 'Não encontrado');

    add('spv', 'Escrita de parâmetros (SetParameterValues)', 'config',
      setOk > 0 ? (setFail > 0 ? 'warn' : 'ok') : setFail > 0 ? 'fail' : 'pending',
      setOk || setFail ? `${setOk} escrita(s) concluída(s), ${setFail} com falha` : 'Ainda não testado — altere o Wi-Fi de um equipamento piloto');

    add('reboot', 'Reboot remoto', 'connectivity', rebootOk > 0 ? 'ok' : 'pending',
      rebootOk > 0 ? `${rebootOk} reboot(s) concluído(s)` : 'Ainda não testado');

    add('noloop', 'Sem loop de reconexão', 'stability', !ref ? 'pending' : recentEvents <= 6 ? 'ok' : 'fail',
      `${recentEvents} evento(s) nos últimos 15 min`);

    const expected = process.env.ACS_PUBLIC_URL ? `${process.env.ACS_PUBLIC_URL.replace(/\/+$/, '')}/cwmp` : null;
    const current = profile?.managementUrl || null;
    const sameUrl = !!(current && expected && current.replace(/\/cwmp\/?$/, '').replace(/\/+$/, '') === expected.replace(/\/cwmp$/, ''));
    add('acsurl', 'URL do ACS no equipamento', 'connectivity', !current ? 'pending' : sameUrl ? 'ok' : 'warn',
      !current ? 'Não lida ainda'
        : sameUrl ? current
        : `Equipamento usa ${current}; o padrão do sistema é ${expected ?? '(ACS_PUBLIC_URL não definido)'}. O provisionamento mantém a URL atual, que já funciona.`);

    // Firmwares em campo × firmwares aprovados
    const approvedList = firmwareList(model.approvedFirmwares);
    const fwMap = new Map<string, { version: string; devices: number; approved: boolean | null }>();
    for (const d of devices) {
      const v = (d.firmwareVersion || '').trim();
      if (!v) continue;
      const k = normalizeFirmware(v);
      const row = fwMap.get(k) || { version: v, devices: 0, approved: isFirmwareApproved(model, v) };
      row.devices++;
      fwMap.set(k, row);
    }
    const firmwares = [...fwMap.values()].sort((a, b) => b.devices - a.devices);
    for (const v of approvedList) {
      if (!fwMap.has(normalizeFirmware(v))) firmwares.push({ version: v, devices: 0, approved: true });
    }
    const unapproved = firmwares.filter((f) => f.approved === false && f.devices > 0);
    if (model.homologationStatus === 'APPROVED' && approvedList.length) {
      add('firmware', 'Firmware dos equipamentos homologado', 'firmware', unapproved.length ? 'warn' : 'ok',
        unapproved.length
          ? `${unapproved.reduce((n, f) => n + f.devices, 0)} equipamento(s) com firmware não homologado: ${unapproved.map((f) => f.version).join(', ')}. Eles não recebem provisionamento até um piloto validar e o firmware ser aprovado.`
          : `Aprovado para: ${approvedList.join(', ')}`);
    } else {
      add('firmware', 'Firmware identificado', 'firmware', !firmwares.length ? 'pending' : firmwares.length > 1 ? 'warn' : 'ok',
        !firmwares.length ? 'Versão ainda não lida'
          : firmwares.length > 1 ? `${firmwares.length} versões em campo: ${firmwares.map((f) => f.version).join(', ')}. A aprovação vale só para as versões marcadas.`
          : `${firmwares[0].version} — a aprovação valerá para esta versão`);
    }

    const blocking = checks.filter((c) => c.state === 'fail').length;
    const pendingCount = checks.filter((c) => c.state === 'pending').length;

    return {
      model: {
        ...model,
        vendorName: this.oui.lookup(model.oui || profile?.oui),
      },
      profile,
      devices: devices.map((d) => ({ ...d, pilot: d.tags?.includes(PILOT_TAG) ?? false, firmwareApproved: isFirmwareApproved(model, d.firmwareVersion) })),
      firmwares,
      checks,
      lastFailure,
      summary: {
        ok: checks.filter((c) => c.state === 'ok').length,
        warn: checks.filter((c) => c.state === 'warn').length,
        fail: blocking,
        pending: pendingCount,
        readyToApprove: blocking === 0 && !!ref,
      },
    };
  }

  /** Marca/desmarca um equipamento como piloto (recebe provisionamento enquanto o modelo está em teste). */
  async setPilot(modelId: string, deviceId: string, enabled: boolean) {
    const device = await this.prisma.device.findFirst({ where: { id: deviceId, modelId }, select: { id: true, tags: true } });
    if (!device) throw new NotFoundException('Equipamento não pertence a este modelo');
    const tags = new Set(device.tags || []);
    if (enabled) tags.add(PILOT_TAG);
    else tags.delete(PILOT_TAG);
    await this.prisma.device.update({ where: { id: deviceId }, data: { tags: [...tags] } });

    // Piloto só faz sentido em teste: move o modelo de "aguardando" para "em teste".
    if (enabled) {
      await this.prisma.deviceModel.updateMany({
        where: { id: modelId, homologationStatus: 'PENDING_REVIEW' },
        data: { homologationStatus: 'IN_TESTING' },
      });
    }
    return { deviceId, pilot: enabled };
  }

  // ── Catálogo portátil: leva homologações de uma instalação para outra ──

  async exportCatalog(tenantId: string, onlyDecided = true): Promise<{ version: 1; exportedAt: string; models: CatalogEntry[] }> {
    const models = await this.prisma.deviceModel.findMany({
      where: { tenantId, ...(onlyDecided && { homologationStatus: { in: ['APPROVED', 'REJECTED'] } }) },
      orderBy: [{ manufacturer: 'asc' }, { name: 'asc' }],
    });
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      models: models.map((m) => ({
        manufacturer: m.manufacturer,
        name: m.name,
        hardwareModelName: m.hardwareModelName,
        hwVersion: m.hwVersion,
        oui: m.oui,
        dataModel: m.dataModel,
        homologationStatus: m.homologationStatus,
        homologationNotes: m.homologationNotes,
        approvedFirmwares: firmwareList(m.approvedFirmwares),
        defaultParameters: m.defaultParameters as any,
        unsupportedParameters: m.unsupportedParameters as any,
        capabilities: m.capabilities as any,
      })),
    };
  }

  /**
   * Importa um catálogo. Modelos já homologados localmente não são sobrescritos,
   * a menos que `overwrite` seja verdadeiro.
   */
  async importCatalog(tenantId: string, body: any, userId?: string, overwrite = false) {
    const entries: any[] = Array.isArray(body?.models) ? body.models : Array.isArray(body) ? body : [];
    if (!entries.length) throw new BadRequestException('Arquivo de catálogo vazio ou inválido');
    const statuses = new Set<string>(Object.values(HomologationStatus));
    const result = { created: 0, updated: 0, skipped: 0, invalid: 0 };

    for (const e of entries) {
      const manufacturer = String(e?.manufacturer || '').trim();
      const name = String(e?.name || '').trim();
      if (!manufacturer || !name || (e.homologationStatus && !statuses.has(e.homologationStatus))) {
        result.invalid++;
        continue;
      }
      const data = {
        hardwareModelName: e.hardwareModelName || null,
        hwVersion: e.hwVersion || null,
        oui: e.oui ? String(e.oui).toUpperCase() : null,
        dataModel: e.dataModel === 'TR-098' ? 'TR-098' : 'TR-181',
        homologationStatus: (e.homologationStatus || 'PENDING_REVIEW') as HomologationStatus,
        homologationNotes: e.homologationNotes || null,
        approvedFirmwares: firmwareList(e.approvedFirmwares),
        defaultParameters: this.stringMap(e.defaultParameters),
        unsupportedParameters: Array.isArray(e.unsupportedParameters) ? e.unsupportedParameters.map(String) : undefined,
        capabilities: e.capabilities && typeof e.capabilities === 'object' ? e.capabilities : undefined,
        catalogSource: 'IMPORT',
        ...(e.homologationStatus === 'APPROVED' || e.homologationStatus === 'REJECTED'
          ? { homologatedAt: new Date(), homologatedBy: userId }
          : {}),
      };
      const existing = await this.prisma.deviceModel.findFirst({
        where: { tenantId, manufacturer: { equals: manufacturer, mode: 'insensitive' }, name: { equals: name, mode: 'insensitive' } },
      });
      if (!existing) {
        await this.prisma.deviceModel.create({ data: { ...data, tenantId, manufacturer, name } as any });
        result.created++;
      } else if (overwrite || existing.homologationStatus === 'PENDING_REVIEW') {
        await this.prisma.deviceModel.update({ where: { id: existing.id }, data: data as any });
        result.updated++;
      } else {
        result.skipped++;
      }
    }
    this.invalidate();
    return result;
  }

  private stringMap(v: any): Record<string, string> | undefined {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(v)) {
      // ManagementServer.* define para qual ACS o CPE fala: nunca vem de catálogo importado.
      if (/\.ManagementServer\./.test(k)) continue;
      if (/^(Device|InternetGatewayDevice)\./.test(k) && (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')) {
        out[k] = String(val);
      }
    }
    return out;
  }
}
