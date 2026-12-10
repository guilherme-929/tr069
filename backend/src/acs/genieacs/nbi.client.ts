import { Injectable, Logger } from '@nestjs/common';

/** Tarefa no formato da API NBI do GenieACS. */
export interface NbiTask {
  name: string;
  [key: string]: unknown;
}

export interface NbiTaskResult {
  /** _id da tarefa no GenieACS (ausente se executada e removida na hora). */
  id: string | null;
  /** 200 = executada imediatamente; 202 = enfileirada. */
  status: number;
  /** Mensagem do GenieACS (ex.: falha no connection request). */
  message: string;
}

export class NbiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/**
 * Cliente da NBI (Northbound Interface) do GenieACS.
 * A NBI fica apenas na rede interna do Docker e não tem autenticação,
 * por isso nunca deve ser exposta.
 */
@Injectable()
export class GenieacsNbiClient {
  private readonly logger = new Logger(GenieacsNbiClient.name);
  readonly baseUrl = (process.env.GENIEACS_NBI_URL || 'http://genieacs-nbi:7557').replace(/\/+$/, '');
  private readonly timeoutMs = parseInt(process.env.GENIEACS_NBI_TIMEOUT_MS || '15000', 10);

  private async request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const init: RequestInit = {
      method,
      headers: { Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'error',
    };
    if (body !== undefined) {
      if (Buffer.isBuffer(body)) {
        init.body = new Uint8Array(body);
      } else {
        init.body = JSON.stringify(body);
        (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
      }
    }
    try {
      return await fetch(this.baseUrl + path, init);
    } catch (err: any) {
      throw new NbiError(`GenieACS NBI indisponível (${method} ${path}): ${err.message}`);
    }
  }

  private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.request(method, path, body);
    const text = await res.text();
    if (!res.ok) throw new NbiError(`NBI ${method} ${path} → ${res.status}: ${text.slice(0, 200)}`, res.status);
    return (text ? JSON.parse(text) : null) as T;
  }

  private static qs(params: Record<string, unknown>): string {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      search.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    }
    const s = search.toString();
    return s ? `?${s}` : '';
  }

  // ---------------------------------------------------------------- devices

  findDevices(query: Record<string, unknown>, opts: { projection?: string[]; limit?: number; skip?: number; sort?: Record<string, 1 | -1> } = {}) {
    return this.json<any[]>('GET', '/devices/' + GenieacsNbiClient.qs({
      query,
      projection: opts.projection?.join(','),
      limit: opts.limit,
      skip: opts.skip,
      sort: opts.sort,
    }));
  }

  async getDevice(acsDeviceId: string, projection?: string[]): Promise<any | null> {
    const rows = await this.findDevices({ _id: acsDeviceId }, { projection });
    return rows[0] ?? null;
  }

  async deleteDevice(acsDeviceId: string): Promise<void> {
    const res = await this.request('DELETE', `/devices/${encodeURIComponent(acsDeviceId)}`);
    if (!res.ok && res.status !== 404) throw new NbiError(`Falha ao remover device: ${res.status}`, res.status);
  }

  // ------------------------------------------------------------------ tasks

  /**
   * Enfileira uma tarefa. Com connectionRequest=true o GenieACS tenta acordar
   * o equipamento na hora; com timeoutMs ele aguarda a execução.
   */
  async createTask(acsDeviceId: string, task: NbiTask, opts: { connectionRequest?: boolean; timeoutMs?: number } = {}): Promise<NbiTaskResult> {
    const params: string[] = [];
    if (opts.timeoutMs) params.push(`timeout=${opts.timeoutMs}`);
    if (opts.connectionRequest) params.push('connection_request');
    const path = `/devices/${encodeURIComponent(acsDeviceId)}/tasks${params.length ? '?' + params.join('&') : ''}`;
    const res = await this.request('POST', path, task);
    const text = await res.text();
    if (res.status !== 200 && res.status !== 202) {
      throw new NbiError(`NBI recusou a tarefa ${task.name} (${res.status}): ${text.slice(0, 200)}`, res.status);
    }
    let id: string | null = null;
    try {
      id = text ? (JSON.parse(text)._id ?? null) : null;
    } catch {
      /* corpo não-JSON */
    }
    return { id, status: res.status, message: res.statusText || '' };
  }

  async findTasks(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.json<any[]>('GET', '/tasks/' + GenieacsNbiClient.qs({
      query: { _id: { $in: ids } },
      projection: '_id',
    }));
    return new Set(rows.map((r) => String(r._id)));
  }

  async deleteTask(id: string): Promise<void> {
    const res = await this.request('DELETE', `/tasks/${encodeURIComponent(id)}`);
    if (!res.ok && res.status !== 404) throw new NbiError(`Falha ao remover tarefa ${id}: ${res.status}`, res.status);
  }

  // ----------------------------------------------------------------- faults

  /** No GenieACS o _id da falha de uma tarefa é "<deviceId>:task_<taskId>". */
  static faultIdFor(acsDeviceId: string, taskId: string): string {
    return `${acsDeviceId}:task_${taskId}`;
  }

  findFaults(ids: string[]): Promise<any[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.json<any[]>('GET', '/faults/' + GenieacsNbiClient.qs({ query: { _id: { $in: ids } } }));
  }

  async deleteFault(id: string): Promise<void> {
    const res = await this.request('DELETE', `/faults/${encodeURIComponent(id)}`);
    if (!res.ok && res.status !== 404) throw new NbiError(`Falha ao remover fault ${id}: ${res.status}`, res.status);
  }

  // ------------------------------------------------------ provisions/presets

  async putProvision(name: string, script: string): Promise<void> {
    const res = await this.request('PUT', `/provisions/${encodeURIComponent(name)}`, Buffer.from(script, 'utf8'), { 'Content-Type': 'text/plain' });
    if (!res.ok) throw new NbiError(`Falha ao gravar provision ${name}: ${res.status} ${(await res.text()).slice(0, 200)}`, res.status);
  }

  async getProvisionScript(name: string): Promise<string | null> {
    const rows = await this.json<any[]>('GET', '/provisions/' + GenieacsNbiClient.qs({ query: { _id: name } }));
    return rows[0]?.script ?? null;
  }

  async putPreset(name: string, preset: Record<string, unknown>): Promise<void> {
    const res = await this.request('PUT', `/presets/${encodeURIComponent(name)}`, preset);
    if (!res.ok) throw new NbiError(`Falha ao gravar preset ${name}: ${res.status} ${(await res.text()).slice(0, 200)}`, res.status);
  }

  // ------------------------------------------------------------------ files

  async fileExists(name: string): Promise<boolean> {
    const rows = await this.json<any[]>('GET', '/files/' + GenieacsNbiClient.qs({ query: { _id: name }, projection: '_id' }));
    return rows.length > 0;
  }

  async putFile(name: string, content: Buffer, meta: { fileType: string; oui?: string; productClass?: string; version?: string }): Promise<void> {
    const headers: Record<string, string> = { fileType: meta.fileType, 'Content-Type': 'application/octet-stream' };
    if (meta.oui) headers.oui = meta.oui;
    if (meta.productClass) headers.productClass = meta.productClass;
    if (meta.version) headers.version = meta.version;
    const res = await this.request('PUT', `/files/${encodeURIComponent(name)}`, content, headers);
    if (!res.ok) throw new NbiError(`Falha ao enviar arquivo ${name} ao GenieACS: ${res.status}`, res.status);
    this.logger.log(`Arquivo "${name}" (${content.length} bytes) publicado no GenieACS FS`);
  }
}
