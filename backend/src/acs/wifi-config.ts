/**
 * Configuração de Wi-Fi do CPE: leitura de todas as redes (com os caminhos de
 * cada campo e se são graváveis) e montagem das gravações para uma alteração.
 *
 * Modelos de dados suportados:
 *  - TR-098:  InternetGatewayDevice.LANDevice.N.WLANConfiguration.M
 *  - TR-181:  Device.WiFi.SSID.N + Radio + AccessPoint
 *  - ZTE:     InternetGatewayDevice.LANDevice.N.WIFI.SSID.M (mesma estrutura do TR-181)
 */
import { ParamWrite } from './write-guard';

type Params = Record<string, any>;

export interface WifiPaths {
  ssid: string;
  enable: string[];
  password: string[];
  hidden: string | null;      // SSIDAdvertisementEnabled (true = visível)
  channel: string | null;
  autoChannel: string | null;
}

export interface WifiConfigNet {
  /** Caminho base do SSID: identifica a rede nas alterações. */
  id: string;
  instance: number;
  band: '2.4 GHz' | '5 GHz' | '6 GHz' | null;
  ssid: string;
  enabled: boolean;
  hidden: boolean | null;
  channel: number | null;
  autoChannel: boolean | null;
  possibleChannels: number[];
  standard: string;
  bandwidth: string;
  security: string;
  clients: number | null;
  /** Senha atual, quando o roteador informa (muitos não informam) ou quando foi definida pelo sistema. */
  password: string | null;
  passwordSource: 'router' | 'system' | null;
  passwordSetAt: string | null;
  /** Redes de convidados/IoT costumam ser as instâncias além da primeira de cada banda. */
  primary: boolean;
  /** O canal é do rádio: alterar vale para todas as redes da mesma banda. */
  radioShared: boolean;
  canEdit: { ssid: boolean; password: boolean; enable: boolean; hidden: boolean; channel: boolean };
  paths: WifiPaths;
}

export interface WifiChanges {
  ssid?: string;
  password?: string;
  enabled?: boolean;
  hidden?: boolean;
  /** "auto" ou número do canal. */
  channel?: 'auto' | number;
}

/** Segredos definidos pelo sistema (o CPE não devolve a senha na leitura). */
export const WIFI_SECRETS_KEY = '__wifiSecrets__';

const str = (v: any): string => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim());
const bool = (v: any): boolean | null => {
  const s = str(v).toLowerCase();
  if (['1', 'true', 'up', 'enabled'].includes(s)) return true;
  if (['0', 'false', 'down', 'disabled'].includes(s)) return false;
  return null;
};
const int = (v: any): number | null => {
  const n = parseInt(str(v), 10);
  return Number.isFinite(n) ? n : null;
};

function bandOf(freq: string, standard: string, channel: number | null): WifiConfigNet['band'] {
  const f = freq.toLowerCase().replace(/\s/g, '');
  if (f.startsWith('6')) return '6 GHz';
  if (f.startsWith('5')) return '5 GHz';
  if (f.startsWith('2.4') || f.startsWith('2,4')) return '2.4 GHz';
  const std = standard.toLowerCase().split(/[,/\s]+/).filter(Boolean);
  if (std.includes('ax') && channel !== null) return channel > 14 ? '5 GHz' : '2.4 GHz';
  if (std.includes('b') || std.includes('g')) return '2.4 GHz';
  if (std.includes('a') || std.includes('ac')) return '5 GHz';
  if (channel !== null && channel > 0) return channel > 14 ? '5 GHz' : '2.4 GHz';
  return null;
}

/** "1-13" / "1,6,11" / "36,40,44-48" → números. */
function parseChannels(raw: string): number[] {
  const out = new Set<number>();
  for (const part of raw.split(/[,\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)-(\d+)$/);
    if (m) {
      const a = +m[1], b = +m[2];
      // Faixa de 5 GHz ("36-64") vem em passos de 4
      const step = a > 14 ? 4 : 1;
      for (let c = a; c <= b && out.size < 64; c += step) out.add(c);
    } else if (/^\d+$/.test(part)) out.add(+part);
  }
  return [...out].sort((a, b) => a - b);
}

const DEFAULT_CHANNELS: Record<string, number[]> = {
  '2.4 GHz': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
  '5 GHz': [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 149, 153, 157, 161, 165],
};

function securityLabel(mode: string, beacon = '', encryption = ''): string {
  const m = (mode || beacon).toLowerCase();
  if (!m) return '';
  if (m === 'none' || m === 'basic' && /none/i.test(encryption)) return 'Aberta (sem senha)';
  if (m.includes('wpa3') && m.includes('wpa2')) return 'WPA2/WPA3';
  if (m.includes('wpa3')) return 'WPA3';
  if (m === 'wpaand11i' || (m.includes('wpa') && m.includes('wpa2'))) return 'WPA/WPA2';
  if (m === '11i' || m.includes('wpa2')) return 'WPA2';
  if (m === 'wpa' || m.includes('wpa')) return 'WPA';
  if (m.includes('wep') || m === 'basic') return 'WEP';
  return mode || beacon;
}

