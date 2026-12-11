import { Inject, Injectable, Logger, OnModuleInit, forwardRef } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma.service';
import { WebsocketGateway } from '../../websocket/websocket.gateway';
import { CwmpService } from '../cwmp.service';
import { GenieacsNbiClient, NbiError } from './nbi.client';
import { detectRoot, flattenDevice, informSubset } from './device-tree';
import { UnsupportedTaskError, mapTask, rootFromParameters } from './task-mapper';
import { METRIC_PATH_RE, buildSnapshot } from '../../metrics/cpe-snapshot';
import { COLLECTOR_NAME, collectorIntervalMinutes, collectorPreset, collectorScript } from './collector-provision';

export const isGenieacsEngine = () => (process.env.ACS_ENGINE || 'genieacs').toLowerCase() === 'genieacs';

interface AcsTaskRef {
  taskIds: string[];
  dispatchedAt: string;
}

const SYNC_PAGE = 200;
/** Espera antes de despachar, para scripts do mesmo Inform consolidarem as alterações. */
const DISPATCH_SETTLE_MS = 3_000;
/** Máximo de comandos em andamento no GenieACS por equipamento; o resto espera no banco. */
const MAX_IN_FLIGHT_PER_DEVICE = parseInt(process.env.GENIEACS_MAX_IN_FLIGHT || '20', 10);
/**
 * Sincronização leve do Inform periódico: identificação, gerência, WAN (com
 * sinal óptico e contadores) e o que alimenta o histórico (hosts, clientes Wi-Fi).
 */
const LIGHT_PROJECTION = [
  '_id', '_deviceId', '_lastInform', '_lastBoot', '_lastBootstrap', '_registered',
  'InternetGatewayDevice.DeviceInfo', 'Device.DeviceInfo',
  'InternetGatewayDevice.ManagementServer', 'Device.ManagementServer',
  'InternetGatewayDevice.WANDevice', 'Device.IP.Interface', 'Device.PPP.Interface', 'Device.Optical',
  'InternetGatewayDevice.LANDevice.1.Hosts', 'InternetGatewayDevice.LANDevice.1.WLANConfiguration',
  'Device.Hosts', 'Device.WiFi.AccessPoint', 'Device.WiFi.SSID',
];
/**
 * Configuração de Wi-Fi vem na leitura leve só para o snapshot (SSID/canal).
 * Não é gravada em `parameters` nessa leitura: o GenieACS ainda tem o valor
 * antigo enquanto uma alteração está na fila, e regravar desfaria na tela o
 * SSID/senha que o usuário acabou de enviar. A leitura completa (após a
 * tarefa concluir) atualiza esses caminhos.
 */
const LIGHT_SNAPSHOT_ONLY_RE = /^(?!.*\.AssociatedDevice\.)(?:.*\.WLANConfiguration\.|Device\.WiFi\.)/;

/**
 * Tabelas de aparelhos conectados (hosts e clientes Wi-Fi). Quando um aparelho
 * sai da rede, a instância some do GenieACS; sem esta limpeza ela ficaria para
 * sempre em `parameters` (a sincronização só acrescenta/atualiza).
 */
const HOST_TABLE_PARENT_RE = /^(InternetGatewayDevice\.LANDevice\.\d+\.Hosts|Device\.Hosts|InternetGatewayDevice\.LANDevice\.\d+\.WLANConfiguration\.\d+|Device\.WiFi\.AccessPoint\.\d+)\./;
const HOST_TABLE_ROW_RE = /^(InternetGatewayDevice\.LANDevice\.\d+\.Hosts|Device\.Hosts|InternetGatewayDevice\.LANDevice\.\d+\.WLANConfiguration\.\d+|Device\.WiFi\.AccessPoint\.\d+)\.(?:Host|AssociatedDevice)\.\d+\./;

function staleHostRows(current: Record<string, any>, leaves: Record<string, unknown>): string[] {
  const fetched = new Set<string>();
  for (const k of Object.keys(leaves)) {
    const m = k.match(HOST_TABLE_PARENT_RE);
    if (m) fetched.add(m[1]);
  }
  if (fetched.size === 0) return [];
  return Object.keys(current).filter((k) => {
    const m = k.match(HOST_TABLE_ROW_RE);
    return !!m && fetched.has(m[1]) && !(k in leaves);
  });
}
const SYNC_OVERLAP_MS = 2 * 60_000;
const TASK_TTL_MS = parseInt(process.env.GENIEACS_TASK_TTL_MIN || '1440', 10) * 60_000;

