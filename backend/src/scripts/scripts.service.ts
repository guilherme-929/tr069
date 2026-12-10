import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { evaluateGate } from '../models/homologation-gate';
import { guardWrites } from '../acs/write-guard';

export interface ScriptAction {
  type: 'setParameter' | 'getParameter' | 'setTag' | 'clearTag' | 'log' | 'clear' | 'reboot' | 'download';
  path?: string;
  value?: any;
  tag?: string;
  message?: string;
}

export interface ActionResult {
  action: ScriptAction;
  status: 'COMPLETED' | 'FAILED' | 'SKIPPED';
  error?: string;
}

@Injectable()
export class ScriptsService {
  private readonly logger = new Logger(ScriptsService.name);

  constructor(private prisma: PrismaService) {}

  async findAll(tenantId: string) {
    return this.prisma.script.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
      include: {
        executions: {
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { id: true, deviceId: true, status: true, error: true, createdAt: true },
        },
      },
    });
  }

  async findOne(id: string) {
    return this.prisma.script.findUnique({
      where: { id },
      include: {
        executions: {
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: { device: { select: { serial: true, modelName: true } } },
        },
      },
    });
  }

  async findByName(name: string) {
    return this.prisma.script.findUnique({ where: { name } });
  }

  async create(data: {
    name: string;
    type?: string;
    channel?: string;
    precondition?: string;
    script?: string;
    actions?: any;
    tenantId: string;
  }) {
    return this.prisma.script.create({ data });
  }

  async update(id: string, data: any) {
    return this.prisma.script.update({ where: { id }, data });
  }

  async delete(id: string) {
    return this.prisma.script.delete({ where: { id } });
  }

  async getScriptsForChannel(tenantId: string, channel: string) {
    // Ordem determinística: com scripts conflitantes o resultado é sempre o mesmo.
    return this.prisma.script.findMany({
      where: { tenantId, channel, enabled: true, type: 'provision' },
      orderBy: { name: 'asc' },
    });
  }

  async getPresetsForChannel(tenantId: string, channel: string) {
    return this.prisma.script.findMany({
      where: { tenantId, channel, enabled: true, type: 'preset' },
      orderBy: { name: 'asc' },
    });
  }

  async getExecutions(tenantId: string, deviceId?: string, scriptId?: string, limit = 50) {
    const where: any = { tenantId };
    if (deviceId) where.deviceId = deviceId;
    if (scriptId) where.scriptId = scriptId;
    return this.prisma.scriptExecution.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        device: { select: { serial: true, modelName: true } },
        script: { select: { name: true, channel: true } },
      },
    });
  }

  // =============================================================== condições

  /**
   * Avalia a pré-condição de um script/preset.
   * Sintaxe: termos unidos por AND/OR (AND tem precedência), sem parênteses.
   * Termo desconhecido ou inválido → FALSO (falha fechada): um script nunca
   * deve rodar em todos os equipamentos por causa de uma condição mal escrita.
   */
  evaluatePrecondition(precondition: string | null, device: any): boolean {
    if (!precondition || !precondition.trim()) return true;
    if (/[()]/.test(precondition.replace(/"[^"]*"|'[^']*'/g, ''))) {
      this.warnOnce(`paren:${precondition}`, `Pré-condição com parênteses não suportada (script não executado): ${precondition}`);
      return false;
    }
    try {
      const params = (device.parameters as Record<string, string>) || {};
      const tags: string[] = device.tags || [];
      return precondition
        .split(/\s+OR\s+/i)
        .some((group) => group.split(/\s+AND\s+/i).every((term) => this.evaluateTerm(term.trim(), params, tags, device)));
    } catch {
      return false;
    }
  }

  /**
   * Lote do Inform: as ações setParameter de TODOS os scripts são acumuladas e
   * só no fim viram (no máximo) uma tarefa, com o valor final de cada parâmetro.
   * Scripts conflitantes deixam de criar/cancelar tarefas a cada Inform.
   */
  private batches = new Map<string, { tenantId: string; values: Map<string, { value: any; script: string }> }>();

  beginBatch(deviceId: string, tenantId: string) {
    this.batches.set(deviceId, { tenantId, values: new Map() });
  }

  async flushBatch(deviceId: string) {
    const batch = this.batches.get(deviceId);
    this.batches.delete(deviceId);
    if (!batch || batch.values.size === 0) return;
    const applied: string[] = [];
    for (const [path, { value, script }] of batch.values) {
      const r = await this.createSetParamTask(deviceId, path, value, batch.tenantId);
      if (r.status === 'queued') applied.push(`${path} = ${value} (${script})`);
    }
    if (applied.length) {
      await this.prisma.log.create({
        data: {
          action: 'SCRIPT_EXECUTION', entity: 'DEVICE', entityId: deviceId, deviceId, tenantId: batch.tenantId,
          detail: `Scripts alteraram ${applied.length} parâmetro(s): ${applied.join('; ')}`.slice(0, 1000),
        },
      });
    }
  }

  private readonly warned = new Set<string>();
  private warnOnce(key: string, msg: string) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    if (this.warned.size > 1000) this.warned.clear();
    this.logger.warn(msg);
  }

  /** Valor de um caminho, incluindo os aliases DeviceID.* do GenieACS. */
  private valueOf(path: string, params: Record<string, string>, device: any): string | undefined {
    const alias: Record<string, () => string | undefined> = {
      'DeviceID.Manufacturer': () => device?.manufacturer,
      'DeviceID.ProductClass': () => device?.modelName,
      'DeviceID.SerialNumber': () => device?.serial,
      'DeviceID.OUI': () => device?.acsDeviceId?.split('-')[0] || params['InternetGatewayDevice.DeviceInfo.ManufacturerOUI'] || params['Device.DeviceInfo.ManufacturerOUI'],
      Manufacturer: () => device?.manufacturer,
      ModelName: () => device?.modelName,
    };
    const v = alias[path] ? alias[path]() : params[path];
    return v === undefined || v === null ? undefined : String(v);
  }

  private evaluateTerm(term: string, params: Record<string, string>, tags: string[], device: any): boolean {
    let m: RegExpMatchArray | null;
    if ((m = term.match(/^Tags\.(\S+)\s+IS\s+NOT\s+NULL$/i))) { const tag = m[1].toLowerCase(); return tags.some((t) => t.toLowerCase() === tag); }
    if ((m = term.match(/^Tags\.(\S+)\s+IS\s+NULL$/i))) { const tag = m[1].toLowerCase(); return !tags.some((t) => t.toLowerCase() === tag); }
    if ((m = term.match(/^(\S+)\s+IS\s+NOT\s+NULL$/i))) return this.valueOf(m[1], params, device) !== undefined;
    if ((m = term.match(/^(\S+)\s+IS\s+NULL$/i))) return this.valueOf(m[1], params, device) === undefined;
    if ((m = term.match(/^(\S+)\s*(=|<>|!=)\s*"([^"]*)"$/)) || (m = term.match(/^(\S+)\s*(=|<>|!=)\s*'([^']*)'$/))) {
      const actual = this.valueOf(m[1], params, device);
      const eq = actual !== undefined && sameValue(actual, m[3], /^(DeviceID\.Manufacturer|Manufacturer|ModelName)$/i.test(m[1]));
      return m[2] === '=' ? eq : !eq;
    }
    if ((m = term.match(/^(\S+)\s*(=|<>|!=|>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/))) {
      const actual = Number(this.valueOf(m[1], params, device));
      const expected = Number(m[3]);
      if (Number.isNaN(actual)) return m[2] === '<>' || m[2] === '!=';
      switch (m[2]) {
        case '=': return actual === expected;
        case '<>': case '!=': return actual !== expected;
        case '>': return actual > expected;
        case '<': return actual < expected;
        case '>=': return actual >= expected;
        case '<=': return actual <= expected;
      }
    }
    if (/^true$/i.test(term)) return true;
    if (/^false$/i.test(term)) return false;
    this.warnOnce(`term:${term}`, `Termo de pré-condição não reconhecido (tratado como falso): "${term}"`);
    return false;
  }

  // =============================================================== execução

  async executePresets(tenantId: string, deviceId: string, channel: string, device: any) {
    const presets = await this.getPresetsForChannel(tenantId, channel);
    for (const preset of presets) {
      if (!this.evaluatePrecondition(preset.precondition, device)) continue;
      const provisionName = preset.script;
      if (!provisionName) continue;
      this.logger.debug(`Preset "${preset.name}" → provision "${provisionName}" (${deviceId})`);
      await this.executeScriptByName(provisionName, deviceId, tenantId);
    }
  }

  /**
   * Executa as ações de um script. Só grava histórico (ScriptExecution/Log)
   * quando algo mudou ou falhou — scripts rodam a cada Inform de cada
   * equipamento e registrar execuções sem efeito encheria o banco.
   */
  async executeScript(scriptId: string, deviceId: string, tenantId: string, opts: { record?: 'always' | 'changes' } = {}) {
    const script = await this.prisma.script.findUnique({ where: { id: scriptId } });
    if (!script || !script.enabled) return;
    const actions = Array.isArray(script.actions) ? (script.actions as unknown as ScriptAction[]) : [];

    const results: (ActionResult & { changed?: boolean })[] = [];
    for (const action of actions) {
      try {
        const outcome = await this.executeAction(action, deviceId, tenantId, script.name);
        results.push({ action, status: outcome.status, changed: outcome.changed, ...(outcome.note && { error: outcome.note }) });
      } catch (err: any) {
        const msg = err.message || 'Erro desconhecido';
        this.logger.error(`Script "${script.name}" action failed: ${msg}`);
        results.push({ action, status: 'FAILED', error: msg });
      }
    }

    const failed = results.filter((r) => r.status === 'FAILED').length;
    const changed = results.some((r) => r.changed);
    const blocked = results.some((r) => r.status === 'SKIPPED' && r.error?.startsWith('Bloqueado'));
    if ((opts.record || 'changes') === 'changes' && !changed && !failed) return;

    await this.prisma.scriptExecution.create({
      data: {
        scriptId: script.id,
        scriptName: script.name,
        deviceId,
        status: failed ? 'FAILED' : 'COMPLETED',
        result: results as any,
        error: failed ? `${failed} de ${results.length} ação(ões) falharam` : null,
        tenantId,
      },
    });
    await this.prisma.log.create({
      data: {
        action: 'SCRIPT_EXECUTION',
        entity: 'DEVICE',
        entityId: deviceId,
        detail: `Script "${script.name}": ${results.filter((r) => r.changed).length} alteração(ões)${blocked ? ', ação bloqueada' : ''}${failed ? `, ${failed} falha(s)` : ''}`,
        deviceId,
        tenantId,
      },
    });
  }

  async executeScriptByName(name: string, deviceId: string, tenantId: string) {
    const script = await this.prisma.script.findUnique({ where: { name } });
    if (!script || !script.enabled) return;
    await this.executeScript(script.id, deviceId, tenantId);
  }

  private async executeAction(action: ScriptAction, deviceId: string, tenantId: string, scriptName = ''): Promise<{ status: ActionResult['status']; changed: boolean; note?: string }> {
    switch (action.type) {
      case 'log':
        this.logger.debug(`[Script] ${action.message}`);
        return { status: 'COMPLETED', changed: false };
      case 'setParameter': {
        const batch = this.batches.get(deviceId);
        if (batch && action.path) {
          // O último script (ordem alfabética) define o valor final do parâmetro
          batch.values.set(action.path, { value: action.value, script: scriptName });
          return { status: 'COMPLETED', changed: false };
        }
        const r = await this.createSetParamTask(deviceId, action.path!, action.value, tenantId);
        return { status: r.status === 'queued' || r.status === 'unchanged' ? 'COMPLETED' : 'SKIPPED', changed: r.status === 'queued', note: r.note };
      }
      case 'getParameter': {
        const queued = await this.createGetParamTask(deviceId, action.path!, tenantId);
        return { status: 'COMPLETED', changed: queued };
      }
      case 'setTag':
        return { status: 'COMPLETED', changed: await this.setDeviceTag(deviceId, action.tag!, true) };
      case 'clearTag':
        return { status: 'COMPLETED', changed: await this.setDeviceTag(deviceId, action.tag!, false) };
      default:
        return { status: 'SKIPPED', changed: false, note: `Tipo de ação não suportado: ${action.type}` };
    }
  }

  /** Leituras: uma única tarefa pendente por equipamento, sem repetir valores lidos há pouco. */
  private async createGetParamTask(deviceId: string, path: string, tenantId: string): Promise<boolean> {
    if (!path) return false;
    const device = await this.prisma.device.findUnique({ where: { id: deviceId }, select: { parameters: true, parameterMeta: true } });
    const allParams = (device?.parameters as Record<string, any>) || {};
    const meta = (device?.parameterMeta as Record<string, string>) || {};
    const leaves: string[] = allParams.__discovered__?._leaves || [];

    // Caminho do outro modelo de dados (TR-098 × TR-181) nunca existe no equipamento.
    const keys = Object.keys(allParams);
    const root = keys.some((k) => k.startsWith('InternetGatewayDevice.')) ? 'InternetGatewayDevice'
      : keys.some((k) => k.startsWith('Device.')) ? 'Device' : null;
    if (root && /^(InternetGatewayDevice|Device)\./.test(path) && !path.startsWith(root + '.')) return false;

    let names: string[];
    if (path.includes('*')) {
      if (!leaves.length) return false; // sem descoberta ainda: a árvore é lida na descoberta
      const re = new RegExp('^' + path.replace(/\./g, '\\.').replace(/\*/g, '[^.]*') + '$');
      names = leaves.filter((l) => re.test(l));
    } else {
      names = [path];
    }
    // Não relê o que foi lido na última hora
    const fresh = Date.now() - READ_FRESH_MS;
    names = names.filter((n) => !meta[n] || new Date(meta[n]).getTime() < fresh);
    if (!names.length) return false;

    const pending = await this.prisma.task.findFirst({
      where: { deviceId, status: 'PENDING', type: 'GetParameterValues', payload: { path: ['source'], equals: 'script' } as any },
    });
    if (pending) {
      const current: string[] = (pending.payload as any)?.names || [];
      const merged = [...new Set([...current, ...names])];
      if (merged.length === current.length) return false;
      await this.prisma.task.update({ where: { id: pending.id }, data: { payload: { names: merged, source: 'script' } } });
      return true;
    }
    await this.prisma.task.create({
      data: { deviceId, type: 'GetParameterValues', status: 'PENDING', payload: { names, source: 'script' }, tenantId },
    });
    return true;
  }

  /**
   * Escritas: só envia quando o valor é diferente do atual (idempotente) e
   * consolida todas as alterações dos scripts numa única tarefa pendente.
   * Parâmetros que tirariam o equipamento deste ACS são bloqueados.
   */
  private async createSetParamTask(deviceId: string, path: string, value: any, tenantId: string): Promise<{ status: 'queued' | 'unchanged' | 'blocked' | 'skipped'; note?: string }> {
    if (!path) return { status: 'skipped', note: 'Ação sem caminho' };
    const device = await this.prisma.device.findUnique({ where: { id: deviceId }, include: { model: true, tenant: true } });
    if (!device) return { status: 'skipped' };

    // Scripts automáticos obedecem à homologação: modelo/firmware não liberado
    // (e que não seja piloto) não recebe alterações.
    const gate = evaluateGate(device.model, device);
    if (!gate.allowed) {
      this.warnOnce(`gate:${deviceId}:${gate.reason}`, `[HOMOLOG] Scripts não alteram ${device.serial}: ${gate.reason}`);
      return { status: 'blocked', note: `Bloqueado: ${gate.reason}` };
    }

    const unsupported = (device.model?.unsupportedParameters as string[]) || [];
    if (unsupported.includes(path)) return { status: 'skipped', note: 'Parâmetro não suportado pelo modelo' };

    const deviceParams = (device.parameters as Record<string, any>) || {};
    const keys = Object.keys(deviceParams);
    const root = keys.some((k) => k.startsWith('InternetGatewayDevice.')) ? 'InternetGatewayDevice'
      : keys.some((k) => k.startsWith('Device.')) ? 'Device' : null;
    if (root && !path.startsWith(root + '.')) return { status: 'skipped', note: `Caminho de outro modelo de dados (equipamento usa ${root})` };

    const leaves: string[] = deviceParams.__discovered__?._leaves || [];
    if (leaves.length > 0 && !(path in deviceParams) && !leaves.includes(path)) {
      this.warnOnce(`missing:${device.modelName}:${path}`, `Parâmetro inexistente no ${device.modelName} (script ignorado): ${path}`);
      return { status: 'skipped', note: 'Parâmetro não existe neste equipamento' };
    }
    if (guardWrites(deviceParams, [{ name: path, value: String(value ?? '') }], { mode: 'lenient' }).dropped.length) {
      this.warnOnce(`ro:${device.modelName}:${path}`, `Parâmetro somente leitura no ${device.modelName} (script ignorado): ${path}`);
      return { status: 'skipped', note: 'Parâmetro somente leitura neste equipamento' };
    }

    const guard = this.guardProtected(path, value, device.acsPublicUrlOverride || device.tenant?.acsPublicUrl);
    if (guard) {
      this.warnOnce(`guard:${path}:${value}`, `${guard} (${path} = ${value})`);
      return { status: 'blocked', note: guard };
    }

    const desired = String(value ?? '');
    const current = deviceParams[path];
    const isCurrent = current !== undefined && typeof current !== 'object' && sameValue(String(current), desired);

    const active = await this.prisma.task.findMany({
      where: { deviceId, status: { in: ['PENDING', 'IN_PROGRESS'] }, type: { in: ['SetParameterValues', 'Provision'] } },
      select: { id: true, status: true, payload: true },
    });
    const valueIn = (payload: any): string | undefined => {
      if (payload?.parameters && path in payload.parameters) return String(payload.parameters[path]);
      const hit = Array.isArray(payload?.params) ? payload.params.find((p: any) => p?.name === path) : undefined;
      return hit ? String(hit.value ?? '') : undefined;
    };
    const scriptTask = active.find((t) => t.status === 'PENDING' && (t.payload as any)?.source === 'script');

    if (isCurrent) {
      // Valor já está no equipamento: se a tarefa pendente dos scripts ia mudar, retira.
      if (scriptTask && valueIn(scriptTask.payload) !== undefined) await this.removeFromScriptTask(scriptTask, path);
      return { status: 'unchanged' };
    }
    // Algum comando ativo já vai aplicar este mesmo valor?
    if (active.some((t) => { const v = valueIn(t.payload); return v !== undefined && sameValue(v, desired); })) {
      return { status: 'unchanged' };
    }

    if (scriptTask) {
      const params: { name: string; value: string }[] = (((scriptTask.payload as any).params || []) as any[]).filter((p) => p.name !== path);
      params.push({ name: path, value: desired });
      await this.prisma.task.update({ where: { id: scriptTask.id }, data: { payload: { params, source: 'script' } } });
    } else {
      await this.prisma.task.create({
        data: { deviceId, type: 'SetParameterValues', status: 'PENDING', payload: { params: [{ name: path, value: desired }], source: 'script' }, tenantId },
      });
    }
    return { status: 'queued' };
  }

  private async removeFromScriptTask(task: { id: string; payload: any }, path: string) {
    const params = ((task.payload?.params || []) as any[]).filter((p) => p.name !== path);
    if (params.length) {
      await this.prisma.task.update({ where: { id: task.id }, data: { payload: { params, source: 'script' } } });
    } else {
      await this.prisma.task.update({ where: { id: task.id }, data: { status: 'CANCELLED', error: 'Sem alterações: valores já aplicados' } });
    }
  }

  /** Bloqueia o que tiraria o equipamento deste ACS ou trocaria a credencial dele. */
  private guardProtected(path: string, value: any, acsUrl?: string | null): string | null {
    if (/\.ManagementServer\.(Username|Password)$/.test(path)) {
      return 'Bloqueado: credencial TR-069 é gerenciada em Configurações → Credenciais TR-069';
    }
    if (/\.ManagementServer\.URL$/.test(path)) {
      const ours = acsUrl || process.env.ACS_PUBLIC_URL || '';
      const host = (u: string) => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };
      const target = host(String(value));
      if (!ours || !target || target !== host(ours)) {
        return `Bloqueado: URL do ACS diferente deste servidor (${target || value})`;
      }
    }
    return null;
  }

  /** Altera tag só quando necessário; retorna true se mudou. */
  private async setDeviceTag(deviceId: string, tag: string, add: boolean): Promise<boolean> {
    const device = await this.prisma.device.findUnique({ where: { id: deviceId }, select: { tags: true } });
    if (!device || !tag) return false;
    const has = (device.tags || []).includes(tag);
    if (has === add) return false;
    const tags = add ? [...device.tags, tag] : device.tags.filter((t) => t !== tag);
    await this.prisma.device.update({ where: { id: deviceId }, data: { tags } });
    return true;
  }
}

const READ_FRESH_MS = 60 * 60_000;

/** Compara valores TR-069 tolerando 1/true, 0/false e espaços. */
export function sameValue(a: string, b: string, caseInsensitive = false): boolean {
  const norm = (v: string) => {
    const s = String(v ?? '').trim();
    const l = s.toLowerCase();
    if (l === 'true' || l === '1') return 'true';
    if (l === 'false' || l === '0') return 'false';
    return caseInsensitive ? l : s;
  };
  return norm(a) === norm(b);
}
