import { SetMetadata } from '@nestjs/common';

export const ALLOW_PENDING_PASSWORD_KEY = 'allowPendingPassword';

/**
 * Libera a rota para usuários com troca de senha obrigatória pendente
 * (ex.: perfil e a própria troca de senha). As demais rotas respondem 403.
 */
export const AllowPendingPassword = () => SetMetadata(ALLOW_PENDING_PASSWORD_KEY, true);