/**
 * Ponte entre o sistema (Prisma) e o motor TR-069 (GenieACS):
 *  - sincroniza devices do GenieACS → tabela Device (dispara a mesma lógica
 *    de Inform de antes: eventos, auto-provisionamento, presets, scripts);
 *  - envia Tasks PENDING do sistema → tarefas na NBI do GenieACS;
 *  - acompanha as tarefas no GenieACS → COMPLETED / FAILED no sistema.
 */
@Injectable()
export class GenieacsBridgeService implements OnModuleInit {
  private readonly logger = new Logger('GenieACS-Bridge');
  readonly enabled = isGenieacsEngine();
  private busy = { sync: false, dispatch: false, track: false };
  /** Maior _lastInform já processado (relógio do GenieACS). */
  private syncCursor: number | null = null;
  private nbiDownLogged = false;
  /** Raiz do modelo de dados por device (evita carregar a árvore de parâmetros para descobrir). */
  private rootCache = new Map<string, 'Device' | 'InternetGatewayDevice'>();

  private async rootOf(deviceId: string, acsDeviceId: string): Promise<'Device' | 'InternetGatewayDevice' | null> {
    const cached = this.rootCache.get(acsDeviceId);
    if (cached) return cached;
    const doc = await this.nbi.getDevice(acsDeviceId, ['_id', ...['InternetGatewayDevice', 'Device'].flatMap((r) => [`${r}.DeviceInfo.SoftwareVersion`, `${r}.DeviceInfo.HardwareVersion`, `${r}.ManagementServer.ConnectionRequestURL`, `${r}.ManagementServer.ParameterKey`])]);
    const root = detectRoot(doc);
    if (root) this.rootCache.set(acsDeviceId, root);
    return root;
  }

  constructor(
    private prisma: PrismaService,
    private nbi: GenieacsNbiClient,
    private ws: WebsocketGateway,
    @Inject(forwardRef(() => CwmpService)) private cwmp: CwmpService,
  ) {}

  onModuleInit() {
    if (!this.enabled) return;
    this.logger.log(`Motor TR-069: GenieACS (NBI ${this.nbi.baseUrl})`);
    this.installCollector().catch(() => undefined);
  }

  /**
   * Instala no GenieACS o provision + preset que renovam sinal óptico, tráfego
   * e hosts a cada janela de coleta. Desligável com METRICS_COLLECT_PROVISION=false.
   */
  private async installCollector(attempt = 1): Promise<void> {
    if (process.env.METRICS_COLLECT_PROVISION === 'false') return;
    try {
      const script = collectorScript();
      if ((await this.nbi.getProvisionScript(COLLECTOR_NAME)) !== script) {
        await this.nbi.putProvision(COLLECTOR_NAME, script);
        this.logger.log(`Provision "${COLLECTOR_NAME}" instalado no GenieACS (coleta a cada ${collectorIntervalMinutes()} min)`);
      }
      await this.nbi.putPreset(COLLECTOR_NAME, collectorPreset());
    } catch (err: any) {
      const delay = Math.min(300_000, 15_000 * attempt);
      this.logger.warn(`Provision de coleta não instalado (${err.message}); nova tentativa em ${delay / 1000}s`);
      setTimeout(() => this.installCollector(attempt + 1).catch(() => undefined), delay).unref();
    }
  }

  private async guarded(key: keyof GenieacsBridgeService['busy'], fn: () => Promise<void>) {
    if (!this.enabled || this.busy[key]) return;
    this.busy[key] = true;
    try {
      await fn();
      if (this.nbiDownLogged) {
        this.logger.log('GenieACS NBI voltou a responder');
        this.nbiDownLogged = false;
      }
    } catch (err: any) {
      if (err instanceof NbiError && err.status === undefined) {
        if (!this.nbiDownLogged) this.logger.error(err.message);
        this.nbiDownLogged = true;
      } else {
        this.logger.error(`[${key}] ${err.message}`, err.stack);
      }
    } finally {
      this.busy[key] = false;
    }
  }

  // ================================================================== SYNC

  @Interval(15_000)
  syncTick() {
    return this.guarded('sync', () => this.syncDevices());
  }

