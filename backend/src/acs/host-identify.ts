/**
 * Identificação de aparelhos conectados ao CPE.
 *
 * Junta três pistas, da mais forte para a mais fraca:
 *  1. o nome que o aparelho anunciou no DHCP (HostName: "Galaxy-S23", "DESKTOP-4F2K");
 *  2. o Vendor Class ID do DHCP, opção 60 ("android-dhcp-13", "MSFT 5.0");
 *  3. o fabricante do MAC (OUI na base do IEEE).
 * MAC "localmente administrado" (bit 0x02 do 1º octeto) é endereço privado/aleatório
 * de iOS, Android e Windows: não tem fabricante.
 */

export type HostKind =
  | 'phone' | 'tablet' | 'computer' | 'tv' | 'console' | 'printer' | 'camera' | 'iot' | 'network' | 'unknown';

export interface HostIdentity {
  kind: HostKind;
  /** Nome para exibir: o hostname quando útil, senão "Celular Samsung", "Aparelho Apple"... */
  label: string;
  /** Fabricante pelo MAC (já resumido), null se aleatório ou desconhecido. */
  vendor: string | null;
  randomMac: boolean;
  /** De onde veio a classificação, para mostrar ao técnico. */
  source: 'hostname' | 'dhcp' | 'router' | 'mac' | 'none';
}

export const KIND_LABEL: Record<HostKind, string> = {
  phone: 'Celular',
  tablet: 'Tablet',
  computer: 'Computador',
  tv: 'TV / streaming',
  console: 'Videogame',
  printer: 'Impressora',
  camera: 'Câmera',
  iot: 'Casa inteligente',
  network: 'Roteador / repetidor',
  unknown: 'Aparelho',
};

/** Regras por nome (hostname / dica do roteador). A ordem importa: a primeira que casar vence. */
const NAME_RULES: [HostKind, RegExp][] = [
  ['console', /playstation|\bps[345]\b|xbox|nintendo|\bswitch\b|steam.?deck/],
  ['printer', /printer|impressora|epson|brother|canon|laserjet|deskjet|officejet|\bhp[-_ ]?[0-9a-f]{6}\b|^npi[0-9a-f]{6}/],
  ['camera', /\bcam\b|camera|c[aâ]mera|\bipc\b|\bdvr\b|\bnvr\b|hikvision|dahua|imou|ezviz|yi-?home|tapo[-_ ]?c\d/],
  ['tv', /smart.?tv|\btv\b|[-_ ]tv$|^tv[-_ ]|android.?tv|google.?tv|apple.?tv|roku|chromecast|fire.?stick|fire.?tv|^aft[a-z]{1,4}$|bravia|webos|tizen|mi.?box|tv.?box|^lgwebostv|^\[tv\]/],
  ['tablet', /ipad|tablet|galaxy.?tab|^sm-[tx]\d|lenovo.?tab|\btab[-_ ]?[a-z]?\d/],
  ['phone', /iphone|android|galaxy|^sm-[agmnsfe]\d|redmi|\bpoco\b|xiaomi|\bmi[-_ ]?\d|motorola|\bmoto[-_ ]?[a-z0-9]|oneplus|\boppo\b|\bvivo\b|realme|huawei|honor|nokia|celular|phone|^lm-[a-z]\d|asus_[a-z0-9]+$|infinix|tecno|zenfone/],
  ['computer', /^desktop-|^laptop-|notebook|^pc[-_]|macbook|imac|mac-?mini|mac-?pro|windows|^win-|ubuntu|debian|fedora|linux|thinkpad|ideapad|inspiron|latitude|vostro|aspire|vivobook|zenbook|pavilion|elitebook|probook|positivo|vaio|chromebook/],
  ['iot', /^esp[-_]|espressif|tuya|shelly|sonoff|tasmota|\becho\b|alexa|google.?home|\bnest\b|smart.?plug|tomada|l[aâ]mpada|\blamp\b|\bbulb\b|\bwiz[-_]|ewelink|yeelight|broadlink|smartlife|smart.?life|wled|tapo[-_ ]?[pl]\d|kasa/],
  ['network', /tp-?link|mercusys|\bdeco\b|repetidor|extender|repeater|\bmesh\b|router|roteador|ubiquiti|unifi|mikrotik|twibi|archer|access.?point|\bap[-_]\d/],
];

/** Vendor Class ID (DHCP opção 60). */
const DHCP_RULES: [HostKind, RegExp][] = [
  ['phone', /^android-dhcp/],
  ['computer', /^msft|dhcpcd.*(linux|freebsd)|^darwin/],
  ['iot', /^udhcp|esp-?idf|lwip/],
];

