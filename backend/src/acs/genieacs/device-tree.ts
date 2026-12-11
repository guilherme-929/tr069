/**
 * Conversão do documento de device do GenieACS (árvore com _value/_type/
 * _writable/_timestamp em cada nó) para o formato plano usado pelo sistema.
 */

export interface FlatLeaf {
  value: string;
  type?: string;
  writable: boolean;
  timestamp?: string;
}

export interface FlatTree {
  leaves: Record<string, FlatLeaf>;
  /** Caminhos de objetos, terminados em "." (ex.: "Device.WiFi.SSID.1."). */
  objects: string[];
}

const ROOTS = ['Device', 'InternetGatewayDevice'] as const;

function toStr(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return String(v);
}

export function flattenDevice(doc: any): FlatTree {
  const leaves: Record<string, FlatLeaf> = {};
  const objects: string[] = [];

  const walk = (node: any, path: string) => {
    if (!node || typeof node !== 'object') return;
    if ('_value' in node) {
      leaves[path] = {
        value: toStr(node._value),
        type: typeof node._type === 'string' ? node._type : undefined,
        writable: node._writable === true,
        timestamp: node._timestamp ? toStr(node._timestamp) : undefined,
      };
      return;
    }
    if (node._object === true || path.split('.').length === 1) objects.push(path + '.');
    for (const [key, child] of Object.entries(node)) {
      if (key.startsWith('_')) continue;
      walk(child, `${path}.${key}`);
    }
  };

  for (const root of ROOTS) {
    if (doc?.[root]) walk(doc[root], root);
  }
  // VirtualParameters do GenieACS (se o cliente vier a usá-los)
  if (doc?.VirtualParameters) walk(doc.VirtualParameters, 'VirtualParameters');

  return { leaves, objects };
}

/** Momento mais recente em que o equipamento informou parâmetros de Inform nesta raiz. */
function informStamp(root: any): number {
  let best = 0;
  for (const node of [root?.DeviceInfo?.SoftwareVersion, root?.DeviceInfo?.HardwareVersion,
    root?.ManagementServer?.ConnectionRequestURL, root?.ManagementServer?.ParameterKey]) {
    const t = node?._timestamp ? Date.parse(node._timestamp) : NaN;
    if (Number.isFinite(t) && t > best) best = t;
  }
  return best;
}

/**
 * Raiz do modelo de dados do device: "Device" (TR-181) ou "InternetGatewayDevice" (TR-098).
 *
 * Alguns equipamentos (ex.: TP-Link XX535) respondem nas duas raízes, e o
 * GenieACS pode guardar pedaços das duas. A raiz verdadeira é a que o
 * equipamento usa no Inform: os parâmetros de Inform dela são renovados a cada
 * contato, então têm o timestamp mais recente.
 */
export function detectRoot(doc: any): 'Device' | 'InternetGatewayDevice' | null {
  const igd = doc?.InternetGatewayDevice;
  const dev = doc?.Device;
  if (igd && dev) {
    const ti = informStamp(igd);
    const td = informStamp(dev);
    if (ti !== td) return ti > td ? 'InternetGatewayDevice' : 'Device';
    if (igd.DeviceInfo && !dev.DeviceInfo) return 'InternetGatewayDevice';
    if (dev.DeviceInfo && !igd.DeviceInfo) return 'Device';
  }
  if (igd) return 'InternetGatewayDevice';
  if (dev) return 'Device';
  return null;
}

/**
 * Parâmetros "de Inform" (pequenos) usados para registrar sessão/evento sem
 * gravar a árvore inteira em cada linha de Session/Event.
 */
const INFORM_PATTERNS = [
  /^(Device|InternetGatewayDevice)\.DeviceInfo\.(Manufacturer|ManufacturerOUI|ModelName|ProductClass|SerialNumber|HardwareVersion|SoftwareVersion|UpTime|ProvisioningCode|SpecVersion)$/,
  /^(Device|InternetGatewayDevice)\.ManagementServer\.(URL|ConnectionRequestURL|ParameterKey|PeriodicInformInterval|PeriodicInformEnable|UDPConnectionRequestAddress)$/,
  /^InternetGatewayDevice\.WANDevice\.\d+\.WANConnectionDevice\.\d+\.WAN(PPP|IP)Connection\.\d+\.(ExternalIPAddress|Username|ConnectionStatus)$/,
  /^Device\.IP\.Interface\.\d+\.IPv4Address\.\d+\.IPAddress$/,
  /^Device\.PPP\.Interface\.\d+\.(Username|Status|IPCP\.LocalIPAddress)$/,
  /^Device\.IP\.Interface\.\d+\.(Status|LowerLayers)$/,
];

export function informSubset(leaves: Record<string, FlatLeaf>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, leaf] of Object.entries(leaves)) {
    if (INFORM_PATTERNS.some((re) => re.test(path))) out[path] = leaf.value;
  }
  return out;
}

/** Converte um valor textual para o tipo XSD que o equipamento espera. */
export function coerceValue(value: unknown, type?: string): string | number | boolean {
  const s = toStr(value);
  switch (type) {
    case 'xsd:boolean':
      return ['1', 'true', 'on', 'yes', 'enable', 'enabled'].includes(s.trim().toLowerCase());
    case 'xsd:int':
    case 'xsd:unsignedInt':
    case 'xsd:long':
    case 'xsd:unsignedLong': {
      const n = Number(s);
      return Number.isFinite(n) ? Math.trunc(n) : s;
    }
    default:
      return s;
  }
}