  /** Busca os devices com Inform novo (ordenados por _lastInform desc). */
  private async syncDevices() {
    const cutoff = this.syncCursor === null ? null : this.syncCursor - SYNC_OVERLAP_MS;
    const candidates: { id: string; lastInform: number }[] = [];
    for (let skip = 0; ; skip += SYNC_PAGE) {
      const rows = await this.nbi.findDevices({}, {
        projection: ['_id', '_lastInform'],
        sort: { _lastInform: -1 },
        limit: SYNC_PAGE,
        skip,
      });
      let reachedCutoff = false;
      for (const r of rows) {
        const t = r._lastInform ? new Date(r._lastInform).getTime() : 0;
        if (cutoff !== null && t < cutoff) {
          reachedCutoff = true;
          break;
        }
        candidates.push({ id: String(r._id), lastInform: t });
      }
      if (reachedCutoff || rows.length < SYNC_PAGE) break;
    }
    if (candidates.length === 0) return;

    const known = await this.prisma.device.findMany({
      where: { acsDeviceId: { in: candidates.map((c) => c.id) } },
      select: { acsDeviceId: true, lastInform: true },
    });
    const knownInform = new Map(known.map((d) => [d.acsDeviceId!, d.lastInform?.getTime() ?? 0]));

    let ingested = 0;
    for (const c of candidates) {
      if (knownInform.get(c.id) === c.lastInform) continue;
      try {
        await this.refreshDevice(c.id, knownInform.has(c.id) ? 'light' : 'full');
        ingested++;
      } catch (err: any) {
        this.logger.error(`Falha ao sincronizar ${c.id}: ${err.message}`);
      }
    }
    this.syncCursor = Math.max(this.syncCursor ?? 0, ...candidates.map((c) => c.lastInform));
    if (ingested) this.logger.log(`Sincronizados ${ingested} device(s) do GenieACS`);
  }

