/**
 * "Retrato" normalizado de um CPE a partir da árvore de parâmetros que ele
 * reportou: sinal óptico, contadores de tráfego da WAN, hosts, Wi-Fi e PPPoE.
 *
 * Cada fabricante expõe o sinal óptico num objeto próprio (Huawei
 * X_GponInterafceConfig, ZTE X_ZTE-COM_WANPONInterfaceConfig, TR-181
 * Device.Optical.Interface…) e em unidades diferentes (dBm, 0,001 dBm,
 * 0,1 µW). Aqui tudo vira dBm, °C, V e mA.
 */
import { buildProfile } from '../models/model-profile';

export interface CpeSnapshot {
  rx?: number;          // dBm
  tx?: number;          // dBm
  temperature?: number; // °C
  voltage?: number;     // V
  biasCurrent?: number; // mA
  bytesIn?: number;     // contador bruto da WAN (download)
  bytesOut?: number;    // contador bruto da WAN (upload)
  hosts?: number;
  hostsWifi?: number;
  /** Clientes Wi-Fi por banda (soma das redes, inclusive convidados). */
  wifi24?: number;
  wifi5?: number;
  wifi6?: number;
  ssid24?: string;
  ssid5?: string;
  channel24?: number;
  channel5?: number;
  pppoe?: string;
  wanStatus?: string;
  /** Leitura mais recente entre os valores medidos (ISO). */
  readAt?: string;
  /** Quando o roteador informou o sinal óptico exibido (ISO). */
  opticalAt?: string;
}

type Params = Record<string, any>;

/** Caminhos medidos (mudam a todo momento): não justificam regravar a árvore inteira. */
export const METRIC_PATH_RE =
  /(Gpon|GPON|PON|Pon|Optical|Interafce)[^.]*\.(?:[^.]+\.)?(?:X_[A-Za-z0-9-]+_)?(RXPower|TXPower|RxPower|TxPower|OpticalSignalLevel|TransmitOpticalLevel|Temperature|TransceiverTemperature|SupplyVoltage|SupplyVottage|BiasCurrent)$|^Device\.Optical\.Interface\.\d+\.(?:[^.]+\.)?[^.]+$|\.Stats\.[^.]+$|\.TotalBytes(Received|Sent)$|\.TotalPackets(Received|Sent)$|\.HostNumberOfEntries$|\.TotalAssociations$|\.AssociatedDeviceNumberOfEntries$/;

/**
 * Leituras que o GenieACS deve renovar a cada coleta (provision do sistema).
 * Caminhos que o equipamento não tem são ignorados pelo GenieACS.
 */