export function listWifi(params: Params): WifiConfigNet[] {
  const p = params || {};
  const discovered = p.__discovered__ || {};
  const writableMap: Record<string, boolean> = discovered._writable || {};
  const verified = Object.keys(writableMap).length > 0;
  const has = (path: string) => path in p;
  const canWrite = (path: string | null | undefined) => !!path && (verified ? writableMap[path] === true : has(path));
  const secrets: Record<string, { value: string; at: string }> = p[WIFI_SECRETS_KEY] || {};

  const nets: WifiConfigNet[] = [];
  const keys = Object.keys(p);

  // ---------------------------------------------------------------- TR-098
  const tr098 = [...new Set(keys.map((k) => k.match(/^(InternetGatewayDevice\.LANDevice\.\d+\.WLANConfiguration\.\d+)\.SSID$/)?.[1]).filter(Boolean) as string[])];
  for (const base of tr098) {
    const g = (leaf: string) => str(p[`${base}.${leaf}`]);
    const channel = int(g('Channel'));
    const standard = g('Standard') || g('X_ZTE-COM_Standard');
    const band = bandOf(g('OperatingFrequencyBand') || g('X_ZTE-COM_OperatingFrequencyBand') || g('X_HW_OperatingFrequencyBand'), standard, channel);
    const passwordPaths = [`${base}.KeyPassphrase`, `${base}.PreSharedKey.1.KeyPassphrase`, `${base}.PreSharedKey.1.PreSharedKey`].filter(has);
    nets.push(finish({
      id: base,
      instance: +base.split('.').pop()!,
      band,
      ssid: g('SSID'),
      enabled: bool(g('Enable')) !== false,
      hidden: has(`${base}.SSIDAdvertisementEnabled`) ? bool(g('SSIDAdvertisementEnabled')) === false : null,
      channel,
      autoChannel: bool(g('AutoChannelEnable')),
      possibleChannels: parseChannels(g('PossibleChannels')),
      standard,
      bandwidth: g('X_ZTE-COM_BandWidth') || g('X_HW_HT20') || g('X_TP_Bandwidth') || '',
      security: securityLabel('', g('BeaconType'), g('BasicEncryptionModes')),
      clients: int(g('TotalAssociations')),
      paths: {
        ssid: `${base}.SSID`,
        enable: [`${base}.Enable`],
        password: passwordPaths.length ? passwordPaths : [`${base}.KeyPassphrase`],
        hidden: has(`${base}.SSIDAdvertisementEnabled`) ? `${base}.SSIDAdvertisementEnabled` : null,
        channel: has(`${base}.Channel`) ? `${base}.Channel` : null,
        autoChannel: has(`${base}.AutoChannelEnable`) ? `${base}.AutoChannelEnable` : null,
      },
    }));
  }

  // ------------------------------------------- TR-181 e variante ZTE WIFI.*
  for (const prefix of ['Device.WiFi', ...new Set(keys.map((k) => k.match(/^(InternetGatewayDevice\.LANDevice\.\d+\.WIFI)\./)?.[1]).filter(Boolean) as string[])]) {
    const esc = prefix.replace(/\./g, '\\.');
    const ssidBases = [...new Set(keys.map((k) => k.match(new RegExp(`^(${esc}\\.SSID\\.\\d+)\\.SSID$`))?.[1]).filter(Boolean) as string[])];
    if (!ssidBases.length) continue;
    // AccessPoint → SSID pela referência; sem referência, mesmo índice
    const apBySsid = new Map<string, string>();
    for (const k of keys) {
      const m = k.match(new RegExp(`^(${esc}\\.AccessPoint\\.\\d+)\\.SSIDReference$`));
      if (m) apBySsid.set(str(p[k]).replace(/\.$/, ''), m[1]);
    }
    for (const base of ssidBases) {
      const idx = base.split('.').pop()!;
      const ap = apBySsid.get(base) || (keys.some((k) => k.startsWith(`${prefix}.AccessPoint.${idx}.`)) ? `${prefix}.AccessPoint.${idx}` : null);
      let radio = str(p[`${base}.LowerLayers`]).split(',')[0].trim().replace(/\.$/, '');
      if (!radio && keys.some((k) => k.startsWith(`${prefix}.Radio.${idx}.`))) radio = `${prefix}.Radio.${idx}`;
      const r = (leaf: string) => (radio ? str(p[`${radio}.${leaf}`]) : '');
      const a = (leaf: string) => (ap ? str(p[`${ap}.${leaf}`]) : '');
      const channel = int(r('Channel'));
      const standard = r('OperatingStandards') || r('X_ZTE-COM_Standard');
      const band = bandOf(r('OperatingFrequencyBand') || str(p[`${base}.X_ZTE-COM_OperatingFrequencyBand`]), standard, channel);
      const passwordPaths = ap
        ? [`${ap}.Security.KeyPassphrase`, `${ap}.Security.X_TP_PreSharedKey`, `${ap}.Security.PreSharedKey`].filter(has)
        : [];
      nets.push(finish({
        id: base,
        instance: +idx,
        band,
        ssid: str(p[`${base}.SSID`]),
        enabled: bool(p[`${base}.Enable`]) !== false && (!ap || bool(a('Enable')) !== false),
        hidden: ap && has(`${ap}.SSIDAdvertisementEnabled`) ? bool(a('SSIDAdvertisementEnabled')) === false : null,
        channel,
        autoChannel: bool(r('AutoChannelEnable')),
        possibleChannels: parseChannels(r('PossibleChannels')),
        standard,
        bandwidth: r('OperatingChannelBandwidth') || r('CurrentOperatingChannelBandwidth') || r('X_ZTE-COM_BandWidth'),
        security: securityLabel(a('Security.ModeEnabled')),
        clients: ap ? int(a('AssociatedDeviceNumberOfEntries')) : null,
        paths: {
          ssid: `${base}.SSID`,
          enable: [`${base}.Enable`, ...(ap && has(`${ap}.Enable`) ? [`${ap}.Enable`] : [])],
          password: passwordPaths.length ? passwordPaths : ap ? [`${ap}.Security.KeyPassphrase`] : [],
          hidden: ap && has(`${ap}.SSIDAdvertisementEnabled`) ? `${ap}.SSIDAdvertisementEnabled` : null,
          channel: radio && has(`${radio}.Channel`) ? `${radio}.Channel` : null,
          autoChannel: radio && has(`${radio}.AutoChannelEnable`) ? `${radio}.AutoChannelEnable` : null,
        },
      }));
    }
  }

  function finish(n: Omit<WifiConfigNet, 'password' | 'passwordSource' | 'passwordSetAt' | 'primary' | 'radioShared' | 'canEdit'>): WifiConfigNet {
    const fromRouter = n.paths.password.map((x) => str(p[x])).find((v) => v && !/^\*+$/.test(v)) || null;
    const secret = secrets[n.id];
    const password = fromRouter ?? secret?.value ?? null;
    return {
      ...n,
      possibleChannels: n.possibleChannels.length ? n.possibleChannels : (n.band ? DEFAULT_CHANNELS[n.band] || [] : []),
      password,
      passwordSource: fromRouter ? 'router' : secret ? 'system' : null,
      passwordSetAt: !fromRouter && secret ? secret.at : null,
      primary: true,
      radioShared: false,
      canEdit: {
        ssid: canWrite(n.paths.ssid),
        password: n.paths.password.some(canWrite),
        enable: n.paths.enable.some(canWrite),
        hidden: canWrite(n.paths.hidden),
        channel: canWrite(n.paths.channel),
      },
    };
  }

  // Principal = menor instância de cada banda; canal compartilhado entre redes do mesmo rádio
  nets.sort((a, b) => a.instance - b.instance);
  const firstOfBand = new Map<string, string>();
  const byChannelPath = new Map<string, number>();
  for (const n of nets) {
    const key = n.band || `?${n.id}`;
    if (!firstOfBand.has(key)) firstOfBand.set(key, n.id);
    if (n.paths.channel) byChannelPath.set(n.paths.channel, (byChannelPath.get(n.paths.channel) || 0) + 1);
  }
  for (const n of nets) {
    n.primary = firstOfBand.get(n.band || `?${n.id}`) === n.id;
    n.radioShared = !!n.paths.channel && (byChannelPath.get(n.paths.channel) || 0) > 1;
  }
  return nets;
}