  /**
   * Lê o device no GenieACS e grava no sistema. Se houver Inform novo,
   * executa a lógica de Inform (eventos, provisionamento, presets).
   *
   * - 'light' (Inform periódico): lê só identificação, gerência e WAN e grava
   *   apenas valores que mudaram — evita regravar milhares de parâmetros a cada
   *   5 minutos por equipamento.
   * - 'full' (equipamento novo ou comando concluído): lê a árvore inteira.
   */
  async refreshDevice(acsDeviceId: string, mode: 'light' | 'full' = 'full'): Promise<void> {
    const doc = await this.nbi.getDevice(acsDeviceId, mode === 'light' ? LIGHT_PROJECTION : undefined);
    if (!doc) return;

    const ident = doc._deviceId || {};
    const serial: string = ident._SerialNumber || '';
    if (!serial) {
      this.logger.warn(`Device ${acsDeviceId} sem SerialNumber — ignorado`);
      return;
    }
    const lastInform = doc._lastInform ? new Date(doc._lastInform) : new Date();
    const flat = flattenDevice(doc);
    const root = detectRoot(doc);
    if (root) this.rootCache.set(acsDeviceId, root);

    let device = await this.prisma.device.findFirst({ where: { OR: [{ acsDeviceId }, { serial }] } });

    const isNewInform = !device || device.lastInform?.getTime() !== lastInform.getTime();
    if (isNewInform) {
      await this.cwmp.ingestInform({
        serial,
        manufacturer: ident._Manufacturer || '',
        oui: ident._OUI || '',
        productClass: ident._ProductClass || '',
        eventCodes: this.eventCodes(doc),
        parameters: informSubset(flat.leaves),
      });
      device = await this.prisma.device.findUnique({ where: { serial } });
    }
    if (!device) return;

    // Primeira sincronização deste equipamento: completa, mesmo se pedida leve.
    const current = (device.parameters as Record<string, any>) || {};
    const discovered = current.__discovered__ || {};
    if (mode === 'light' && (!device.acsDeviceId || !(discovered._leaves?.length > 0))) {
      return this.refreshDevice(acsDeviceId, 'full');
    }

    // Só o que mudou (UpTime, sinal óptico e contadores mudam sempre e não
    // justificam regravar a árvore: vão para o snapshot, abaixo)
    const persisted = mode === 'full'
      ? flat.leaves
      : Object.fromEntries(Object.entries(flat.leaves).filter(([path]) => !LIGHT_SNAPSHOT_ONLY_RE.test(path)));
    const changed: Record<string, string> = {};
    for (const [path, leaf] of Object.entries(persisted)) {
      if (current[path] === undefined || String(current[path]) !== leaf.value) changed[path] = leaf.value;
    }
    const significant = Object.keys(changed).filter((k) => !/\.UpTime$/.test(k) && !METRIC_PATH_RE.test(k));
    const newLeaves = Object.keys(persisted).filter((p) => !(discovered._values && p in discovered._values));

    const columns: Record<string, any> = {
      lastInform,
      lastContact: lastInform,
      ...(device.acsDeviceId !== acsDeviceId && { acsDeviceId }),
    };
    const hardwareVersion = flat.leaves['Device.DeviceInfo.HardwareVersion']?.value || flat.leaves['InternetGatewayDevice.DeviceInfo.HardwareVersion']?.value;
    if (hardwareVersion && hardwareVersion !== device.hardwareVersion) columns.hardwareVersion = hardwareVersion;
    const crUrl = flat.leaves['Device.ManagementServer.ConnectionRequestURL']?.value || flat.leaves['InternetGatewayDevice.ManagementServer.ConnectionRequestURL']?.value;
    if (crUrl && crUrl !== device.connectionRequestUrl) columns.connectionRequestUrl = crUrl;

    const stale = staleHostRows(current, flat.leaves);
    const rewrite = mode === 'full' || significant.length > 0 || newLeaves.length > 0 || stale.length > 0;
    if (rewrite) {
      const meta: Record<string, string> = { ...((device.parameterMeta as Record<string, string>) || {}) };
      const writable: Record<string, boolean> = { ...(discovered._writable || {}) };
      const vendor: Record<string, string> = { ...(discovered._vendorValues || {}) };
      const touched = mode === 'full' ? Object.keys(flat.leaves) : Object.keys(changed);
      for (const path of touched) {
        const leaf = flat.leaves[path];
        if (leaf.timestamp) meta[path] = leaf.timestamp;
        if (leaf.writable) writable[path] = true;
        if (path.includes('.X_')) vendor[path] = leaf.value;
      }
      const values = mode === 'full'
        ? Object.fromEntries(Object.entries(flat.leaves).map(([k, l]) => [k, l.value]))
        : { ...(discovered._values || {}), ...changed };
      const leafPaths = mode === 'full' ? Object.keys(flat.leaves) : [...new Set([...(discovered._leaves || []), ...newLeaves])];

      columns.parameters = {
        ...current,
        ...(mode === 'full' ? values : changed),
        __discovered__: {
          ...discovered,
          ...(mode === 'full' && { _objects: flat.objects }),
          _leaves: leafPaths,
          _values: values,
          _writable: writable,
          _vendorValues: vendor,
        },
      };
      if (stale.length) {
        const gone = new Set(stale);
        const params = columns.parameters;
        const disc = params.__discovered__;
        for (const k of stale) {
          delete params[k];
          delete disc._values[k];
          delete disc._writable[k];
          delete disc._vendorValues[k];
          delete meta[k];
        }
        disc._leaves = leafPaths.filter((k: string) => !gone.has(k));
      }
      columns.discoveredPaths = columns.parameters.__discovered__._leaves;
      columns.parameterMeta = meta;
    }

    // Retrato normalizado (sinal, tráfego, hosts, Wi-Fi, PPPoE) com os valores mais recentes
    try {
      const merged: Record<string, any> = { ...current };
      const stamps: Record<string, string | undefined> = {};
      for (const [path, leaf] of Object.entries(flat.leaves)) {
        merged[path] = leaf.value;
        stamps[path] = leaf.timestamp;
      }
      const snapshot = buildSnapshot(merged, stamps);
      columns.snapshot = snapshot as any;
      columns.snapshotAt = new Date();
      columns.rxPower = snapshot.rx ?? null;
      columns.pppoeLogin = snapshot.pppoe ?? null;
    } catch (err: any) {
      this.logger.warn(`Snapshot de ${serial} não calculado: ${err.message}`);
    }

    await this.prisma.device.update({ where: { id: device.id }, data: columns });

    if (!isNewInform && rewrite) {
      this.ws.broadcast('device:updated', { deviceId: device.id, serial, timestamp: new Date() });
    }
  }

