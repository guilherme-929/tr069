/**
 * Validação antes de gravar (SetParameterValues).
 *
 * O equipamento informa, na descoberta, quais parâmetros existem e quais são
 * graváveis (`__discovered__._writable`). Mandar um caminho inexistente ou
 * somente leitura faz o CPE recusar o lote inteiro (Fault 9005/9008), então
 * conferimos tudo aqui antes de enfileirar.
 */
import { buildProfile, WifiNetwork } from '../models/model-profile';

export interface ParamWrite {
  name: string;
  value: string;
}

export interface GuardResult {
  writes: ParamWrite[];
  /** Caminhos opcionais removidos por não existirem/não serem graváveis. */
  dropped: string[];
  errors: string[];
  /** false quando o equipamento ainda não informou quais caminhos são graváveis. */
  verified: boolean;
}

type Params = Record<string, any>;

function discoveredSets(params: Params) {
  const d = params?.__discovered__ || {};
  const writable = new Set<string>(Object.entries(d._writable || {}).filter(([, v]) => v === true).map(([k]) => k));
  const leaves: string[] = Array.isArray(d._leaves) && d._leaves.length ? d._leaves : Object.keys(params || {}).filter((k) => !k.startsWith('_'));
  return { writable: writable.size ? writable : null, known: new Set<string>(leaves) };
}

/**
 * strict  → caminho obrigatório inexistente ou somente leitura vira erro.
 * lenient → só descarta o que sabemos ser somente leitura; caminhos ainda não
 *           descobertos seguem (usado no provisionamento, onde a árvore pode
 *           estar incompleta e o Fault 9005 já é tratado).
 */
export function guardWrites(
  params: Params,
  writes: ParamWrite[],
  opts: { optional?: (name: string) => boolean; mode?: 'strict' | 'lenient' } = {},
): GuardResult {
  const { writable, known } = discoveredSets(params);
  const mode = opts.mode || 'strict';
  const optional = opts.optional || (() => false);
  const result: GuardResult = { writes: [], dropped: [], errors: [], verified: !!writable };

  for (const w of writes) {
    if (!writable || writable.has(w.name)) {
      result.writes.push(w);
      continue;
    }
    const exists = known.has(w.name);
    if (mode === 'lenient' && !exists) {
      result.writes.push(w);
    } else if (optional(w.name) || mode === 'lenient') {
      result.dropped.push(w.name);
    } else {
      result.errors.push(exists ? `${w.name} é somente leitura neste equipamento` : `${w.name} não existe neste equipamento`);
    }
  }
  return result;
}

export function validateSsid(ssid: unknown): string | null {
  const s = String(ssid ?? '');
  if (!s.trim()) return 'Informe o nome da rede';
  if (Buffer.byteLength(s, 'utf8') > 32) return 'O nome da rede pode ter no máximo 32 bytes';
  return null;
}

export function validateWifiPassword(pw: unknown): string | null {
  const s = String(pw ?? '');
  if (/^[0-9a-fA-F]{64}$/.test(s)) return null;
  if (s.length < 8 || s.length > 63) return 'A senha deve ter de 8 a 63 caracteres';
  if (!/^[\x20-\x7e]+$/.test(s)) return 'A senha só pode ter letras, números e símbolos comuns (sem acentos)';
  return null;
}

/** Rede Wi-Fi do perfil que corresponde à instância pedida (SSID.{i} / WLANConfiguration.{i}). */
export function wifiNetworkForInstance(params: Params, instance: number): WifiNetwork | null {
  const profile = buildProfile(params);
  const re = new RegExp(`(?:^Device\\.WiFi\\.SSID|\\.WLANConfiguration)\\.${instance}\\.SSID$`);
  return profile.wifi.find((w) => re.test(w.ssidPath)) || null;
}

/**
 * Em TR-181 o AccessPoint (senha) nem sempre tem o mesmo índice do SSID.
 * Usa o SSIDReference informado pelo equipamento para corrigir o caminho.
 */
export function remapAccessPoint(writes: ParamWrite[], instance: number, network: WifiNetwork | null): ParamWrite[] {
  const m = network?.passwordPath?.match(/^(Device\.WiFi\.AccessPoint\.\d+)\./);
  if (!m) return writes;
  const from = `Device.WiFi.AccessPoint.${instance}.`;
  const to = `${m[1]}.`;
  if (from === to) return writes;
  return writes.map((w) => (w.name.startsWith(from) ? { ...w, name: to + w.name.slice(from.length) } : w));
}
