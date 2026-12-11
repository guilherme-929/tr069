import { createHash } from 'crypto';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { GenieacsNbiClient, NbiTask } from './nbi.client';
import { coerceValue } from './device-tree';

export class UnsupportedTaskError extends Error {}

const MAX_FIRMWARE_BYTES = parseInt(process.env.GENIEACS_MAX_FIRMWARE_MB || '256', 10) * 1024 * 1024;

type Root = 'Device' | 'InternetGatewayDevice';

/** Hosts internos liberados explicitamente para firmware (ex.: "fw.interno,10.0.0.5"). */
const FIRMWARE_ALLOWED_HOSTS = (process.env.GENIEACS_FIRMWARE_ALLOWED_HOSTS || '')
  .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);

function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
    return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/**
 * Proteção contra SSRF: o backend só baixa firmware de endereços públicos,
 * salvo hosts liberados em GENIEACS_FIRMWARE_ALLOWED_HOSTS. Sem isso, uma URL
 * como http://genieacs-nbi:7557/ ou http://127.0.0.1:6379/ seria acessada
 * de dentro da rede interna.
 */
export async function assertSafeFirmwareUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsupportedTaskError('URL de firmware inválida');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UnsupportedTaskError('URL de firmware deve ser http(s)');
  if (url.username || url.password) throw new UnsupportedTaskError('URL de firmware não pode conter credenciais');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (FIRMWARE_ALLOWED_HOSTS.includes(host)) return url;
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  } catch {
    throw new UnsupportedTaskError(`Host do firmware não resolve: ${host}`);
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new UnsupportedTaskError(`Host do firmware é interno/privado (${host}); libere em GENIEACS_FIRMWARE_ALLOWED_HOSTS se for intencional`);
  }
  return url;
}

/** Raiz do modelo de dados a partir dos parâmetros já sincronizados. */
export function rootFromParameters(params: Record<string, unknown> | null | undefined): Root | null {
  const keys = Object.keys(params || {});
  if (keys.some((k) => k.startsWith('InternetGatewayDevice.'))) return 'InternetGatewayDevice';
  if (keys.some((k) => k.startsWith('Device.'))) return 'Device';
  return null;
}

function objectName(path: string, root: Root | null): string {
  const clean = path.replace(/\*+$/, '').replace(/\.+$/, '');
  if (clean) return clean;
  if (!root) throw new UnsupportedTaskError('Modelo de dados do equipamento ainda desconhecido (aguarde o primeiro Inform)');
  return root;
}

/** Normaliza os formatos de payload de SPV usados no sistema para { path: value }. */
export function spvParams(payload: any): Record<string, unknown> {
  if (payload?.parameters && typeof payload.parameters === 'object') return { ...payload.parameters };
  const out: Record<string, unknown> = {};
  if (Array.isArray(payload?.params)) {
    for (const p of payload.params) if (p?.name) out[p.name] = p.value ?? '';
  }
  return out;
}

/**
 * Traduz uma Task do sistema (Prisma) para uma ou mais tarefas da NBI do
 * GenieACS. Retorna [] quando não há nada a enviar ao equipamento.
 */
export async function mapTask(
  task: { id: string; type: string; payload: any },
  ctx: { acsDeviceId: string; root: Root | null; nbi: GenieacsNbiClient },
): Promise<NbiTask[]> {
  const payload = task.payload || {};

  switch (task.type) {
    case 'Reboot':
      return [{ name: 'reboot' }];

    case 'FactoryReset':
      return [{ name: 'factoryReset' }];

    case 'GetRPCMethods':
      return [];

    case 'GetParameterNames':
      // O GenieACS descobre nomes e valores juntos com refreshObject.
      return [{ name: 'refreshObject', objectName: objectName(payload.parameterPath || '', ctx.root) }];

    case 'GetParameterValues': {
      let names: string[] = Array.isArray(payload.names) && payload.names.length ? payload.names : ['Device.DeviceInfo.'];
      // "Ler tudo" pede as duas raízes; pedir a que o equipamento não tem
      // (InternetGatewayDevice. num TR-181, ou Device. num TR-098) faz alguns
      // firmwares responderem Fault 9005 e a leitura inteira falha.
      if (ctx.root) {
        const other = ctx.root === 'Device' ? 'InternetGatewayDevice' : 'Device';
        const own = names.filter((n) => n !== other && !n.startsWith(`${other}.`));
        names = own.length ? own : [`${ctx.root}.`];
      }
      const leaves = names.filter((n) => !n.endsWith('.') && !n.endsWith('*'));
      const objects = [...new Set(names.filter((n) => n.endsWith('.') || n.endsWith('*')).map((n) => objectName(n, ctx.root)))];
      const tasks: NbiTask[] = objects.map((o) => ({ name: 'refreshObject', objectName: o }));
      if (leaves.length) tasks.push({ name: 'getParameterValues', parameterNames: leaves });
      return tasks;
    }

    case 'SetParameterValues':
    case 'Provision': {
      const params = spvParams(payload);
      const paths = Object.keys(params);
      if (paths.length === 0) return [];
      // Descobre o tipo XSD de cada parâmetro para enviar o valor correto
      // (ex.: xsd:boolean em vez de "1" string, que muitas CPEs rejeitam).
      const doc = await ctx.nbi.getDevice(ctx.acsDeviceId, paths);
      const typeOf = (path: string): string | undefined => {
        let node = doc;
        for (const part of path.split('.')) node = node?.[part];
        return typeof node?._type === 'string' ? node._type : undefined;
      };
      const parameterValues = paths.map((path) => {
        const type = typeOf(path);
        return type ? [path, coerceValue(params[path], type), type] : [path, String(params[path] ?? '')];
      });
      return [{ name: 'setParameterValues', parameterValues }];
    }

    case 'Download': {
      if (payload.acsFile) {
        return [{ name: 'download', file: payload.acsFile, ...(payload.fileType && { fileType: payload.fileType }) }];
      }
      const url: string = payload.url || '';
      if (!url) throw new UnsupportedTaskError('Download sem URL');
      const parsed = await assertSafeFirmwareUrl(url);
      const fileType = payload.fileType || '1 Firmware Upgrade Image';
      const base = (parsed.pathname.split('/').pop() || 'firmware.bin').replace(/[^\w.\-]/g, '_') || 'firmware.bin';
      // Mesmo arquivo (mesma URL) é publicado uma única vez no GenieACS FS.
      const fileName = `${createHash('sha1').update(url).digest('hex').slice(0, 12)}-${base}`;
      if (!(await ctx.nbi.fileExists(fileName))) {
        // redirect: 'error' impede que um servidor externo redirecione para um endereço interno
        const res = await fetch(parsed, { signal: AbortSignal.timeout(5 * 60_000), redirect: 'error' });
        if (!res.ok) throw new Error(`Não foi possível baixar o firmware (${res.status}) de ${url}`);
        const declared = Number(res.headers.get('content-length') || 0);
        if (declared > MAX_FIRMWARE_BYTES) throw new UnsupportedTaskError(`Firmware maior que o limite (${declared} bytes)`);
        const content = Buffer.from(await res.arrayBuffer());
        if (content.length > MAX_FIRMWARE_BYTES) throw new UnsupportedTaskError(`Firmware maior que o limite (${content.length} bytes)`);
        await ctx.nbi.putFile(fileName, content, { fileType });
      }
      return [{ name: 'download', file: fileName, fileType }];
    }

    default:
      throw new UnsupportedTaskError(`Tipo de tarefa não suportado pelo motor GenieACS: ${task.type}`);
  }
}
