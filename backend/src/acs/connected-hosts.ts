/**
 * Lista de aparelhos conectados ao CPE, a partir dos parâmetros já sincronizados:
 *  - tabela de hosts do roteador (TR-098 LANDevice.N.Hosts.Host / TR-181 Device.Hosts.Host):
 *    nome DHCP, IP, MAC, interface (cabo/Wi-Fi), ativo, Vendor Class ID;
 *  - clientes Wi-Fi associados (WLANConfiguration.N.AssociatedDevice / WiFi.AccessPoint.N.AssociatedDevice):
 *    sinal, taxas, banda.
 * As duas fontes são unidas pelo MAC e cada aparelho é identificado (host-identify).
 */
import { buildProfile } from '../models/model-profile';
import { HostIdentity, HostKind, identifyHost, normalizeMac } from './host-identify';

type Params = Record<string, any>;

export interface ConnectedHost {
  mac: string;
  ip: string;
  hostName: string;
  /** Mantido por compatibilidade com telas antigas: igual a `label`. */
  name: string;
  label: string;
  kind: HostKind;
  vendor: string | null;
  randomMac: boolean;
  idSource: HostIdentity['source'];
  connection: 'wifi' | 'cable' | 'unknown';
  isWireless: boolean;
  band: string | null;
  ssid: string | null;
  port: string | null;
  active: boolean;
  rssi: number | null;
  snr: number | null;
  txRate: number | null;
  rxRate: number | null;
  addressSource: string | null;
  leaseRemaining: number | null;
  vendorClass: string | null;
  routerHint: string | null;
  interface: string;
}

const str = (v: any): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return String(v.$ ?? v._value ?? v.value ?? '');
  return String(v).trim();
};
const int = (v: any): number | null => {
  const n = parseInt(str(v), 10);
  return Number.isFinite(n) ? n : null;
};
const truthy = (v: any) => /^(1|true|up|active)$/i.test(str(v));

/** Agrupa "prefixo.N.campo" → { N: { campo: valor } } para uma tabela. */
function rows(params: Params, tableRe: RegExp): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  for (const [k, v] of Object.entries(params)) {
    const m = k.match(tableRe);
    if (!m) continue;
    const id = m[1];
    if (!out.has(id)) out.set(id, {});
    out.get(id)![m[2]] = str(v);
  }
  return out;
}

/** Primeiro campo de fabricante (X_...) cujo nome indica tipo/marca/modelo/SO do aparelho. */
function vendorHint(row: Record<string, string>): string | null {
  const parts = Object.entries(row)
    .filter(([k, v]) => v && /^X_[^.]+$/.test(k) && /(DeviceType|DevType|HostType|TermType|Terminal|Brand|Vendor|Model|OSType|OsType|OSName|System)$/i.test(k))
    .map(([, v]) => v);
  return parts.length ? [...new Set(parts)].join(' ') : null;
}

function bandLabel(b: string | null | undefined): string | null {
  if (!b || b === 'unknown') return null;
  return b.replace('GHz', ' GHz');
}

function portLabel(layer2: string): string | null {
  const m = layer2.match(/(?:LANEthernetInterfaceConfig|Ethernet\.Interface|Ethernet\.Port)\.(\d+)/);
  return m ? `LAN ${m[1]}` : null;
}

