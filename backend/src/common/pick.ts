/** Copia só os campos permitidos (evita gravar tenantId, id etc. vindos do corpo da requisição). */
export function pick<T extends Record<string, any>>(data: any, keys: readonly string[]): Partial<T> {
  const out: Record<string, any> = {};
  if (!data || typeof data !== 'object') return out as Partial<T>;
  for (const k of keys) if (k in data && data[k] !== undefined) out[k] = data[k];
  return out as Partial<T>;
}

/** page/limit da URL chegam como texto; converte e limita. */
export function pageParams(query: any, defaultLimit = 20, maxLimit = 200) {
  const page = Math.max(parseInt(String(query?.page ?? 1), 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(String(query?.limit ?? defaultLimit), 10) || defaultLimit, 1), maxLimit);
  return { page, limit, skip: (page - 1) * limit };
}
