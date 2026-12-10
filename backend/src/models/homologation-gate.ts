/**
 * Regra única de homologação: decide se um equipamento pode receber
 * alterações automáticas (provisionamento) a partir do status do modelo,
 * dos firmwares aprovados e da marcação de piloto.
 *
 * A aprovação vale para os firmwares validados no momento em que o modelo foi
 * aprovado. Se o equipamento aparecer com outro firmware (atualização do
 * fabricante, troca de lote), ele volta a exigir piloto.
 */

export const PILOT_TAG = 'homolog';

export type GateMode = 'approved' | 'pilot' | 'legacy' | 'blocked';

export interface GateDecision {
  allowed: boolean;
  mode: GateMode;
  reason: string;
  /** null quando o modelo não tem lista de firmwares (aprovação antiga). */
  firmwareApproved: boolean | null;
}

interface GateModel {
  name: string;
  homologationStatus: string;
  approvedFirmwares?: unknown;
}

interface GateDevice {
  tags?: string[] | null;
  firmwareVersion?: string | null;
}

export function normalizeFirmware(v: unknown): string {
  return String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Lista de firmwares aprovados guardada no modelo (JSON) → array limpo. */
export function firmwareList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of v) {
    const s = String(item ?? '').replace(/\s+/g, ' ').trim();
    if (s && !seen.has(normalizeFirmware(s))) {
      seen.add(normalizeFirmware(s));
      out.push(s);
    }
  }
  return out;
}

export function isFirmwareApproved(model: GateModel, firmwareVersion?: string | null): boolean | null {
  const list = firmwareList(model.approvedFirmwares);
  if (!list.length) return null;
  const fw = normalizeFirmware(firmwareVersion);
  return !!fw && list.some((v) => normalizeFirmware(v) === fw);
}

export function evaluateGate(model: GateModel | null | undefined, device: GateDevice): GateDecision {
  if (!model) return { allowed: true, mode: 'legacy', reason: 'equipamento sem modelo vinculado', firmwareApproved: null };

  const pilot = !!device.tags?.includes(PILOT_TAG);
  const fw = device.firmwareVersion || '(desconhecido)';

  switch (model.homologationStatus) {
    case 'REJECTED':
      return { allowed: false, mode: 'blocked', reason: `modelo "${model.name}" reprovado`, firmwareApproved: null };
    case 'PENDING_REVIEW':
    case 'IN_TESTING':
      return pilot
        ? { allowed: true, mode: 'pilot', reason: `piloto do modelo "${model.name}" em homologação`, firmwareApproved: null }
        : { allowed: false, mode: 'blocked', reason: `modelo "${model.name}" aguardando homologação`, firmwareApproved: null };
    case 'APPROVED': {
      const ok = isFirmwareApproved(model, device.firmwareVersion);
      if (ok === null) return { allowed: true, mode: 'legacy', reason: 'aprovado sem firmware registrado', firmwareApproved: null };
      if (ok) return { allowed: true, mode: 'approved', reason: `firmware ${fw} homologado`, firmwareApproved: true };
      return pilot
        ? { allowed: true, mode: 'pilot', reason: `piloto do firmware ${fw}`, firmwareApproved: false }
        : { allowed: false, mode: 'blocked', reason: `firmware ${fw} não homologado para "${model.name}"`, firmwareApproved: false };
    }
    default:
      return { allowed: false, mode: 'blocked', reason: `status desconhecido: ${model.homologationStatus}`, firmwareApproved: null };
  }
}
