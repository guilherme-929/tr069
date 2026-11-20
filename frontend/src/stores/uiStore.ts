import { create } from 'zustand';

export interface Toast {
  id: number;
  tone: 'success' | 'error' | 'info';
  text: string;
}

interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  /** Exige digitar este texto para liberar o botão (ações irreversíveis). */
  typeToConfirm?: string;
  resolve: (ok: boolean) => void;
}

interface UiState {
  toasts: Toast[];
  confirmRequest: ConfirmRequest | null;
  push: (tone: Toast['tone'], text: string) => void;
  dismiss: (id: number) => void;
  setConfirm: (req: ConfirmRequest | null) => void;
}

let seq = 0;

export const useUiStore = create<UiState>((set) => ({
  toasts: [],
  confirmRequest: null,
  push: (tone, text) => {
    const id = ++seq;
    set((s) => ({ toasts: [...s.toasts, { id, tone, text }].slice(-4) }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), tone === 'error' ? 7000 : 4000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setConfirm: (req) => set({ confirmRequest: req }),
}));

export const toast = {
  success: (text: string) => useUiStore.getState().push('success', text),
  error: (text: string) => useUiStore.getState().push('error', text),
  info: (text: string) => useUiStore.getState().push('info', text),
};

/** Diálogo de confirmação (substitui window.confirm). */
export function confirmDialog(opts: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => {
    useUiStore.getState().setConfirm({
      ...opts,
      resolve: (ok) => {
        useUiStore.getState().setConfirm(null);
        resolve(ok);
      },
    });
  });
}
