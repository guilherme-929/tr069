import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { useAuthStore } from '../stores/authStore';

const baseURL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Uma única renovação em andamento: várias requisições que expiram juntas
// esperam o mesmo refresh em vez de disparar vários.
let refreshing: Promise<string> | null = null;

function refreshAccessToken(): Promise<string> {
  if (!refreshing) {
    const refreshToken = useAuthStore.getState().refreshToken;
    refreshing = (async () => {
      if (!refreshToken) throw new Error('no refresh token');
      const { data } = await axios.post(`${baseURL}/auth/refresh`, { refreshToken });
      useAuthStore.getState().setTokens(data.accessToken, data.refreshToken);
      if (data.user) useAuthStore.getState().setUser(data.user);
      return data.accessToken as string;
    })().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

api.interceptors.response.use(
  (res) => res,
  async (err: AxiosError<any>) => {
    const original = err.config as (InternalAxiosRequestConfig & { _retried?: boolean }) | undefined;
    const status = err.response?.status;
    const url = original?.url || '';

    if (status === 403 && err.response?.data?.code === 'PASSWORD_CHANGE_REQUIRED') {
      if (window.location.pathname !== '/change-password') window.location.href = '/change-password';
      return Promise.reject(err);
    }

    const isAuthCall = url.includes('/auth/login') || url.includes('/auth/refresh');
    if (status === 401 && original && !original._retried && !isAuthCall) {
      original._retried = true;
      try {
        const token = await refreshAccessToken();
        original.headers.Authorization = `Bearer ${token}`;
        return api(original);
      } catch {
        useAuthStore.getState().logout();
      }
    }
    return Promise.reject(err);
  },
);

/** Mensagem de erro amigável a partir de uma resposta da API. */
export function apiErrorMessage(err: any, fallback = 'Ocorreu um erro. Tente novamente.'): string {
  const msg = err?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join('; ');
  return typeof msg === 'string' && msg ? msg : fallback;
}

export default api;
