// Leitura organizada da árvore de parâmetros de um CPE (TR-098 e TR-181) para
// as telas de detalhe: conexões WAN, rede local, portas LAN e redes Wi-Fi.

import { Tone } from './format';

export type Params = Record<string, any>;

/** Retrato normalizado gravado pelo backend (Device.snapshot). */
export interface CpeSnapshot {
  rx?: number; tx?: number; temperature?: number; voltage?: number; biasCurrent?: number;
  bytesIn?: number; bytesOut?: number; hosts?: number; hostsWifi?: number; wifi24?: number; wifi5?: number; wifi6?: number;
  ssid24?: string; ssid5?: string; channel24?: number; channel5?: number;
  pppoe?: string; wanStatus?: string; readAt?: string; opticalAt?: string;
}

const str = (v: any): string => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim());
const numOrNull = (v: any): number | null => {
  const s = str(v);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** Ordena caminhos pelos índices numéricos (SSID.2 antes de SSID.10). */
function byIndex(a: string, b: string): number {
  const pa = a.split('.'); const pb = b.split('.');
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    if (pa[i] === pb[i]) continue;
    const na = Number(pa[i]); const nb = Number(pb[i]);
    if (Number.isInteger(na) && Number.isInteger(nb)) return na - nb;
    return pa[i] < pb[i] ? -1 : 1;
  }
  return pa.length - pb.length;
}

/** Objetos que casam com o padrão (ex.: /^…WANPPPConnection\.\d+$/), pelas chaves existentes. */
function objects(p: Params, re: RegExp): string[] {
  const out = new Set<string>();
  for (const k of Object.keys(p)) {
    let i = k.lastIndexOf('.');
    while (i > 0) {
      const base = k.slice(0, i);
      if (re.test(base)) { out.add(base); break; }
      i = base.lastIndexOf('.');
    }
  }
  return [...out].sort(byIndex);
}

const first = (p: Params, ...keys: string[]) => keys.map((k) => str(p[k])).find(Boolean) || '';

/** Primeiro valor numérico em chaves (sob os prefixos) cujo nome sugere VLAN. */
function findVlan(p: Params, prefixes: string[]): string {
  for (const prefix of prefixes) {
    for (const [k, v] of Object.entries(p)) {
      if (!k.startsWith(prefix + '.')) continue;
      const leaf = k.slice(prefix.length + 1);
      if (/vlan(id|mark)?$/i.test(leaf) && !/priority|enable|mode/i.test(leaf)) {
        const n = numOrNull(v);
        if (n !== null && n > 0 && n < 4095) return String(n);
      }
    }
  }
  return '';
}

function findIpv6(p: Params, base: string, prefix: boolean): string {
  for (const [k, v] of Object.entries(p)) {
    if (!k.startsWith(base + '.')) continue;
    const leaf = k.slice(base.length + 1);
    if (!/ipv6/i.test(leaf)) continue;
    if (prefix !== /prefix/i.test(leaf)) continue;
    const s = str(v);
    if (s.includes(':') && !/^fe80/i.test(s)) return s;
  }
  return '';
}

// ------------------------------------------------------------------ WAN

export interface WanConnection {
  path: string;
  kind: 'PPPoE' | 'IP';
  name: string;
  status: string;
  connected: boolean;
  ip: string;
  username: string;
  type: string;
  mask: string;
  gateway: string;
  dns: string;
  services: string;
  vlan: string;
  mtu: string;
  uptime: number | null;
  mac: string;
  ipv6: string;
  ipv6Prefix: string;
}

const isUp = (s: string) => /^(connected|up)$/i.test(s);

