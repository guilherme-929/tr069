/**
 * Perfil de capacidades de um modelo de CPE, detectado a partir da árvore de
 * parâmetros que o próprio equipamento reportou.
 *
 * Índices de SSID/rádio/WAN variam entre fabricantes e até entre firmwares do
 * mesmo modelo, então o perfil guarda os caminhos explicitamente em vez de
 * supor que "SSID.1 é 2.4 GHz" ou "WLANConfiguration.5 é 5 GHz".
 */

export type DataModel = 'TR-181' | 'TR-098' | 'unknown';

export interface WifiNetwork {
  band: '2.4GHz' | '5GHz' | '6GHz' | 'unknown';
  ssidPath: string;
  ssid: string;
  enabled: boolean | null;
  passwordPath: string | null;
}

export interface ModelProfile {
  dataModel: DataModel;
  root: 'Device' | 'InternetGatewayDevice' | null;
  totalParameters: number;
  softwareVersion: string | null;
  hardwareVersion: string | null;
  hardwareModelName: string | null;
  oui: string | null;
  productClass: string | null;
  wifi: WifiNetwork[];
  /** Rede principal (primeira habilitada) de cada banda */
  primaryWifi: { '2.4GHz'?: WifiNetwork; '5GHz'?: WifiNetwork };
  pppUsernamePath: string | null;
  wanIpPath: string | null;
  hostsCountPath: string | null;
  hostsCount: number | null;
  managementUrl: string | null;
  vendorExtensions: string[];
  detectedAt: string;
}

type Params = Record<string, any>;

function str(v: any): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return '';
  return String(v);
}

function bool(v: any): boolean | null {
  const s = str(v).toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return null;
}

/** Só as folhas reais (ignora chaves internas como __discovered__). */
export function leafEntries(params: Params): [string, string][] {
  return Object.entries(params || {})
    .filter(([k, v]) => !k.startsWith('_') && (k.startsWith('Device.') || k.startsWith('InternetGatewayDevice.')) && typeof v !== 'object')
    .map(([k, v]) => [k, str(v)]);
}

export function detectDataModel(params: Params): DataModel {
  let tr181 = 0;
  let tr098 = 0;
  for (const [k] of leafEntries(params)) {
    if (k.startsWith('Device.')) tr181++;
    else tr098++;
  }
  if (!tr181 && !tr098) return 'unknown';
  return tr181 >= tr098 ? 'TR-181' : 'TR-098';
}

function normalizeBand(raw: string, standard = ''): WifiNetwork['band'] {
  const band = raw.toLowerCase().replace(/\s/g, '');
  if (band.startsWith('6')) return '6GHz';
  if (band.startsWith('5')) return '5GHz';
  if (band.startsWith('2.4') || band.startsWith('2,4')) return '2.4GHz';
  // Sem OperatingFrequencyBand: deduz pelo padrão 802.11 ("b,g,n" → 2.4; "a,n,ac" → 5)
  const std = standard.toLowerCase().split(/[,/\s]+/).filter(Boolean);
  if (std.includes('b') || std.includes('g')) return '2.4GHz';
  if (std.includes('a') || std.includes('ac')) return '5GHz';
  return 'unknown';
}

function firstMatch(params: Params, re: RegExp, nonEmpty = true): string | null {
  const hits = leafEntries(params)
    .filter(([k, v]) => re.test(k) && (!nonEmpty || v !== ''))
    .map(([k]) => k)
    .sort(byIndexPath);
  return hits[0] || null;
}

/** Ordena caminhos numericamente pelos índices (SSID.2 antes de SSID.10). */
function byIndexPath(a: string, b: string): number {
  const pa = a.split('.');
  const pb = b.split('.');
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    if (pa[i] === pb[i]) continue;
    const na = Number(pa[i]);
    const nb = Number(pb[i]);
    if (Number.isInteger(na) && Number.isInteger(nb)) return na - nb;
    return pa[i] < pb[i] ? -1 : 1;
  }
  return pa.length - pb.length;
}

function wifiTr181(p: Params): WifiNetwork[] {
  const out: WifiNetwork[] = [];
  const ssidKeys = Object.keys(p).filter((k) => /^Device\.WiFi\.SSID\.\d+\.SSID$/.test(k)).sort(byIndexPath);

  // AccessPoint → SSID (para achar o caminho da senha)
  const apBySsid = new Map<string, string>();
  for (const k of Object.keys(p)) {
    const m = k.match(/^(Device\.WiFi\.AccessPoint\.\d+)\.SSIDReference$/);
    if (m) apBySsid.set(str(p[k]).replace(/\.$/, ''), m[1]);
  }

  for (const key of ssidKeys) {
    const base = key.replace(/\.SSID$/, '');
    const lower = str(p[`${base}.LowerLayers`]).split(',')[0].trim().replace(/\.$/, '');
    const band = lower ? normalizeBand(str(p[`${lower}.OperatingFrequencyBand`]), str(p[`${lower}.OperatingStandards`])) : 'unknown';
    const ap = apBySsid.get(base);
    const passwordPath = ap
      ? [`${ap}.Security.KeyPassphrase`, `${ap}.Security.PreSharedKey`].find((x) => x in p) || `${ap}.Security.KeyPassphrase`
      : null;
    out.push({ band, ssidPath: key, ssid: str(p[key]), enabled: bool(p[`${base}.Enable`]), passwordPath });
  }
  return out;
}

