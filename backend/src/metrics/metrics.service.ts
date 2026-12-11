import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { collectorIntervalMinutes } from '../acs/genieacs/collector-provision';
import { CpeSnapshot, RX_LIMITS } from './cpe-snapshot';

const DAY_MS = 86_400_000;
const TZ = process.env.DISPLAY_TZ || 'America/Sao_Paulo';
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
/** "2026-12-09" no fuso do provedor. */
const dayKey = (d: Date) => dayFmt.format(d);

const UINT32 = 2 ** 32;
/** Diferença de um contador de bytes tratando reinício do CPE e estouro de 32 bits. */
function counterDelta(prev: number, cur: number): number {
  if (cur >= prev) return cur - prev;
  if (prev < UINT32 && prev > UINT32 / 2) return cur + UINT32 - prev; // estouro
  return cur; // CPE reiniciou: contador recomeçou do zero
}

const n = (v: bigint | number | null | undefined) => (v === null || v === undefined ? null : Number(v));
const NEVER_CONNECTED = { not: { contains: 'never connected' } } as const;

export function clampDays(raw: any, def = 7): number {
  const d = parseInt(String(raw ?? def), 10);
  return Number.isFinite(d) ? Math.min(Math.max(d, 1), 30) : def;
}

@Injectable()
export class MetricsService {
  private readonly logger = new Logger('Metrics');
  private lastWindow = 0;
  private collecting = false;

  constructor(private prisma: PrismaService) {}

  // ================================================================ COLETA

  /** A cada minuto verifica se abriu uma nova janela de coleta (padrão 15 min). */
  @Cron('* * * * *')
  async collectTick() {
    const ms = collectorIntervalMinutes() * 60_000;
    const win = Math.floor(Date.now() / ms);
    if (win === this.lastWindow || this.collecting) return;
    this.collecting = true;
    try {
      const at = new Date(win * ms);
      // Reinício do backend no meio da janela: não duplica a coleta
      const exists = await this.prisma.deviceMetric.findFirst({ where: { createdAt: { gte: at } }, select: { id: true } });
      if (!exists) await this.collect(at, ms);
      this.lastWindow = win;
    } catch (err: any) {
      this.logger.error(`Coleta falhou: ${err.message}`);
    } finally {
      this.collecting = false;
    }
  }

  private async collect(at: Date, windowMs: number) {
    const devices = await this.prisma.device.findMany({
      select: { id: true, tenantId: true, status: true, snapshot: true, uptime: true },
    });
    if (devices.length === 0) return;
    // Medida só conta se foi lida nesta janela ou na anterior
    const freshAfter = at.getTime() - 2 * windowMs;
    const rows: Prisma.DeviceMetricCreateManyInput[] = devices.map((d) => {
      const online = d.status === 'ONLINE';
      const s = (d.snapshot || {}) as CpeSnapshot;
      const fresh = online && !!s.readAt && Date.parse(s.readAt) >= freshAfter;
      const val = <T>(v: T | undefined): T | null => (fresh && v !== undefined ? v : null);
      return {
        deviceId: d.id,
        tenantId: d.tenantId,
        createdAt: at,
        online,
        rxPower: val(s.rx),
        txPower: val(s.tx),
        temperature: val(s.temperature),
        bytesIn: fresh && s.bytesIn !== undefined ? BigInt(Math.round(s.bytesIn)) : null,
        bytesOut: fresh && s.bytesOut !== undefined ? BigInt(Math.round(s.bytesOut)) : null,
        hosts: val(s.hosts),
        hostsWifi: val(s.hostsWifi),
        wifi24: val(s.wifi24),
        wifi5: val(s.wifi5),
        uptime: online ? d.uptime || null : null,
      };
    });
    for (let i = 0; i < rows.length; i += 1000) {
      await this.prisma.deviceMetric.createMany({ data: rows.slice(i, i + 1000) });
    }
    this.logger.log(`Coleta ${at.toISOString()}: ${rows.length} CPE(s), ${rows.filter((r) => r.rxPower !== null).length} com sinal óptico`);
  }