export function wanConnections(p: Params): WanConnection[] {
  const out: WanConnection[] = [];
  for (const base of objects(p, /^InternetGatewayDevice\.WANDevice\.\d+\.WANConnectionDevice\.\d+\.WAN(PPP|IP)Connection\.\d+$/)) {
    const g = (leaf: string) => str(p[`${base}.${leaf}`]);
    const ppp = base.includes('WANPPPConnection');
    const connDev = base.replace(/\.WAN(PPP|IP)Connection\.\d+$/, '');
    const status = g('ConnectionStatus');
    const transport = ppp ? 'PPPoE' : g('AddressingType') || '';
    out.push({
      path: base,
      kind: ppp ? 'PPPoE' : 'IP',
      name: g('Name') || g('X_HW_ConnectionName') || base.split('.').slice(-3).join('.'),
      status,
      connected: isUp(status),
      ip: g('ExternalIPAddress'),
      username: ppp ? g('Username') : '',
      type: [g('ConnectionType'), transport].filter(Boolean).join(' · '),
      mask: g('SubnetMask'),
      gateway: ppp ? g('RemoteIPAddress') || g('DefaultGateway') : g('DefaultGateway'),
      dns: g('DNSServers').replace(/,/g, ', '),
      services: first(p, `${base}.X_HW_SERVICELIST`, `${base}.X_ZTE-COM_ServiceList`, `${base}.X_CT-COM_ServiceList`, `${base}.X_TP_ServiceType`, `${base}.ServiceList`),
      vlan: findVlan(p, [base, connDev]),
      mtu: g(ppp ? 'MaxMRUSize' : 'MaxMTUSize') || g('MaxMTUSize') || g('X_HW_MTU'),
      uptime: numOrNull(g('Uptime')),
      mac: g('MACAddress'),
      ipv6: findIpv6(p, base, false),
      ipv6Prefix: findIpv6(p, base, true),
    });
  }

  // TR-181
  const vlan181 = findVlan(p, ['Device.Ethernet.VLANTermination.1']);
  for (const base of objects(p, /^Device\.PPP\.Interface\.\d+$/)) {
    const g = (leaf: string) => str(p[`${base}.${leaf}`]);
    const status = g('ConnectionStatus') || g('Status');
    out.push({
      path: base, kind: 'PPPoE', name: g('Name') || base, status, connected: isUp(status),
      ip: g('IPCP.LocalIPAddress'), username: g('Username'), type: 'PPPoE', mask: '',
      gateway: g('IPCP.RemoteIPAddress'), dns: g('IPCP.DNSServers').replace(/,/g, ', '), services: '',
      vlan: vlan181, mtu: g('MaxMRUSize'), uptime: null, mac: '', ipv6: '', ipv6Prefix: '',
    });
  }
  if (out.length === 0) {
    for (const base of objects(p, /^Device\.IP\.Interface\.\d+$/)) {
      const g = (leaf: string) => str(p[`${base}.${leaf}`]);
      const name = g('Name');
      // Ignora a ponte da LAN e o loopback
      if (/^(br|lan|lo)/i.test(name) || /Bridging/.test(g('LowerLayers'))) continue;
      const status = g('Status');
      out.push({
        path: base, kind: 'IP', name: name || base, status, connected: isUp(status),
        ip: g('IPv4Address.1.IPAddress'), username: '', type: g('Type') || 'IP', mask: g('IPv4Address.1.SubnetMask'),
        gateway: '', dns: '', services: '', vlan: vlan181, mtu: g('MaxMTUSize'), uptime: null, mac: '',
        ipv6: str(p[`${base}.IPv6Address.1.IPAddress`]), ipv6Prefix: str(p[`${base}.IPv6Prefix.1.Prefix`]),
      });
    }
  }
  // Principal primeiro: conectada com login PPPoE, depois conectadas, depois o resto
  const score = (c: WanConnection) => (c.connected ? 2 : 0) + (c.kind === 'PPPoE' ? 1 : 0);
  return out.sort((a, b) => score(b) - score(a));
}

/** Conexão de internet "principal": PPPoE (mesmo se caiu) ou a primeira conectada. */
export function mainWan(list: WanConnection[]): WanConnection | undefined {
  return list.find((c) => c.kind === 'PPPoE' && c.connected)
    || list.find((c) => c.kind === 'PPPoE')
    || list.find((c) => c.connected)
    || list[0];
}

// ------------------------------------------------------------------ LAN

