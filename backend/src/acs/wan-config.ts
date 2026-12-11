/**
 * Edição das conexões WAN do CPE (login PPPoE, senha, liga/desliga, MTU).
 *
 * Alterar a WAN é arriscado: credencial errada deixa o cliente sem internet e,
 * se for a conexão por onde o CPE fala com o ACS (gerência TR-069), o
 * equipamento some do sistema até alguém ir ao local. Por isso:
 *  - a WAN de gerência é identificada e não pode ser desligada por aqui;
 *  - o frontend pede confirmação forte para qualquer alteração nela.
 */
import { ParamWrite } from './write-guard';

type Params = Record<string, any>;

export const WAN_SECRETS_KEY = '__wanSecrets__';

export interface WanEditable {
  id: string;
  kind: 'PPPoE' | 'IP';
  name: string;
  services: string;
  enabled: boolean;
  status: string;
  connected: boolean;
  ip: string;
  username: string;
  password: string | null;
  passwordSource: 'router' | 'system' | null;
  passwordSetAt: string | null;
  mtu: number | null;
  mtuLimits: [number, number];
  addressing: string;
  /** Conexão usada pelo CPE para falar com o ACS. */
  management: boolean;
  managementReason: string | null;
  carriesInternet: boolean;
  canEdit: { username: boolean; password: boolean; enable: boolean; mtu: boolean };
  paths: { username: string | null; password: string | null; enable: string; mtu: string | null };
}

export interface WanChanges {
  username?: string;
  password?: string;
  enabled?: boolean;
  mtu?: number;
}

const str = (v: any): string => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim());
const bool = (v: any) => /^(1|true|up|enabled)$/i.test(str(v));
const isUp = (s: string) => /^(connected|up)$/i.test(s);

function first(p: Params, ...paths: string[]): string {
  for (const x of paths) if (str(p[x])) return str(p[x]);
  return '';
}

