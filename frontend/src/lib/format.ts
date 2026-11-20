// Formatação em português usada em todo o painel.

const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });

export function dateTime(value?: string | Date | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

/** "há 3 min", "há 2 h", "ontem"… */
export function relativeTime(value?: string | Date | null): string {
  if (!value) return 'nunca';
  const diff = (new Date(value).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return 'agora';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return dateTime(value);
}

export function uptime(seconds?: number | null): string {
  if (!seconds) return '—';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}min` : `${m}min`;
}

export function number(n?: number | null): string {
  return (n ?? 0).toLocaleString('pt-BR');
}

export const DEVICE_STATUS: Record<string, { label: string; tone: Tone }> = {
  ONLINE: { label: 'Online', tone: 'success' },
  OFFLINE: { label: 'Offline', tone: 'neutral' },
  PROVISIONING: { label: 'Provisionando', tone: 'info' },
  ERROR: { label: 'Erro', tone: 'warning' },
  CRITICAL: { label: 'Crítico', tone: 'danger' },
};

export const TASK_STATUS: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: 'Na fila', tone: 'neutral' },
  IN_PROGRESS: { label: 'Aguardando equipamento', tone: 'info' },
  COMPLETED: { label: 'Concluído', tone: 'success' },
  FAILED: { label: 'Falhou', tone: 'danger' },
  CANCELLED: { label: 'Cancelado', tone: 'neutral' },
};

/** Nome amigável de um comando, olhando o tipo e o conteúdo. */
export function taskLabel(task: { type: string; payload?: any }): string {
  const p = task.payload || {};
  const names: string[] = [
    ...(Array.isArray(p.names) ? p.names : []),
    ...(Array.isArray(p.params) ? p.params.map((x: any) => x?.name) : []),
    ...(p.parameters && typeof p.parameters === 'object' ? Object.keys(p.parameters) : []),
  ].filter(Boolean);
  const touches = (re: RegExp) => names.some((n) => re.test(n));
  const wifi = touches(/WLANConfiguration|\.WiFi\.|\.WIFI\./);
  switch (task.type) {
    case 'Reboot': return 'Reiniciar equipamento';
    case 'FactoryReset': return 'Restaurar padrão de fábrica';
    case 'Download': return p.fileType?.startsWith('1') || !p.fileType ? 'Atualizar firmware' : 'Enviar arquivo';
    case 'GetParameterNames': return 'Descobrir parâmetros';
    case 'GetParameterValues': return wifi ? 'Ler configuração de Wi-Fi' : names.length === 1 ? `Ler ${shortPath(names[0])}` : 'Ler parâmetros';
    case 'SetParameterValues':
      if (touches(/SSID$|KeyPassphrase|PreSharedKey/)) return 'Alterar Wi-Fi (nome/senha)';
      if (wifi) return 'Alterar Wi-Fi';
      if (touches(/ManagementServer/)) return 'Ajustar comunicação com o ACS';
      return names.length === 1 ? `Alterar ${shortPath(names[0])}` : 'Alterar parâmetros';
    case 'Provision': return 'Aplicar provisionamento';
    default: return task.type;
  }
}

function shortPath(path: string): string {
  const parts = path.replace(/\.$/, '').split('.');
  return parts.slice(-2).join('.');
}

export type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral';