export interface LanInfo {
  dhcpEnabled: boolean | null;
  gateway: string;
  rangeStart: string;
  rangeEnd: string;
  mask: string;
  lease: number | null;
  dns: string;
  lanIp: string;
}

const boolOf = (v: string): boolean | null => (v === '' ? null : ['1', 'true'].includes(v.toLowerCase()));

export function lanInfo(p: Params): LanInfo {
  const b = 'InternetGatewayDevice.LANDevice.1.LANHostConfigManagement';
  if (Object.keys(p).some((k) => k.startsWith(b + '.'))) {
    const g = (leaf: string) => str(p[`${b}.${leaf}`]);
    return {
      dhcpEnabled: boolOf(g('DHCPServerEnable')),
      gateway: g('IPRouters'),
      rangeStart: g('MinAddress'),
      rangeEnd: g('MaxAddress'),
      mask: g('SubnetMask'),
      lease: numOrNull(g('DHCPLeaseTime')),
      dns: g('DNSServers').replace(/,/g, ', '),
      lanIp: g('IPInterface.1.IPInterfaceIPAddress') || g('IPRouters'),
    };
  }
  const pool = 'Device.DHCPv4.Server.Pool.1';
  const g = (leaf: string) => str(p[`${pool}.${leaf}`]);
  return {
    dhcpEnabled: boolOf(str(p['Device.DHCPv4.Server.Enable']) || g('Enable')),
    gateway: g('IPRouters'),
    rangeStart: g('MinAddress'),
    rangeEnd: g('MaxAddress'),
    mask: g('SubnetMask'),
    lease: numOrNull(g('LeaseTime')),
    dns: g('DNSServers').replace(/,/g, ', '),
    lanIp: str(p['Device.IP.Interface.1.IPv4Address.1.IPAddress']) || g('IPRouters'),
  };
}

// ------------------------------------------------------------ portas LAN

export interface LanPort { name: string; status: 'up' | 'down' | 'disabled' | 'unknown'; speed: string }

function portStatus(raw: string, enable: string): LanPort['status'] {
  if (['0', 'false'].includes(enable.toLowerCase())) return 'disabled';
  if (/^up$/i.test(raw)) return 'up';
  if (/nolink|down|disconnected/i.test(raw)) return 'down';
  if (/disabled/i.test(raw)) return 'disabled';
  return 'unknown';
}

export function lanPorts(p: Params): LanPort[] {
  const tr098 = objects(p, /^InternetGatewayDevice\.LANDevice\.1\.LANEthernetInterfaceConfig\.\d+$/);
  if (tr098.length) {
    return tr098.map((base, i) => {
      const g = (leaf: string) => str(p[`${base}.${leaf}`]);
      const st = portStatus(g('Status'), g('Enable'));
      const rate = g('MaxBitRate');
      return { name: `LAN ${i + 1}`, status: st, speed: st === 'up' && rate && !/auto/i.test(rate) ? `${rate} Mb/s` : '' };
    });
  }
  return objects(p, /^Device\.Ethernet\.Interface\.\d+$/)
    .filter((base) => !['1', 'true'].includes(str(p[`${base}.Upstream`]).toLowerCase()))
    .map((base, i) => {
      const g = (leaf: string) => str(p[`${base}.${leaf}`]);
      const st = portStatus(g('Status'), g('Enable'));
      const rate = numOrNull(g('CurrentBitRate'));
      return { name: `LAN ${i + 1}`, status: st, speed: st === 'up' && rate ? `${rate} Mb/s` : '' };
    });
}

// ----------------------------------------------------------------- Wi-Fi

export interface WifiNet {
  index: string;
  band: '2.4 GHz' | '5 GHz' | '6 GHz' | '';
  ssid: string;
  enabled: boolean;
  channel: string;
  autoChannel: boolean | null;
  clients: number | null;
  standard: string;
}