function wifiTr098(p: Params): WifiNetwork[] {
  const out: WifiNetwork[] = [];
  const ssidKeys = Object.keys(p)
    .filter((k) => /^InternetGatewayDevice\.LANDevice\.\d+\.WLANConfiguration\.\d+\.SSID$/.test(k))
    .sort(byIndexPath);
  for (const key of ssidKeys) {
    const base = key.replace(/\.SSID$/, '');
    const band = normalizeBand(str(p[`${base}.OperatingFrequencyBand`]), str(p[`${base}.Standard`]));
    const passwordPath = [`${base}.KeyPassphrase`, `${base}.PreSharedKey.1.KeyPassphrase`, `${base}.PreSharedKey.1.PreSharedKey`]
      .find((x) => x in p) || null;
    out.push({ band, ssidPath: key, ssid: str(p[key]), enabled: bool(p[`${base}.Enable`]), passwordPath });
  }
  return out;
}

export function buildProfile(params: Params): ModelProfile {
  const p = params || {};
  const dataModel = detectDataModel(p);
  const root = dataModel === 'TR-181' ? 'Device' : dataModel === 'TR-098' ? 'InternetGatewayDevice' : null;
  const info = (leaf: string) => (root ? str(p[`${root}.DeviceInfo.${leaf}`]) || null : null);

  const wifi = dataModel === 'TR-181' ? wifiTr181(p) : dataModel === 'TR-098' ? wifiTr098(p) : [];
  const primaryWifi: ModelProfile['primaryWifi'] = {};
  for (const band of ['2.4GHz', '5GHz'] as const) {
    const ofBand = wifi.filter((w) => w.band === band);
    primaryWifi[band] = ofBand.find((w) => w.enabled !== false) || ofBand[0];
  }

  let pppUsernamePath: string | null;
  let wanIpPath: string | null;
  let hostsCountPath: string | null;
  if (dataModel === 'TR-181') {
    pppUsernamePath = firstMatch(p, /^Device\.PPP\.Interface\.\d+\.Username$/);
    wanIpPath = firstMatch(p, /^Device\.PPP\.Interface\.\d+\.IPCP\.LocalIPAddress$/)
      || firstMatch(p, /^Device\.IP\.Interface\.\d+\.IPv4Address\.\d+\.IPAddress$/);
    hostsCountPath = 'Device.Hosts.HostNumberOfEntries' in p ? 'Device.Hosts.HostNumberOfEntries' : null;
  } else {
    pppUsernamePath = firstMatch(p, /^InternetGatewayDevice\.WANDevice\.\d+\.WANConnectionDevice\.\d+\.WANPPPConnection\.\d+\.Username$/);
    wanIpPath = firstMatch(p, /^InternetGatewayDevice\.WANDevice\.\d+\.WANConnectionDevice\.\d+\.WANPPPConnection\.\d+\.ExternalIPAddress$/)
      || firstMatch(p, /^InternetGatewayDevice\.WANDevice\.\d+\.WANConnectionDevice\.\d+\.WANIPConnection\.\d+\.ExternalIPAddress$/);
    hostsCountPath = firstMatch(p, /^InternetGatewayDevice\.LANDevice\.\d+\.Hosts\.HostNumberOfEntries$/, false);
  }
  const hostsRaw = hostsCountPath ? str(p[hostsCountPath]) : '';

  const vendor = new Set<string>();
  for (const [k] of leafEntries(p)) {
    const m = k.match(/\.(X_[A-Za-z0-9]+?)_/);
    if (m) vendor.add(m[1]);
  }

  return {
    dataModel,
    root,
    totalParameters: leafEntries(p).length,
    softwareVersion: info('SoftwareVersion'),
    hardwareVersion: info('HardwareVersion'),
    hardwareModelName: info('ModelName'),
    oui: info('ManufacturerOUI'),
    productClass: info('ProductClass'),
    wifi,
    primaryWifi,
    pppUsernamePath,
    wanIpPath,
    hostsCountPath,
    hostsCount: hostsRaw !== '' && !isNaN(Number(hostsRaw)) ? Number(hostsRaw) : null,
    managementUrl: root ? str(p[`${root}.ManagementServer.URL`]) || null : null,
    vendorExtensions: [...vendor].sort(),
    detectedAt: new Date().toISOString(),
  };
}

/**
 * Fontes automáticas para parâmetros virtuais ("auto:<nome>" na lista de
 * caminhos). O valor vem do perfil detectado no próprio equipamento, então
 * funciona em TR-098 e TR-181 sem depender de índices fixos.
 */
export const AUTO_SOURCES: Record<string, string> = {
  loginPPPoE: 'Login PPPoE',
  wanIp: 'IP da WAN',
  wifi24Ssid: 'Nome do Wi-Fi 2.4 GHz',
  wifi5Ssid: 'Nome do Wi-Fi 5 GHz',
  clientes: 'Clientes conectados',
  firmware: 'Versão de firmware',
  urlAcs: 'URL do ACS no equipamento',
};

export function autoValue(profile: ModelProfile, params: Params, key: string): string | undefined {
  const at = (path: string | null) => (path ? str(params[path]) || undefined : undefined);
  switch (key) {
    case 'loginPPPoE': return at(profile.pppUsernamePath);
    case 'wanIp': return at(profile.wanIpPath);
    case 'wifi24Ssid': return profile.primaryWifi['2.4GHz']?.ssid || undefined;
    case 'wifi5Ssid': return profile.primaryWifi['5GHz']?.ssid || undefined;
    case 'clientes': return profile.hostsCount === null ? undefined : String(profile.hostsCount);
    case 'firmware': return profile.softwareVersion || undefined;
    case 'urlAcs': return profile.managementUrl || undefined;
    default: return undefined;
  }
}