export const COLLECT_PATHS = [
  // Sinal óptico — Huawei, ZTE, padrão chinês (CT-COM), FiberHome
  ...['X_GponInterafceConfig', 'X_GponInterfaceConfig', 'X_ZTE-COM_WANPONInterfaceConfig', 'X_CT-COM_GponInterfaceConfig', 'X_CT-COM_EponInterfaceConfig', 'X_FH_GponInterfaceConfig']
    .flatMap((obj) => ['RXPower', 'TXPower', 'Temperature', 'TransceiverTemperature', 'SupplyVoltage', 'SupplyVottage', 'BiasCurrent']
      .map((leaf) => `InternetGatewayDevice.WANDevice.*.${obj}.${leaf}`)),
  'Device.Optical.Interface.*.OpticalSignalLevel',
  'Device.Optical.Interface.*.TransmitOpticalLevel',
  'Device.Optical.Interface.*.Stats.BytesReceived',
  'Device.Optical.Interface.*.Stats.BytesSent',
  // Tráfego e estado da WAN
  'InternetGatewayDevice.WANDevice.*.WANCommonInterfaceConfig.TotalBytesReceived',
  'InternetGatewayDevice.WANDevice.*.WANCommonInterfaceConfig.TotalBytesSent',
  ...['WANPPPConnection', 'WANIPConnection'].flatMap((c) => [
    `InternetGatewayDevice.WANDevice.*.WANConnectionDevice.*.${c}.*.Stats.EthernetBytesReceived`,
    `InternetGatewayDevice.WANDevice.*.WANConnectionDevice.*.${c}.*.Stats.EthernetBytesSent`,
    `InternetGatewayDevice.WANDevice.*.WANConnectionDevice.*.${c}.*.ConnectionStatus`,
    `InternetGatewayDevice.WANDevice.*.WANConnectionDevice.*.${c}.*.ExternalIPAddress`,
  ]),
  'Device.PPP.Interface.*.Stats.BytesReceived',
  'Device.PPP.Interface.*.Stats.BytesSent',
  'Device.PPP.Interface.*.Status',
  // IP da WAN em TR-181 (TP-Link etc.): sem isto o GenieACS nunca relê o endereço
  'Device.PPP.Interface.*.IPCP.LocalIPAddress',
  'Device.IP.Interface.*.Status',
  'Device.IP.Interface.*.LowerLayers',
  'Device.IP.Interface.*.IPv4Address.*.IPAddress',
  // Hosts e clientes Wi-Fi
  'InternetGatewayDevice.LANDevice.*.Hosts.HostNumberOfEntries',
  'InternetGatewayDevice.LANDevice.*.WLANConfiguration.*.TotalAssociations',
  'Device.Hosts.HostNumberOfEntries',
  'Device.WiFi.AccessPoint.*.AssociatedDeviceNumberOfEntries',
];

/**
 * Tabelas de aparelhos conectados, relidas uma vez por janela de coleta:
 * a lista de instâncias (quem entrou/saiu) e os valores de cada uma.
 */
export const COLLECT_TABLES = [
  'InternetGatewayDevice.LANDevice.*.Hosts.Host.*',
  'InternetGatewayDevice.LANDevice.*.WLANConfiguration.*.AssociatedDevice.*',
  'Device.Hosts.Host.*',
  'Device.WiFi.AccessPoint.*.AssociatedDevice.*',
];

function str(v: any): string {
  if (v === null || v === undefined || typeof v === 'object') return '';
  return String(v).trim();
}