  /** O GenieACS não guarda os EventCodes; derivamos pelos timestamps. */
  private eventCodes(doc: any): string[] {
    const li = doc._lastInform;
    const codes: string[] = [];
    if (li && (doc._registered === li || doc._lastBootstrap === li)) codes.push('0 BOOTSTRAP');
    if (li && doc._lastBoot === li) codes.push('1 BOOT');
    if (codes.length === 0) codes.push('2 PERIODIC');
    return codes;
  }

  // ============================================================== DISPATCH

  @Interval(5_000)
  dispatchTick() {
    return this.guarded('dispatch', () => this.dispatchPending());
  }

  private async dispatchPending() {
    const settled = new Date(Date.now() - DISPATCH_SETTLE_MS);
    const tasks = await this.prisma.task.findMany({
      // Janela curta para os scripts do mesmo Inform consolidarem as alterações numa só tarefa
      where: { status: 'PENDING', createdAt: { lt: settled }, device: { acsDeviceId: { not: null } } },
      include: { device: { select: { id: true, serial: true, acsDeviceId: true, tenantId: true } } },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    if (tasks.length === 0) return;

    // Proteções da fila: duplicados e limite de comandos em andamento por equipamento
    const deviceIds = [...new Set(tasks.map((t) => t.deviceId))];
    const inFlight = await this.prisma.task.findMany({
      where: { deviceId: { in: deviceIds }, status: 'IN_PROGRESS' },
      select: { deviceId: true, type: true, payload: true },
    });
    const inFlightCount = new Map<string, number>();
    const seen = new Set<string>();
    const keyOf = (t: { deviceId: string; type: string; payload: any }) => {
      const { source, ...rest } = (t.payload || {}) as any;
      return `${t.deviceId}|${t.type}|${JSON.stringify(rest)}`;
    };
    for (const t of inFlight) {
      inFlightCount.set(t.deviceId, (inFlightCount.get(t.deviceId) || 0) + 1);
      seen.add(keyOf(t));
    }

    const toSend: typeof tasks = [];
    for (const t of tasks) {
      const key = keyOf(t);
      if (seen.has(key)) {
        await this.prisma.task.update({ where: { id: t.id }, data: { status: 'CANCELLED', error: 'Duplicado: o mesmo comando já está na fila' } });
        continue;
      }
      if ((inFlightCount.get(t.deviceId) || 0) >= MAX_IN_FLIGHT_PER_DEVICE) continue; // espera os anteriores terminarem
      seen.add(key);
      inFlightCount.set(t.deviceId, (inFlightCount.get(t.deviceId) || 0) + 1);
      toSend.push(t);
    }
    if (toSend.length === 0) return;

    // Último task de cada device leva o connection request (acordar a CPE uma vez).
    const lastOfDevice = new Map<string, string>();
    for (const t of toSend) lastOfDevice.set(t.deviceId, t.id);

    for (const task of toSend) {
      const acsDeviceId = task.device.acsDeviceId!;
      let nbiTasks;
      try {
        nbiTasks = await mapTask(task, {
          acsDeviceId,
          root: await this.rootOf(task.deviceId, acsDeviceId),
          nbi: this.nbi,
        });
      } catch (err: any) {
        if (err instanceof NbiError && err.status === undefined) throw err; // NBI fora: tenta depois
        await this.prisma.task.update({
          where: { id: task.id },
          data: { status: 'FAILED', error: String(err.message).slice(0, 500), attempts: { increment: 1 } },
        });
        this.logger.warn(`Tarefa ${task.type} (${task.id}) recusada: ${err.message}`);
        if (!(err instanceof UnsupportedTaskError)) this.logger.debug(err.stack);
        continue;
      }

      if (nbiTasks.length === 0) {
        await this.prisma.task.update({ where: { id: task.id }, data: { status: 'COMPLETED', attempts: { increment: 1 } } });
        continue;
      }

      const ids: string[] = [];
      for (let i = 0; i < nbiTasks.length; i++) {
        const wake = lastOfDevice.get(task.deviceId) === task.id && i === nbiTasks.length - 1;
        const res = await this.nbi.createTask(acsDeviceId, nbiTasks[i], { connectionRequest: wake });
        if (res.id) ids.push(res.id);
        if (wake && res.status === 202 && res.message && !/queued/i.test(res.message)) {
          this.logger.debug(`Connection request para ${task.device.serial}: ${res.message} (executa no próximo Inform)`);
        }
      }

      const acs: AcsTaskRef = { taskIds: ids, dispatchedAt: new Date().toISOString() };
      await this.prisma.task.update({
        where: { id: task.id },
        data: {
          status: 'IN_PROGRESS',
          attempts: { increment: 1 },
          result: { ...((task.result as object) || {}), acs } as any,
        },
      });
      this.logger.log(`Tarefa ${task.type} (${task.id}) enviada ao GenieACS para ${task.device.serial} → [${ids.join(', ')}]`);
    }
  }

  // ================================================================= TRACK

  @Interval(10_000)
  trackTick() {
    return this.guarded('track', () => this.trackInProgress());
  }

  private async trackInProgress() {
    const tasks = await this.prisma.task.findMany({
      where: { status: 'IN_PROGRESS', device: { acsDeviceId: { not: null } } },
      include: { device: { select: { id: true, serial: true, acsDeviceId: true, tenantId: true } } },
      take: 300,
    });
    if (tasks.length === 0) return;

    const refs = new Map<string, AcsTaskRef>();
    for (const t of tasks) {
      const acs = (t.result as any)?.acs as AcsTaskRef | undefined;
      if (acs?.taskIds) {
        refs.set(t.id, acs);
      } else {
        // IN_PROGRESS herdado do motor antigo: reenviar pelo GenieACS
        await this.prisma.task.update({ where: { id: t.id }, data: { status: 'PENDING' } });
      }
    }

    const allIds = [...refs.values()].flatMap((r) => r.taskIds);
    const stillQueued = await this.nbi.findTasks(allIds);
    const faultIds = tasks.flatMap((t) =>
      (refs.get(t.id)?.taskIds || []).map((id) => GenieacsNbiClient.faultIdFor(t.device.acsDeviceId!, id)),
    );
    const faults = new Map((await this.nbi.findFaults(faultIds)).map((f) => [String(f._id), f]));

    const devicesToRefresh = new Set<string>();

    for (const task of tasks) {
      const ref = refs.get(task.id);
      if (!ref) continue;
      const acsDeviceId = task.device.acsDeviceId!;
      const taskFaults = ref.taskIds
        .map((id) => faults.get(GenieacsNbiClient.faultIdFor(acsDeviceId, id)))
        .filter(Boolean);

      if (taskFaults.length > 0) {
        const f = taskFaults[0];
        const error = `${f.code || 'fault'}: ${f.message || ''}`.slice(0, 500);
        await this.cleanup(acsDeviceId, ref.taskIds);
        await this.prisma.task.update({
          where: { id: task.id },
          data: { status: 'FAILED', error, result: { ...(task.result as any), fault: { code: f.code, message: f.message, detail: f.detail } } },
        });
        await this.prisma.event.create({
          data: {
            deviceId: task.device.id,
            code: task.type === 'Download' ? '7 TRANSFER COMPLETE' : 'SOAP_FAULT',
            message: `Tarefa ${task.type} falhou: ${error}`.slice(0, 500),
            data: { taskId: task.id, fault: { code: f.code, message: f.message } } as any,
            tenantId: task.device.tenantId,
          },
        });
        this.ws.broadcast('task:failed', { taskId: task.id, deviceId: task.device.id, type: task.type, error });
        this.logger.warn(`Tarefa ${task.type} (${task.id}) falhou em ${task.device.serial}: ${error}`);
        continue;
      }

      if (ref.taskIds.some((id) => stillQueued.has(id))) {
        if (Date.now() - new Date(ref.dispatchedAt).getTime() > TASK_TTL_MS) {
          await this.cleanup(acsDeviceId, ref.taskIds);
          await this.prisma.task.update({
            where: { id: task.id },
            data: { status: 'FAILED', error: `Equipamento não se conectou ao ACS em ${Math.round(TASK_TTL_MS / 60000)} min` },
          });
          this.logger.warn(`Tarefa ${task.type} (${task.id}) expirou em ${task.device.serial}`);
        }
        continue;
      }

      // Saiu da fila do GenieACS sem fault → concluída
      await this.prisma.task.update({ where: { id: task.id }, data: { status: 'COMPLETED', error: null } });
      if (task.type === 'Download') {
        await this.prisma.event.create({
          data: {
            deviceId: task.device.id,
            code: '7 TRANSFER COMPLETE',
            message: `Transferência concluída (tarefa ${task.id})`,
            tenantId: task.device.tenantId,
          },
        });
      }
      this.ws.broadcast('task:completed', { taskId: task.id, deviceId: task.device.id, type: task.type });
      devicesToRefresh.add(acsDeviceId);
    }

    for (const id of devicesToRefresh) {
      await this.refreshDevice(id, 'full').catch((err) => this.logger.error(`Refresh de ${id} falhou: ${err.message}`));
    }

    // Grava os valores lidos no result das GPV concluídas (consulta pela UI/API)
    const doneGpv = tasks.filter((t) => t.type === 'GetParameterValues' && refs.has(t.id) && devicesToRefresh.has(t.device.acsDeviceId!));
    for (const t of doneGpv) {
      const dev = await this.prisma.device.findUnique({ where: { id: t.device.id }, select: { parameters: true } });
      const params = (dev?.parameters as Record<string, any>) || {};
      const names: string[] = (t.payload as any)?.names || [];
      const result: Record<string, unknown> = {};
      for (const n of names) {
        const prefix = n.replace(/\*+$/, '');
        for (const [k, v] of Object.entries(params)) {
          if (!k.startsWith('__') && (k === n || (prefix.endsWith('.') && k.startsWith(prefix)))) result[k] = v;
        }
      }
      await this.prisma.task.update({ where: { id: t.id }, data: { result: { ...(t.result as any), values: result } as any } });
    }
  }

  /** Cancela uma tarefa do sistema e remove o que já foi enviado ao GenieACS. */
  async cancelTask(taskId: string): Promise<void> {
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, include: { device: { select: { acsDeviceId: true } } } });
    if (!task || !['PENDING', 'IN_PROGRESS'].includes(task.status)) return;
    const acs = (task.result as any)?.acs as AcsTaskRef | undefined;
    if (this.enabled && acs?.taskIds?.length && task.device.acsDeviceId) {
      await this.cleanup(task.device.acsDeviceId, acs.taskIds);
    }
    await this.prisma.task.update({ where: { id: taskId }, data: { status: 'CANCELLED', error: 'Cancelada pelo usuário' } });
  }