export function buildConnectedHosts(params: Params, lookupOui: (mac: string) => string | null): ConnectedHost[] {
  const p = params || {};

  // Redes Wi-Fi conhecidas: caminho base da instância → banda/SSID
  const wifiByBase = new Map<string, { band: string | null; ssid: string }>();
  for (const w of buildProfile(p).wifi) {
    const info = { band: bandLabel(w.band), ssid: w.ssid };
    wifiByBase.set(w.ssidPath.replace(/\.SSID$/, ''), info);
    const ap = w.passwordPath?.match(/^(Device\.WiFi\.AccessPoint\.\d+)\./)?.[1];
    if (ap) wifiByBase.set(ap, info);
  }
  const wifiFor = (path: string) => {
    const base = path.replace(/\.$/, '').match(/^(.*?(?:WLANConfiguration|WiFi\.AccessPoint|WiFi\.SSID)\.\d+)/)?.[1];
    return base ? wifiByBase.get(base) || null : null;
  };

  const byMac = new Map<string, Partial<ConnectedHost> & { mac: string }>();
  const upsert = (mac: string, data: Partial<ConnectedHost>) => {
    const key = normalizeMac(mac);
    if (!key) return;
    const cur = byMac.get(key) || { mac: key };
    for (const [k, v] of Object.entries(data)) {
      if (v !== null && v !== undefined && v !== '' && ((cur as any)[k] === undefined || (cur as any)[k] === null || (cur as any)[k] === '')) {
        (cur as any)[k] = v;
      }
    }
    byMac.set(key, cur);
  };

  // 1) Tabela de hosts do roteador
  const hostTables = [
    rows(p, /^(InternetGatewayDevice\.LANDevice\.\d+\.Hosts\.Host\.\d+)\.([^.]+)$/),
    rows(p, /^(Device\.Hosts\.Host\.\d+)\.([^.]+)$/),
  ];
  const ipv4Of = rows(p, /^(Device\.Hosts\.Host\.\d+)\.IPv4Address\.\d+\.(IPAddress)$/);
  for (const table of hostTables) {
    for (const [base, r] of table) {
      const mac = r.MACAddress || r.PhysAddress;
      if (!mac) continue;
      const layer2 = r.Layer2Interface || r.Layer1Interface || r.AssociatedDevice || '';
      const ifType = r.InterfaceType || '';
      const wireless = /802\.11|wi-?fi|wlan/i.test(ifType) || /WLANConfiguration|WiFi\./.test(layer2);
      const cable = !wireless && (/ethernet/i.test(ifType) || /Ethernet/.test(layer2));
      const wifi = wireless ? wifiFor(layer2) : null;
      upsert(mac, {
        ip: r.IPAddress || ipv4Of.get(base)?.IPAddress || '',
        hostName: r.HostName || '',
        active: r.Active === undefined ? true : truthy(r.Active),
        connection: wireless ? 'wifi' : cable ? 'cable' : 'unknown',
        band: wifi?.band ?? null,
        ssid: wifi?.ssid || null,
        port: cable ? portLabel(layer2) : null,
        addressSource: r.AddressSource || null,
        leaseRemaining: int(r.LeaseTimeRemaining),
        vendorClass: r.VendorClassID || null,
        routerHint: vendorHint(r),
        interface: layer2 || ifType,
      });
    }
  }

  // 2) Clientes Wi-Fi associados (sinal, taxas)
  const assocTables = [
    rows(p, /^(InternetGatewayDevice\.LANDevice\.\d+\.WLANConfiguration\.\d+\.AssociatedDevice\.\d+)\.([^.]+)$/),
    rows(p, /^(Device\.WiFi\.AccessPoint\.\d+\.AssociatedDevice\.\d+)\.([^.]+)$/),
  ];
  for (const table of assocTables) {
    for (const [base, r] of table) {
      const mac = r.AssociatedDeviceMACAddress || r.MACAddress;
      if (!mac) continue;
      const wifi = wifiFor(base);
      const inst = base.match(/(?:WLANConfiguration|AccessPoint)\.(\d+)/)?.[1];
      upsert(mac, {
        ip: r.AssociatedDeviceIPAddress || r.IPAddress || '',
        hostName: r['X_ZTE-COM_AssociatedDeviceName'] || r.X_TP_HostName || r.X_HW_HostName || '',
        active: r.Active === undefined ? true : truthy(r.Active),
        connection: 'wifi',
        band: wifi?.band ?? (r.AssociatedDeviceOperatingFrequencyBand ? bandLabel(r.AssociatedDeviceOperatingFrequencyBand.replace(/\s/g, '')) : null),
        ssid: wifi?.ssid || null,
        rssi: int(r.AssociatedDeviceRssi ?? r.AssociatedDeviceRSSI ?? r.SignalStrength ?? r['X_ZTE-COM_SignalStrength']),
        snr: int(r['X_ZTE-COM_WLAN_SNR']),
        txRate: int(r.LastDataDownlinkRate ?? r['X_ZTE-COM_TXRate'] ?? r.X_TP_TxRate ?? r.X_TP_TXRate),
        rxRate: int(r.LastDataUplinkRate ?? r['X_ZTE-COM_RXRate'] ?? r.X_TP_RxRate ?? r.X_TP_RXRate),
        routerHint: vendorHint(r),
        interface: inst ? `WLAN.${inst}` : base,
      });
    }
  }

  const hosts: ConnectedHost[] = [];
  for (const h of byMac.values()) {
    const id = identifyHost({
      mac: h.mac,
      hostName: h.hostName,
      vendorClass: h.vendorClass,
      routerHint: h.routerHint,
      ouiVendor: lookupOui(h.mac),
    });
    const connection = h.connection || 'unknown';
    hosts.push({
      mac: h.mac,
      ip: h.ip || '',
      hostName: h.hostName || '',
      name: id.label,
      label: id.label,
      kind: id.kind,
      vendor: id.vendor,
      randomMac: id.randomMac,
      idSource: id.source,
      connection,
      isWireless: connection === 'wifi',
      band: h.band ?? null,
      ssid: h.ssid ?? null,
      port: h.port ?? null,
      active: h.active ?? true,
      rssi: h.rssi ?? null,
      snr: h.snr ?? null,
      txRate: h.txRate ?? null,
      rxRate: h.rxRate ?? null,
      addressSource: h.addressSource ?? null,
      leaseRemaining: h.leaseRemaining ?? null,
      vendorClass: h.vendorClass ?? null,
      routerHint: h.routerHint ?? null,
      interface: h.interface || '',
    });
  }

  // Ativos primeiro; dentro deles, Wi-Fi e cabo por nome
  return hosts.sort((a, b) => Number(b.active) - Number(a.active) || a.label.localeCompare(b.label, 'pt-BR'));
}

/** Objetos que o roteador precisa reler para atualizar a lista (tabela de hosts e associados Wi-Fi). */
export function hostRefreshObjects(params: Params): string[] {
  const keys = Object.keys(params || {});
  if (!keys.some((k) => k.startsWith('InternetGatewayDevice.')) && keys.some((k) => k.startsWith('Device.'))) {
    return ['Device.Hosts.Host.', 'Device.WiFi.AccessPoint.'];
  }
  const lans = new Set<string>();
  for (const k of keys) {
    const m = k.match(/^(InternetGatewayDevice\.LANDevice\.\d+)\./);
    if (m) lans.add(m[1]);
  }
  if (lans.size === 0) lans.add('InternetGatewayDevice.LANDevice.1');
  const out: string[] = [];
  for (const lan of lans) {
    out.push(`${lan}.Hosts.`);
    const wlans = new Set(keys.map((k) => k.match(new RegExp(`^(${lan.replace(/\./g, '\\.')}\\.WLANConfiguration\\.\\d+)\\.`))?.[1]).filter(Boolean) as string[]);
    for (const w of wlans) out.push(`${w}.AssociatedDevice.`);
  }
  return out;
}