function num(v: any): number | undefined {
  const s = str(v);
  if (!s) return undefined;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Potência óptica em dBm, qualquer que seja a unidade do fabricante. */
export function toDbm(raw: any, milliUnits = false): number | undefined {
  const n = num(raw);
  if (n === undefined || n === 0) return undefined;
  if (milliUnits && Math.abs(n) > 100) return round(n / 1000);
  if (n >= -50 && n <= 15) return round(n);
  if (n < -50) {
    // 0,01 ou 0,001 dBm por unidade
    for (const div of [10, 100, 1000]) if (n / div >= -50) return round(n / div);
    return undefined;
  }
  // Positivo e grande: potência em 0,1 µW (1 mW = 10000)
  const dbm = 10 * Math.log10(n / 10000);
  return dbm >= -50 && dbm <= 15 ? round(dbm) : undefined;
}

function toCelsius(raw: any): number | undefined {
  const n = num(raw);
  if (n === undefined) return undefined;
  const c = Math.abs(n) > 200 ? n / 256 : n; // SFF-8472: 1/256 °C
  return c > -40 && c < 150 ? round(c, 1) : undefined;
}

function toVolts(raw: any): number | undefined {
  const n = num(raw);
  if (!n) return undefined;
  const v = n >= 10000 ? n / 10000 : n >= 100 ? n / 1000 : n; // 100 µV, mV ou V
  return v > 0 && v < 10 ? round(v) : undefined;
}

function toMilliAmps(raw: any): number | undefined {
  const n = num(raw);
  if (n === undefined || n < 0) return undefined;
  const ma = n > 200 ? n / 1000 : n; // µA ou mA
  return ma < 200 ? round(ma, 1) : undefined;
}

/**
 * Objetos que carregam o sinal óptico. Além dos conhecidos, aceita objetos de
 * fabricante no TR-181 (Device.X_<VENDOR>_GPON…, Device.Optical.Interface.N.X_<VENDOR>_…),
 * como fazem TP-Link e outros que estendem o padrão.
 */
const PON_WORD = '(?:Gpon|GPON|gpon|PON|Pon|XPON|Xpon|Epon|EPON|Optical|Optic|Interafce|Transceiver|SFP)';
const OPTICAL_OBJ_RE = new RegExp(
  `^(?:InternetGatewayDevice\\.WANDevice\\.\\d+\\.X_[A-Za-z0-9_-]*${PON_WORD}[A-Za-z0-9_]*(?:\\.[A-Za-z0-9_]+)?`
  + `|InternetGatewayDevice\\.X_[A-Za-z0-9-]+_[A-Za-z0-9_]*${PON_WORD}[A-Za-z0-9_]*(?:\\.\\d+)?(?:\\.[A-Za-z0-9_]+)?`
  + `|Device\\.Optical\\.Interface\\.\\d+(?:\\.X_[A-Za-z0-9_-]+)?`
  + `|Device\\.X_[A-Za-z0-9-]+_[A-Za-z0-9_]*${PON_WORD}[A-Za-z0-9_]*(?:\\.(?:Interface\\.)?\\d+)?(?:\\.[A-Za-z0-9_]+)?)$`,
);

const RX_LEAVES = ['RXPower', 'RxPower', 'OpticalSignalLevel', 'RxOpticalPower', 'ReceivePower', 'RxPwr', 'RecvPower', 'InputPower'];
const TX_LEAVES = ['TXPower', 'TxPower', 'TransmitOpticalLevel', 'TxOpticalPower', 'TransmitPower', 'TxPwr', 'OutputPower'];
const TEMP_LEAVES = ['Temperature', 'TransceiverTemperature', 'OpticalTemperature', 'ModuleTemperature', 'Temp'];
const VOLT_LEAVES = ['SupplyVoltage', 'SupplyVottage', 'Voltage', 'Vcc'];
const BIAS_LEAVES = ['BiasCurrent', 'Bias', 'TxBias', 'LaserBias'];

function optical(p: Params): Pick<CpeSnapshot, 'rx' | 'tx' | 'temperature' | 'voltage' | 'biasCurrent'> & { rxPath?: string } {
  const byObj = new Map<string, string[]>();
  for (const k of Object.keys(p)) {
    const obj = k.slice(0, k.lastIndexOf('.'));
    if (!OPTICAL_OBJ_RE.test(obj)) continue;
    if (!byObj.has(obj)) byObj.set(obj, []);
    byObj.get(obj)!.push(k.slice(obj.length + 1));
  }
  /** Valor da folha, com ou sem prefixo de fabricante (X_TP_Temperature, X_HW_RxPower…). */
  const pathIn = (obj: string, leaves: string[]) => {
    const names = byObj.get(obj) || [];
    for (const l of leaves) {
      if (str(p[`${obj}.${l}`]) !== '') return `${obj}.${l}`;
      const vendor = names.find((n) => new RegExp(`^X_[A-Za-z0-9-]+_${l}$`, 'i').test(n) || n.toLowerCase() === l.toLowerCase());
      if (vendor && str(p[`${obj}.${vendor}`]) !== '') return `${obj}.${vendor}`;
    }
    return undefined;
  };
  const pickIn = (obj: string, leaves: string[]) => { const at = pathIn(obj, leaves); return at ? p[at] : undefined; };
  const objs = [...byObj.keys()].sort();
  for (const obj of objs) {
    const milli = obj.startsWith('Device.Optical.');
    const rx = toDbm(pickIn(obj, RX_LEAVES), milli);
    if (rx === undefined) continue;
    // Temperatura, tensão e corrente às vezes ficam num subobjeto vizinho (…Transceiver, …X_TP_…)
    const root = obj.split('.').slice(0, 4).join('.');
    const near = [obj, ...objs.filter((o) => o !== obj && o.startsWith(root))];
    // Primeiro valor que converte: alguns firmwares deixam o campo padrão em 0
    // (ex.: TP-Link TransmitOpticalLevel=0) e informam o real no objeto próprio.
    const pick = <T>(leaves: string[], conv: (raw: any, m: boolean) => T | undefined): T | undefined => {
      for (const o of near) {
        for (const l of leaves) {
          const v = conv(pickIn(o, [l]), o.startsWith('Device.Optical.') && !o.includes('.X_'));
          if (v !== undefined) return v;
        }
      }
      return undefined;
    };
    return {
      rx,
      rxPath: pathIn(obj, RX_LEAVES),
      tx: pick(TX_LEAVES, toDbm),
      temperature: pick(TEMP_LEAVES, toCelsius),
      voltage: pick(VOLT_LEAVES, toVolts),
      biasCurrent: pick(BIAS_LEAVES, toMilliAmps),
    };
  }
  return {};
}

/** Contador da WAN com maior volume entre os candidatos (o da internet). */
function bestCounter(p: Params, candidates: [RegExp, string, string][]): { in?: number; out?: number } {
  for (const [re, inLeaf, outLeaf] of candidates) {
    let best: { in?: number; out?: number } | null = null;
    for (const k of Object.keys(p)) {
      if (!k.endsWith(`.${inLeaf}`)) continue;
      const base = k.slice(0, -inLeaf.length - 1);
      if (!re.test(base)) continue;
      const i = num(p[k]);
      if (i === undefined || i <= 0) continue;
      if (!best || i > (best.in ?? 0)) best = { in: i, out: num(p[`${base}.${outLeaf}`]) };
    }
    if (best) return best;
  }
  return {};
}

function traffic(p: Params): { in?: number; out?: number } {
  return bestCounter(p, [
    [/^Device\.Optical\.Interface\.\d+\.Stats$/, 'BytesReceived', 'BytesSent'],
    [/^Device\.PPP\.Interface\.\d+\.Stats$/, 'BytesReceived', 'BytesSent'],
    [/^InternetGatewayDevice\.WANDevice\.\d+\.WANCommonInterfaceConfig$/, 'TotalBytesReceived', 'TotalBytesSent'],
    [/^InternetGatewayDevice\.WANDevice\.\d+\.WANConnectionDevice\.\d+\.WAN(PPP|IP)Connection\.\d+\.Stats$/, 'EthernetBytesReceived', 'EthernetBytesSent'],
  ]);
}

function sumMatching(p: Params, re: RegExp): number | undefined {
  let total: number | undefined;
  for (const [k, v] of Object.entries(p)) {
    if (!re.test(k)) continue;
    // Só rádios/SSIDs ligados
    const base = k.slice(0, k.lastIndexOf('.'));
    const en = str(p[`${base}.Enable`]).toLowerCase();
    if (en === 'false' || en === '0') continue;
    const n = num(v);
    if (n !== undefined) total = (total ?? 0) + n;
  }
  return total;
}

function channelOf(p: Params, ssidPath?: string): number | undefined {
  if (!ssidPath) return undefined;
  const base = ssidPath.replace(/\.SSID$/, '');
  let ch = num(p[`${base}.Channel`]);
  if (ch === undefined) {
    const radio = str(p[`${base}.LowerLayers`]).split(',')[0].trim().replace(/\.$/, '');
    if (radio) ch = num(p[`${radio}.Channel`]);
  }
  return ch && ch > 0 ? ch : undefined;
}

/** Clientes associados em cada banda: TotalAssociations (TR-098) ou AssociatedDeviceNumberOfEntries (TR-181). */
function wifiClientsByBand(p: Params, networks: ReturnType<typeof buildProfile>['wifi']): Record<string, number | undefined> {
  const out: Record<string, number | undefined> = {};
  for (const w of networks) {
    if (w.band === 'unknown') continue;
    const base = w.ssidPath.replace(/\.SSID$/, '');
    const ap = w.passwordPath?.match(/^(Device\.WiFi\.AccessPoint\.\d+)\./)?.[1];
    const n = num(p[`${base}.TotalAssociations`]) ?? (ap ? num(p[`${ap}.AssociatedDeviceNumberOfEntries`]) : undefined);
    if (n === undefined || n < 0) continue;
    out[w.band] = (out[w.band] ?? 0) + n;
  }
  return out;
}

function wanStatus(p: Params): string | undefined {
  const keys = Object.keys(p).filter((k) =>
    /^InternetGatewayDevice\.WANDevice\.\d+\.WANConnectionDevice\.\d+\.WANPPPConnection\.\d+\.ConnectionStatus$/.test(k)
    || /^Device\.PPP\.Interface\.\d+\.Status$/.test(k)).sort();
  const values = keys.map((k) => str(p[k])).filter(Boolean);
  return values.find((v) => /^(Connected|Up)$/i.test(v)) || values[0];
}

/**
 * @param timestamps instante de leitura de cada caminho (GenieACS _timestamp),
 *        usado para saber quão recente é a medida.
 */
export function buildSnapshot(params: Params, timestamps: Record<string, string | undefined> = {}): CpeSnapshot {
  const p = params || {};
  const profile = buildProfile(p);
  const t = traffic(p);
  const hostsRaw = profile.hostsCount ?? undefined;
  const hostsWifi = sumMatching(p, /^InternetGatewayDevice\.LANDevice\.\d+\.WLANConfiguration\.\d+\.TotalAssociations$/)
    ?? sumMatching(p, /^Device\.WiFi\.AccessPoint\.\d+\.AssociatedDeviceNumberOfEntries$/);

  let readAt: number | undefined;
  for (const [path, ts] of Object.entries(timestamps)) {
    if (!ts || !METRIC_PATH_RE.test(path)) continue;
    const ms = Date.parse(ts);
    if (Number.isFinite(ms) && (readAt === undefined || ms > readAt)) readAt = ms;
  }

  const perBand = wifiClientsByBand(p, profile.wifi);
  const w24 = profile.primaryWifi['2.4GHz'];
  const w5 = profile.primaryWifi['5GHz'];
  const { rxPath, ...opt } = optical(p);
  const rxStamp = rxPath ? Date.parse(timestamps[rxPath] || '') : NaN;
  const snap: CpeSnapshot = {
    ...opt,
    opticalAt: Number.isFinite(rxStamp) ? new Date(rxStamp).toISOString() : undefined,
    bytesIn: t.in,
    bytesOut: t.out,
    hosts: hostsRaw,
    hostsWifi,
    wifi24: perBand['2.4GHz'],
    wifi5: perBand['5GHz'],
    wifi6: perBand['6GHz'],
    ssid24: w24?.ssid || undefined,
    ssid5: w5?.ssid || undefined,
    channel24: channelOf(p, w24?.ssidPath),
    channel5: channelOf(p, w5?.ssidPath),
    pppoe: (profile.pppUsernamePath && str(p[profile.pppUsernamePath])) || undefined,
    wanStatus: wanStatus(p),
    readAt: readAt !== undefined ? new Date(readAt).toISOString() : undefined,
  };
  // Sem chaves undefined no JSON gravado
  return Object.fromEntries(Object.entries(snap).filter(([, v]) => v !== undefined)) as CpeSnapshot;
}

/** Faixas de sinal óptico (RX) usadas no painel, na lista e no detalhe. */
export const RX_LIMITS = { strong: -8, ideal: -25, bad: -27 } as const;
