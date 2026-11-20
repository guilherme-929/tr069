import type { Tone } from './format';

export interface ScriptAction { type: string; path?: string; value?: any; tag?: string; message?: string }

export interface Script {
  id: string; name: string; type: 'provision' | 'preset'; channel: string; precondition: string | null;
  script: string | null; actions: ScriptAction[] | null; enabled: boolean;
  executions?: { id: string; deviceId: string; status: string; error: string | null; createdAt: string }[];
}

/** Quando o script roda, conforme o evento do Inform. */
export const CHANNELS: Record<string, { label: string; help: string; tone: Tone }> = {
  bootstrap: { label: 'Primeiro contato', help: 'Quando o equipamento se conecta pela primeira vez ou após reset', tone: 'info' },
  default: { label: 'Ao reiniciar', help: 'Quando o equipamento liga ou reinicia', tone: 'warning' },
  inform: { label: 'Todo contato', help: 'A cada Inform (normalmente a cada 5 minutos)', tone: 'success' },
};

export const ACTION_TYPES: Record<string, string> = {
  setParameter: 'Definir parâmetro',
  getParameter: 'Ler parâmetro',
  setTag: 'Adicionar tag',
  clearTag: 'Remover tag',
  log: 'Registrar mensagem',
};

export function describeAction(a: ScriptAction): string {
  switch (a.type) {
    case 'setParameter': return `${a.path} = ${String(a.value ?? '')}`;
    case 'getParameter': return `Ler ${a.path}`;
    case 'setTag': return `Adicionar tag "${a.tag}"`;
    case 'clearTag': return `Remover tag "${a.tag}"`;
    case 'log': return `Mensagem: ${a.message}`;
    default: return a.type;
  }
}

/** Ações que o motor bloqueia por segurança (não tiram o equipamento deste ACS). */
export function isProtectedPath(path?: string) {
  return !!path && /\.ManagementServer\.(URL|Username|Password)$/.test(path);
}

/**
 * Parâmetros gravados com valores diferentes por scripts ativos do mesmo canal.
 * O motor aplica um valor determinístico (ordem alfabética), mas a intenção
 * provavelmente é outra — vale revisar.
 */
export function findConflicts(scripts: Script[]): { path: string; channel: string; values: { script: string; value: string }[] }[] {
  const map = new Map<string, { script: string; value: string }[]>();
  for (const s of scripts) {
    if (!s.enabled || s.type !== 'provision') continue;
    for (const a of s.actions || []) {
      if (a.type !== 'setParameter' || !a.path) continue;
      const key = `${s.channel}|${a.path}`;
      const list = map.get(key) || [];
      list.push({ script: s.name, value: String(a.value ?? '') });
      map.set(key, list);
    }
  }
  return [...map.entries()]
    .filter(([, list]) => new Set(list.map((v) => v.value.toLowerCase())).size > 1)
    .map(([key, values]) => ({ channel: key.split('|')[0], path: key.split('|')[1], values }));
}