function bandOf(freq: string, standard: string): WifiNet['band'] {
  const f = freq.toLowerCase().replace(/\s/g, '');
  if (f.startsWith('6')) return '6 GHz';
  if (f.startsWith('5')) return '5 GHz';
  if (f.startsWith('2.4') || f.startsWith('2,4')) return '2.4 GHz';
  const std = standard.toLowerCase().split(/[,/\s]+/);
  if (std.includes('b') || std.includes('g')) return '2.4 GHz';
  if (std.includes('a') || std.includes('ac')) return '5 GHz';
  return '';
}

export function wifiNetworks(p: Params): WifiNet[] {
  const tr098 = objects(p, /^InternetGatewayDevice\.LANDevice\.\d+\.WLANConfiguration\.\d+$/)
    .filter((b) => `${b}.SSID` in p);
  if (tr098.length) {
    return tr098.map((base) => {
      const g = (leaf: string) => str(p[`${base}.${leaf}`]);
      const standard = g('Standard') || g('X_ZTE-COM_Standard');
      return {
        index: base.split('.').pop()!,
        band: bandOf(g('OperatingFrequencyBand') || g('X_ZTE-COM_OperatingFrequencyBand') || g('X_HW_OperatingFrequencyBand'), standard),
        ssid: g('SSID'),
        enabled: boolOf(g('Enable')) !== false,
        channel: g('Channel'),
        autoChannel: boolOf(g('AutoChannelEnable')),
        clients: numOrNull(g('TotalAssociations')),
        standard,
      };
    });
  }
  const aps = new Map<string, string>();
  for (const k of Object.keys(p)) {
    const m = k.match(/^(Device\.WiFi\.AccessPoint\.\d+)\.SSIDReference$/);
    if (m) aps.set(str(p[k]).replace(/\.$/, ''), m[1]);
  }
  return objects(p, /^Device\.WiFi\.SSID\.\d+$/).filter((b) => `${b}.SSID` in p).map((base) => {
    const radio = str(p[`${base}.LowerLayers`]).split(',')[0].trim().replace(/\.$/, '');
    const r = (leaf: string) => (radio ? str(p[`${radio}.${leaf}`]) : '');
    const ap = aps.get(base);
    return {
      index: base.split('.').pop()!,
      band: bandOf(r('OperatingFrequencyBand'), r('OperatingStandards')),
      ssid: str(p[`${base}.SSID`]),
      enabled: boolOf(str(p[`${base}.Enable`])) !== false,
      channel: r('Channel'),
      autoChannel: boolOf(r('AutoChannelEnable')),
      clients: ap ? numOrNull(p[`${ap}.AssociatedDeviceNumberOfEntries`]) : null,
      standard: r('OperatingStandards'),
    };
  });
}

// ---------------------------------------------------------------- formatos

export const RX_LIMITS = { strong: -8, ideal: -25, bad: -27 } as const;

export function rxQuality(rx?: number | null): { label: string; tone: Tone } {
  if (rx === undefined || rx === null) return { label: 'Sem leitura', tone: 'neutral' };
  if (rx > RX_LIMITS.strong) return { label: 'Forte demais', tone: 'warning' };
  if (rx >= RX_LIMITS.ideal) return { label: 'Ideal', tone: 'success' };
  if (rx >= RX_LIMITS.bad) return { label: 'No limite', tone: 'warning' };
  return { label: 'Ruim', tone: 'danger' };
}

export function bytes(n?: number | null): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n; let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toLocaleString('pt-BR', { maximumFractionDigits: v >= 100 || i === 0 ? 0 : 1 })} ${units[i]}`;
}

export function dbm(n?: number | null): string {
  return n === undefined || n === null ? '—' : n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** "0d 20h 56m" */
export function duration(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || seconds < 0) return '—';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${d}d ${h}h ${m}m`;
}

export function money(n?: number | null): string {
  return n === undefined || n === null ? '' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** Cores das séries (validadas para daltonismo em claro e escuro). */
export function seriesColors(): { a: string; b: string } {
  const dark = document.documentElement.classList.contains('dark');
  return dark ? { a: '#338ced', b: '#e76624' } : { a: '#257de0', b: '#f47230' };
}