  @Cron('30 3 * * *')
  async purge() {
    const days = parseInt(process.env.METRICS_RETENTION_DAYS || '35', 10) || 35;
    const { count } = await this.prisma.deviceMetric.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - days * DAY_MS) } } });
    if (count) this.logger.log(`${count} coleta(s) com mais de ${days} dias removida(s)`);
  }

  // ============================================================ HISTÓRICO CPE

  async deviceHistory(tenantId: string, deviceId: string, days: number) {
    const device = await this.prisma.device.findFirst({ where: { id: deviceId, tenantId }, select: { id: true } });
    if (!device) throw new NotFoundException('Device not found');
    const since = new Date(Date.now() - days * DAY_MS);

    const [samples, boots, drops, firmware] = await Promise.all([
      this.prisma.deviceMetric.findMany({
        where: { deviceId, createdAt: { gte: since } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true, online: true, rxPower: true, txPower: true, temperature: true, bytesIn: true, bytesOut: true, hosts: true, hostsWifi: true, wifi24: true, wifi5: true },
      }),
      this.prisma.event.findMany({
        where: { deviceId, createdAt: { gte: since }, code: { contains: '1 BOOT' } },
        orderBy: { createdAt: 'desc' }, select: { createdAt: true, code: true },
      }),
      this.prisma.alert.findMany({
        where: { deviceId, type: 'DEVICE_OFFLINE', createdAt: { gte: since }, message: NEVER_CONNECTED },
        orderBy: { createdAt: 'desc' }, select: { createdAt: true, message: true },
      }),
      this.prisma.event.findMany({
        where: { deviceId, createdAt: { gte: since }, code: 'FIRMWARE_CHANGED' },
        orderBy: { createdAt: 'desc' }, select: { createdAt: true, message: true },
      }),
    ]);

    // Uso de dados por dia: soma das diferenças entre coletas consecutivas
    const usage = new Map<string, { download: number; upload: number }>();
    for (let t = since.getTime(); t <= Date.now(); t += DAY_MS) usage.set(dayKey(new Date(t)), { download: 0, upload: 0 });
    usage.set(dayKey(new Date()), usage.get(dayKey(new Date())) || { download: 0, upload: 0 });
    let prev: { in: number; out: number | null } | null = null;
    for (const s of samples) {
      const bin = n(s.bytesIn);
      if (bin === null) { if (!s.online) prev = null; continue; }
      const bout = n(s.bytesOut);
      if (prev) {
        const day = usage.get(dayKey(s.createdAt)) || { download: 0, upload: 0 };
        const dIn = counterDelta(prev.in, bin);
        const dOut = bout !== null && prev.out !== null ? counterDelta(prev.out, bout) : 0;
        if (dIn < 1e13) day.download += dIn; // descarta saltos absurdos (troca de contador)
        if (dOut < 1e13) day.upload += dOut;
        usage.set(dayKey(s.createdAt), day);
      }
      prev = { in: bin, out: bout };
    }
    const usageRows = [...usage.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, u]) => ({ day, ...u }));

    const online = samples.filter((s) => s.online).length;
    const hostVals = samples.map((s) => s.hosts).filter((h): h is number => h !== null);
    const rxVals = samples.map((s) => s.rxPower).filter((r): r is number => r !== null);

    const events = [
      ...boots.map((e) => ({ at: e.createdAt, kind: e.code.includes('BOOTSTRAP') ? 'bootstrap' : 'reboot' })),
      ...drops.map((a) => ({ at: a.createdAt, kind: 'drop' })),
      ...firmware.map((e) => ({ at: e.createdAt, kind: 'firmware', detail: e.message })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime());

    return {
      days,
      since,
      collectMinutes: collectorIntervalMinutes(),
      lastCollectAt: samples.at(-1)?.createdAt ?? null,
      samples: samples.map((s) => ({
        t: s.createdAt, online: s.online, rx: s.rxPower, tx: s.txPower, temp: s.temperature, hosts: s.hosts, hostsWifi: s.hostsWifi, wifi24: s.wifi24, wifi5: s.wifi5,
      })),
      usage: usageRows,
      totals: {
        download: usageRows.reduce((a, r) => a + r.download, 0),
        upload: usageRows.reduce((a, r) => a + r.upload, 0),
      },
      availability: { pct: samples.length ? online / samples.length : null, online, total: samples.length },
      drops: drops.length,
      reboots: boots.length,
      hosts: { avg: hostVals.length ? hostVals.reduce((a, b) => a + b, 0) / hostVals.length : null, peak: hostVals.length ? Math.max(...hostVals) : null },
      rx: { min: rxVals.length ? Math.min(...rxVals) : null, max: rxVals.length ? Math.max(...rxVals) : null },
      bands: bandStats(samples),
      events,
    };
  }

  // ================================================================= PAINEL

  async park(tenantId: string, days: number) {
    const now = Date.now();
    const since = new Date(now - days * DAY_MS);
    const since24h = new Date(now - DAY_MS);
    const deviceWhere = { tenantId };

    const [total, online, newSince, dropped24h, openAlerts, series, signal, byModel, byFirmware, wifiRows] = await Promise.all([
      this.prisma.device.count({ where: deviceWhere }),
      this.prisma.device.count({ where: { ...deviceWhere, status: 'ONLINE' } }),
      this.prisma.device.count({ where: { ...deviceWhere, createdAt: { gte: since } } }),
      this.prisma.alert.groupBy({ by: ['deviceId'], where: { tenantId, type: 'DEVICE_OFFLINE', createdAt: { gte: since24h }, message: NEVER_CONNECTED } }),
      this.prisma.alert.count({ where: { tenantId, resolved: false } }),
      this.prisma.$queryRaw<{ t: Date; total: number; offline: number }[]>`
        SELECT "createdAt" AS t, COUNT(*)::int AS total, (COUNT(*) FILTER (WHERE NOT "online"))::int AS offline
        FROM "DeviceMetric" WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${since}
        GROUP BY "createdAt" ORDER BY "createdAt"`,
      this.prisma.$queryRaw<{ strong: number; ideal: number; limit: number; bad: number; none: number }[]>`
        SELECT
          (COUNT(*) FILTER (WHERE "status" = 'ONLINE' AND "rxPower" > ${RX_LIMITS.strong}))::int AS strong,
          (COUNT(*) FILTER (WHERE "status" = 'ONLINE' AND "rxPower" <= ${RX_LIMITS.strong} AND "rxPower" >= ${RX_LIMITS.ideal}))::int AS ideal,
          (COUNT(*) FILTER (WHERE "status" = 'ONLINE' AND "rxPower" < ${RX_LIMITS.ideal} AND "rxPower" >= ${RX_LIMITS.bad}))::int AS "limit",
          (COUNT(*) FILTER (WHERE "status" = 'ONLINE' AND "rxPower" < ${RX_LIMITS.bad}))::int AS bad,
          (COUNT(*) FILTER (WHERE "status" <> 'ONLINE' OR "rxPower" IS NULL))::int AS none
        FROM "Device" WHERE "tenantId" = ${tenantId}`,
      this.prisma.device.groupBy({ by: ['modelName'], where: deviceWhere, _count: { _all: true }, orderBy: { _count: { modelName: 'desc' } } }),
      this.prisma.device.groupBy({ by: ['modelName', 'firmwareVersion'], where: deviceWhere, _count: { _all: true }, orderBy: { _count: { modelName: 'desc' } }, take: 8 }),
      this.prisma.device.findMany({ where: { ...deviceWhere, status: 'ONLINE' }, select: { snapshot: true } }),
    ]);

    // ----- CPEs offline ao longo do período
    const totals = series.reduce((a, r) => ({ total: a.total + r.total, offline: a.offline + r.offline }), { total: 0, offline: 0 });
    const peak = series.reduce<{ offline: number; t: Date } | null>((best, r) => (!best || r.offline > best.offline ? { offline: r.offline, t: r.t } : best), null);

    // ----- Wi-Fi do parque
    const ch24: number[] = [];
    const ch5: number[] = [];
    for (const { snapshot } of wifiRows) {
      const s = (snapshot || {}) as CpeSnapshot;
      if (s.channel24) ch24.push(s.channel24);
      if (s.channel5) ch5.push(s.channel5);
    }
    const distribution = (list: number[]) => {
      const m = new Map<number, number>();
      for (const c of list) m.set(c, (m.get(c) || 0) + 1);
      return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([channel, count]) => ({ channel, count }));
    };
    const ch24Clean = ch24.filter((c) => [1, 6, 11].includes(c)).length;

    // ----- Eventos do período
    const [drops, reboots, firmwareChanges, resets, worse, droppers, bootCounts, dupPppoe] = await Promise.all([
      this.prisma.alert.count({ where: { tenantId, type: 'DEVICE_OFFLINE', createdAt: { gte: since }, message: NEVER_CONNECTED } }),
      this.prisma.event.count({ where: { tenantId, createdAt: { gte: since }, code: { contains: '1 BOOT' } } }),
      this.prisma.event.count({ where: { tenantId, createdAt: { gte: since }, code: 'FIRMWARE_CHANGED' } }),
      this.prisma.$queryRaw<{ c: number }[]>`
        SELECT COUNT(*)::int AS c FROM "Event" e JOIN "Device" d ON d.id = e."deviceId"
        WHERE e."tenantId" = ${tenantId} AND e."createdAt" >= ${since} AND e.code LIKE '%0 BOOTSTRAP%'
          AND e."createdAt" > d."createdAt" + interval '1 hour'`,
      this.prisma.$queryRaw<{ deviceId: string; t: Date; rx: number }[]>`
        SELECT "deviceId", t, rx FROM (
          SELECT "deviceId", "createdAt" AS t, "rxPower" AS rx,
                 LAG("rxPower") OVER (PARTITION BY "deviceId" ORDER BY "createdAt") AS prev
          FROM "DeviceMetric" WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${since} AND "rxPower" IS NOT NULL
        ) x WHERE rx < ${RX_LIMITS.bad} AND prev >= ${RX_LIMITS.bad} ORDER BY t DESC`,
      this.prisma.alert.groupBy({ by: ['deviceId'], where: { tenantId, type: 'DEVICE_OFFLINE', createdAt: { gte: since }, message: NEVER_CONNECTED }, _count: { _all: true } }),
      this.prisma.event.groupBy({ by: ['deviceId'], where: { tenantId, createdAt: { gte: since }, code: { contains: '1 BOOT' } }, _count: { _all: true } }),
      this.prisma.device.groupBy({ by: ['pppoeLogin'], where: { ...deviceWhere, pppoeLogin: { not: null } }, _count: { _all: true }, having: { pppoeLogin: { _count: { gt: 1 } } } }),
    ]);

    const instability = new Map<string, number>();
    for (const r of droppers) if (r.deviceId) instability.set(r.deviceId, (instability.get(r.deviceId) || 0) + r._count._all);
    for (const r of bootCounts) instability.set(r.deviceId, (instability.get(r.deviceId) || 0) + r._count._all);
    const frequent = [...instability.values()].filter((c) => c >= 3).length;

    // ----- Queda em massa: maior salto de offline entre coletas nas últimas 2 h
    let massDrop: { count: number; at: Date } | null = null;
    const recentSeries = series.filter((r) => r.t.getTime() >= now - 2 * 3_600_000);
    for (let i = 1; i < recentSeries.length; i++) {
      const jump = recentSeries[i].offline - recentSeries[i - 1].offline;
      if (jump >= Math.max(5, Math.ceil(recentSeries[i].total * 0.05)) && (!massDrop || jump > massDrop.count)) {
        massDrop = { count: jump, at: recentSeries[i].t };
      }
    }

    return {
      days,
      collectMinutes: collectorIntervalMinutes(),
      lastCollectAt: series.at(-1)?.t ?? null,
      totals: {
        total, online, offline: total - online, newSince, dropped24h: dropped24h.length,
        badSignal: signal[0]?.bad ?? 0,
      },
      offline: {
        now: total - online,
        peak: peak && peak.offline > 0 ? peak : null,
        availability: totals.total ? 1 - totals.offline / totals.total : null,
        series: series.map((r) => ({ t: r.t, offline: r.offline, total: r.total })),
      },
      attention: {
        massDrop,
        openAlerts,
        badSignal: signal[0]?.bad ?? 0,
        frequent,
        duplicatePppoe: dupPppoe.length,
      },
      signal: signal[0] ?? { strong: 0, ideal: 0, limit: 0, bad: 0, none: 0 },
      models: byModel.map((m) => ({ model: m.modelName, count: m._count._all })),
      firmware: byFirmware.map((f) => ({ model: f.modelName, firmware: f.firmwareVersion || '—', count: f._count._all })),
      wifi: {
        band24: { total: ch24.length, clean: ch24Clean, channels: distribution(ch24) },
        band5: { total: ch5.length, channels: distribution(ch5) },
      },
      events: { drops, reboots, resets: resets[0]?.c ?? 0, signalWorse: worse.length, firmwareChanges },
      recent: await this.recentEvents(tenantId, worse.slice(0, 10)),
    };
  }

  /** "Últimos eventos": quedas, reinícios, resets, firmware e sinal que piorou. */
  private async recentEvents(tenantId: string, worse: { deviceId: string; t: Date; rx: number }[]) {
    const [events, drops] = await Promise.all([
      this.prisma.event.findMany({
        where: { tenantId, OR: [{ code: { contains: '1 BOOT' } }, { code: { contains: '0 BOOTSTRAP' } }, { code: 'FIRMWARE_CHANGED' }] },
        orderBy: { createdAt: 'desc' }, take: 10,
        select: { createdAt: true, code: true, message: true, deviceId: true },
      }),
      this.prisma.alert.findMany({
        where: { tenantId, type: 'DEVICE_OFFLINE', message: NEVER_CONNECTED },
        orderBy: { createdAt: 'desc' }, take: 10,
        select: { createdAt: true, deviceId: true },
      }),
    ]);
    const rows = [
      ...events.map((e) => ({
        at: e.createdAt, deviceId: e.deviceId,
        kind: e.code === 'FIRMWARE_CHANGED' ? 'firmware' : e.code.includes('0 BOOTSTRAP') ? 'bootstrap' : 'reboot',
        detail: e.code === 'FIRMWARE_CHANGED' ? e.message : null,
      })),
      ...drops.filter((a) => a.deviceId).map((a) => ({ at: a.createdAt, deviceId: a.deviceId!, kind: 'drop', detail: null })),
      ...worse.map((w) => ({ at: w.t, deviceId: w.deviceId, kind: 'signal', detail: `RX ${w.rx.toFixed(1)} dBm` })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 10);

    const devices = await this.prisma.device.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.deviceId))] } },
      select: { id: true, serial: true, pppoeLogin: true, client: { select: { name: true } } },
    });
    const byId = new Map(devices.map((d) => [d.id, d]));
    return rows.map((r) => {
      const d = byId.get(r.deviceId);
      return { ...r, serial: d?.serial ?? null, pppoe: d?.pppoeLogin ?? null, client: d?.client?.name ?? null };
    });
  }

  // =========================================================== FILTROS LISTA

  async facets(tenantId: string) {
    const [status, bad, models, firmwares] = await Promise.all([
      this.prisma.device.groupBy({ by: ['status'], where: { tenantId }, _count: { _all: true } }),
      this.prisma.device.count({ where: { tenantId, status: 'ONLINE', rxPower: { lt: RX_LIMITS.bad } } }),
      this.prisma.device.groupBy({ by: ['modelName'], where: { tenantId }, _count: { _all: true }, orderBy: { _count: { modelName: 'desc' } } }),
      this.prisma.device.groupBy({ by: ['firmwareVersion'], where: { tenantId, firmwareVersion: { not: null } }, _count: { _all: true }, orderBy: { _count: { firmwareVersion: 'desc' } } }),
    ]);
    const byStatus = Object.fromEntries(status.map((s) => [s.status, s._count._all]));
    return {
      total: status.reduce((a, s) => a + s._count._all, 0),
      online: byStatus.ONLINE || 0,
      offline: byStatus.OFFLINE || 0,
      badSignal: bad,
      models: models.map((m) => ({ value: m.modelName, count: m._count._all })),
      firmwares: firmwares.map((f) => ({ value: f.firmwareVersion!, count: f._count._all })),
    };
  }
}

/** Média e pico de clientes Wi-Fi por banda nas coletas com leitura. */
function bandStats(samples: { wifi24: number | null; wifi5: number | null }[]) {
  const stat = (vals: number[]) => ({
    avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null,
    peak: vals.length ? Math.max(...vals) : null,
  });
  const read = samples.filter((s) => s.wifi24 !== null || s.wifi5 !== null);
  return {
    band24: stat(read.map((s) => s.wifi24 ?? 0)),
    band5: stat(read.map((s) => s.wifi5 ?? 0)),
    samples: read.length,
  };
}
