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

/** Raiz do modelo de dados do device: "Device" (TR-181) ou "InternetGatewayDevice" (TR-098). */
export function detectRoot(doc: any): 'Device' | 'InternetGatewayDevice' | null {
  // A raiz verdadeira é a que tem DeviceInfo; um nó vazio da outra raiz pode
  // existir no GenieACS por leituras antigas que pediram as duas.
  if (doc?.InternetGatewayDevice?.DeviceInfo) return 'InternetGatewayDevice';
  if (doc?.Device?.DeviceInfo) return 'Device';
  if (doc?.InternetGatewayDevice) return 'InternetGatewayDevice';
  if (doc?.Device) return 'Device';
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
  /^Device\.PPP\.Interface\.\d+\.(Username|Status)$/,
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