  private async cleanup(acsDeviceId: string, taskIds: string[]) {
    for (const id of taskIds) {
      await this.nbi.deleteTask(id).catch(() => undefined);
      await this.nbi.deleteFault(GenieacsNbiClient.faultIdFor(acsDeviceId, id)).catch(() => undefined);
    }
  }

  // ======================================================= ACTIONS (API)

  /** Acorda o equipamento agora (connection request via GenieACS). */
  async connectionRequest(deviceId: string) {
    const device = await this.prisma.device.findUnique({ where: { id: deviceId } });
    if (!device) throw new Error('Device not found');
    if (!device.acsDeviceId) {
      return { success: false, message: 'Equipamento ainda não sincronizado com o GenieACS (aguarde o primeiro Inform).' };
    }
    const root = rootFromParameters(device.parameters as any) || detectRoot(await this.nbi.getDevice(device.acsDeviceId, ['_id']));
    const path = `${root || 'InternetGatewayDevice'}.ManagementServer.PeriodicInformInterval`;
    const res = await this.nbi.createTask(
      device.acsDeviceId,
      { name: 'getParameterValues', parameterNames: [path] },
      { connectionRequest: true, timeoutMs: 5000 },
    );
    if (res.status === 200) {
      return { success: true, statusCode: 200, executedImmediately: true, queued: false, message: 'Equipamento respondeu ao connection request.' };
    }
    // Não respondeu (ex.: CGNAT). Remove a leitura para não acumular na fila.
    if (res.id) await this.cleanup(device.acsDeviceId, [res.id]);
    return {
      success: false,
      statusCode: 202,
      executedImmediately: false,
      queued: true,
      message: `Equipamento não respondeu ao connection request (${res.message || 'sem resposta'}). As tarefas serão executadas no próximo Inform periódico.`,
    };
  }

  /** Remove o device também do GenieACS (senão a sincronização o recria). */
  async forgetDevice(acsDeviceId: string | null | undefined) {
    if (!this.enabled || !acsDeviceId) return;
    await this.nbi.deleteDevice(acsDeviceId);
  }
}