/** Gravações para aplicar `changes` em `net` (só o que mudou). */
export function buildWifiWrites(net: WifiConfigNet, changes: WifiChanges): ParamWrite[] {
  const w: ParamWrite[] = [];
  if (changes.ssid !== undefined && changes.ssid !== net.ssid) w.push({ name: net.paths.ssid, value: changes.ssid });
  if (changes.password) for (const path of net.paths.password) w.push({ name: path, value: changes.password });
  if (changes.enabled !== undefined && changes.enabled !== net.enabled) {
    for (const path of net.paths.enable) w.push({ name: path, value: changes.enabled ? '1' : '0' });
  }
  if (changes.hidden !== undefined && changes.hidden !== net.hidden && net.paths.hidden) {
    w.push({ name: net.paths.hidden, value: changes.hidden ? '0' : '1' });
  }
  if (changes.channel !== undefined) {
    if (changes.channel === 'auto') {
      if (net.autoChannel !== true && net.paths.autoChannel) w.push({ name: net.paths.autoChannel, value: '1' });
    } else if (net.paths.channel && (changes.channel !== net.channel || net.autoChannel)) {
      if (net.paths.autoChannel) w.push({ name: net.paths.autoChannel, value: '0' });
      w.push({ name: net.paths.channel, value: String(changes.channel) });
    }
  }
  return w;
}