export function listWan(params: Params): WanEditable[] {
  const p = params || {};
  const keys = Object.keys(p);
  const writable: Record<string, boolean> = p.__discovered__?._writable || {};
  const verified = Object.keys(writable).length > 0;
  const can = (path: string | null) => !!path && (verified ? writable[path] === true : path in p);
  const secrets: Record<string, { value: string; at: string }> = p[WAN_SECRETS_KEY] || {};
  const crHost = (() => {
    const url = first(p, 'InternetGatewayDevice.ManagementServer.ConnectionRequestURL', 'Device.ManagementServer.ConnectionRequestURL');
    try { return url ? new URL(url).hostname : ''; } catch { return ''; }
  })();

  const out: WanEditable[] = [];
  const push = (base: string, kind: 'PPPoE' | 'IP', g: (leaf: string) => string, extra: { services: string; ip: string; status: string; mtuLeaf: string }) => {
    const usernamePath = kind === 'PPPoE' ? `${base}.Username` : null;
    const passwordPath = kind === 'PPPoE' ? `${base}.Password` : null;
    const mtuPath = `${base}.${extra.mtuLeaf}` in p ? `${base}.${extra.mtuLeaf}` : null;
    const fromRouter = passwordPath ? str(p[passwordPath]) : '';
    const secret = secrets[base];
    const routerPw = fromRouter && !/^\*+$/.test(fromRouter) ? fromRouter : null;
    const svc = extra.services;
    const name = g('Name') || g('X_HW_ConnectionName') || base.split('.').slice(-3).join('.');
    let management = false;
    let reason: string | null = null;
    if (/tr-?069/i.test(svc) || /tr-?069/i.test(name)) { management = true; reason = 'serviço TR-069 nesta conexão'; }
    else if (crHost && extra.ip && crHost === extra.ip) { management = true; reason = 'o ACS acessa o equipamento por este IP'; }
    out.push({
      id: base,
      kind,
      name,
      services: svc,
      enabled: g('Enable') === '' ? true : bool(g('Enable')),
      status: extra.status,
      connected: isUp(extra.status),
      ip: extra.ip,
      username: kind === 'PPPoE' ? g('Username') : '',
      password: routerPw ?? secret?.value ?? null,
      passwordSource: routerPw ? 'router' : secret ? 'system' : null,
      passwordSetAt: !routerPw && secret ? secret.at : null,
      mtu: parseInt(g(extra.mtuLeaf), 10) || null,
      mtuLimits: kind === 'PPPoE' ? [1280, 1492] : [576, 1500],
      addressing: kind === 'PPPoE' ? 'PPPoE' : g('AddressingType') || 'IP',
      management,
      managementReason: reason,
      carriesInternet: /internet/i.test(svc) || (!svc && kind === 'PPPoE'),
      canEdit: { username: can(usernamePath), password: can(passwordPath), enable: can(`${base}.Enable`), mtu: can(mtuPath) },
      paths: { username: usernamePath, password: passwordPath, enable: `${base}.Enable`, mtu: mtuPath },
    });
  };

  // TR-098
  const tr098 = [...new Set(keys.map((k) => k.match(/^(InternetGatewayDevice\.WANDevice\.\d+\.WANConnectionDevice\.\d+\.WAN(?:PPP|IP)Connection\.\d+)\./)?.[1]).filter(Boolean) as string[])];
  for (const base of tr098) {
    const g = (leaf: string) => str(p[`${base}.${leaf}`]);
    const ppp = base.includes('WANPPPConnection');
    push(base, ppp ? 'PPPoE' : 'IP', g, {
      services: first(p, `${base}.X_HW_SERVICELIST`, `${base}.X_ZTE-COM_ServiceList`, `${base}.X_CT-COM_ServiceList`, `${base}.X_TP_ServiceType`, `${base}.ServiceList`),
      ip: g('ExternalIPAddress'),
      status: g('ConnectionStatus'),
      mtuLeaf: ppp ? 'MaxMRUSize' : 'MaxMTUSize',
    });
  }
  // TR-181 (PPP)
  for (const base of [...new Set(keys.map((k) => k.match(/^(Device\.PPP\.Interface\.\d+)\./)?.[1]).filter(Boolean) as string[])]) {
    const g = (leaf: string) => str(p[`${base}.${leaf}`]);
    push(base, 'PPPoE', g, { services: g('X_TP_ServiceType'), ip: g('IPCP.LocalIPAddress'), status: g('ConnectionStatus') || g('Status'), mtuLeaf: 'MaxMRUSize' });
  }

  // Sem marcação explícita: se só uma conexão está ativa, é por ela que o ACS fala com o CPE
  if (!out.some((w) => w.management)) {
    const up = out.filter((w) => w.connected);
    if (up.length === 1) { up[0].management = true; up[0].managementReason = 'única conexão ativa (provável gerência)'; }
  }
  return out.sort((a, b) => Number(b.carriesInternet) - Number(a.carriesInternet) || Number(b.connected) - Number(a.connected));
}

export function buildWanWrites(w: WanEditable, c: WanChanges): ParamWrite[] {
  const out: ParamWrite[] = [];
  if (c.username !== undefined && c.username !== w.username && w.paths.username) out.push({ name: w.paths.username, value: c.username });
  if (c.password && w.paths.password) out.push({ name: w.paths.password, value: c.password });
  if (c.mtu !== undefined && c.mtu !== w.mtu && w.paths.mtu) out.push({ name: w.paths.mtu, value: String(c.mtu) });
  if (c.enabled !== undefined && c.enabled !== w.enabled) out.push({ name: w.paths.enable, value: c.enabled ? '1' : '0' });
  return out;
}

export function validatePppCredential(v: string, label: string): string | null {
  if (!v) return `Informe ${label}`;
  if (v.length > 64) return `${label} pode ter no máximo 64 caracteres`;
  if (!/^[\x21-\x7e]+$/.test(v)) return `${label} não pode ter espaços, acentos ou emojis`;
  return null;
}