/** Fabricante do MAC → tipo provável (pista fraca, usada só sem nome/DHCP). */
const VENDOR_RULES: [HostKind, RegExp][] = [
  ['console', /sony interactive|nintendo/],
  ['printer', /seiko epson|brother industries|canon inc/],
  ['camera', /hikvision|dahua|zhejiang uniview|ezviz/],
  ['tv', /roku|tcl|hisense|vizio|lg electronics|skyworth|amlogic/],
  ['phone', /xiaomi|motorola mobility|oppo|vivo mobile|realme|huawei device|hmd global|oneplus|transsion|samsung electronics/],
  ['computer', /intel corporate|liteon|azurewave|hon hai|dell|lenovo|asustek|micro-star|giga-byte|hewlett packard|acer/],
  ['iot', /espressif|tuya|shelly|itead|signify|broadlink|beken|wiz connected|amazon technologies|google|nest labs|realtek semiconductor/],
  ['network', /tp-link|mercusys|ubiquiti|mikrotik|intelbras|zte|tenda|d-link|cisco|aruba/],
];

export function normalizeMac(raw: string): string {
  const hex = String(raw || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
  if (hex.length !== 12) return String(raw || '').trim().toUpperCase();
  return hex.match(/.{2}/g)!.join(':');
}

/** Endereço privado/aleatório: bit "localmente administrado" ligado (x2, x6, xA, xE). */
export function isRandomMac(mac: string): boolean {
  const first = parseInt(normalizeMac(mac).slice(0, 2), 16);
  return Number.isFinite(first) && (first & 0x02) === 0x02;
}

/** "SAMSUNG ELECTRONICS CO.,LTD" → "Samsung"; "Apple, Inc." → "Apple". */
export function shortVendor(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let v = raw
    .replace(/[,.]?\s*(co\.?,?\s*ltd\.?|inc\.?|corp\.?|corporation|limited|ltd\.?|llc|gmbh|s\.?a\.?|ag|b\.?v\.?|pte|plc)\b\.?/gi, '')
    .replace(/\b(technologies|technology|electronics|electronic|communications?|telecommunications?|mobile|mobility|device|international|industries|industrial|systems|semiconductor|networks?|digital|shenzhen|guangdong|zhejiang|beijing|hangzhou)\b/gi, '')
    .replace(/[(),]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!v) v = raw.trim();
  v = v.split(' ').slice(0, 2).join(' ');
  // Nomes todos em maiúsculas viram "Título" (SAMSUNG → Samsung), siglas curtas ficam (HP, LG, ZTE)
  return v.replace(/\b([A-Z])([A-Z0-9-]{3,})\b/g, (_, a: string, b: string) => a + b.toLowerCase());
}

/** Hostname que não diz nada (vazio, "*", o próprio MAC/IP, "unknown"). */
function meaningfulName(name: string, mac: string): boolean {
  const n = name.trim();
  if (!n || n === '*' || /^(unknown|localhost|null|none|-+)$/i.test(n)) return false;
  const hex = n.replace(/[^0-9a-f]/gi, '');
  if (hex.length >= 12 && mac.replace(/[^0-9A-F]/gi, '').toUpperCase().includes(hex.slice(-12).toUpperCase())) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(n)) return false;
  return true;
}

function match(rules: [HostKind, RegExp][], text: string): HostKind | null {
  if (!text) return null;
  for (const [kind, re] of rules) if (re.test(text)) return kind;
  return null;
}

export function identifyHost(input: {
  mac: string;
  hostName?: string | null;
  vendorClass?: string | null;
  /** Tipo/marca que o próprio roteador informa (extensões X_ do fabricante). */
  routerHint?: string | null;
  /** Fabricante bruto pelo OUI (ex.: retorno do OuiService). */
  ouiVendor?: string | null;
}): HostIdentity {
  const mac = normalizeMac(input.mac);
  const randomMac = isRandomMac(mac);
  const vendor = randomMac ? null : shortVendor(input.ouiVendor);
  const host = String(input.hostName || '').trim();
  const named = meaningfulName(host, mac);
  const hostLc = named ? host.toLowerCase() : '';
  const hintLc = String(input.routerHint || '').toLowerCase();
  const dhcpLc = String(input.vendorClass || '').toLowerCase();
  const vendorLc = randomMac ? '' : String(input.ouiVendor || '').toLowerCase();

  let kind: HostKind = 'unknown';
  let source: HostIdentity['source'] = 'none';
  const tryRule = (k: HostKind | null, s: HostIdentity['source']) => {
    if (kind === 'unknown' && k) { kind = k; source = s; }
  };
  tryRule(match(NAME_RULES, hintLc), 'router');
  tryRule(match(NAME_RULES, hostLc), 'hostname');
  tryRule(match(DHCP_RULES, dhcpLc), 'dhcp');
  // Apple: o nome costuma dizer (iPhone/iPad/MacBook); sem nome, fica "Aparelho Apple"
  if (!/^apple/.test(vendorLc)) tryRule(match(VENDOR_RULES, vendorLc), 'mac');
  if (kind === 'unknown' && vendor) source = 'mac';

  let label: string;
  if (named) label = host;
  else if (kind !== 'unknown') label = vendor ? `${KIND_LABEL[kind]} ${vendor}` : KIND_LABEL[kind];
  else if (vendor) label = `Aparelho ${vendor}`;
  else if (randomMac) label = 'Aparelho com MAC privado';
  else label = 'Aparelho desconhecido';

  return { kind, label, vendor, randomMac, source };
}
