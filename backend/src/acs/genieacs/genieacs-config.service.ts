import { Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { MongoClient } from 'mongodb';
import { PrismaService } from '../../common/prisma.service';
import { isGenieacsEngine } from './genieacs-bridge.service';

/** Valor que o schema antigo gravava como padrão — tratado como "não configurado". */
const LEGACY_DEFAULT_PASSWORD = 'alemnet';

/**
 * Mantém a configuração do GenieACS (coleção "config" no MongoDB) em sincronia
 * com o sistema. Fonte da verdade das credenciais CWMP: Tenant.acsUsername /
 * Tenant.acsPassword (editáveis em Configurações → Credenciais TR-069).
 */
@Injectable()
export class GenieacsConfigService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('GenieACS-Config');
  private readonly url = process.env.GENIEACS_MONGODB_URL || 'mongodb://mongo:27017/genieacs';
  private client: MongoClient | null = null;
  private retry: NodeJS.Timeout | null = null;

  constructor(private prisma: PrismaService) {}

  onModuleInit() {
    if (!isGenieacsEngine()) return;
    this.syncOnStartup().catch(() => undefined);
  }

  async onModuleDestroy() {
    if (this.retry) clearTimeout(this.retry);
    await this.client?.close().catch(() => undefined);
  }

  private async db() {
    if (!this.client) {
      this.client = new MongoClient(this.url, { serverSelectionTimeoutMS: 5000 });
      await this.client.connect();
    }
    return this.client.db();
  }

  /** Grava cwmp.auth no GenieACS. O genieacs-cwmp recarrega a config sozinho. */
  async applyCwmpAuth(username: string, password: string): Promise<void> {
    try {
      const config = (await this.db()).collection<{ _id: string; value: string }>('config');
      if (username && password) {
        const value = `AUTH(${JSON.stringify(username)}, ${JSON.stringify(password)})`;
        await config.updateOne({ _id: 'cwmp.auth' }, { $set: { value } }, { upsert: true });
      } else {
        await config.deleteOne({ _id: 'cwmp.auth' });
      }
    } catch (err: any) {
      this.client = null;
      this.logger.error(`Falha ao gravar cwmp.auth no GenieACS: ${err.message}`);
      throw new ServiceUnavailableException('Não foi possível aplicar a credencial no GenieACS. Tente novamente.');
    }
  }

  /**
   * Na inicialização: se o tenant ainda não tem credencial própria, adota a do
   * .env (ACS_AUTH_*), que é a que os equipamentos já usam; depois aplica no GenieACS.
   */
  private async syncOnStartup(attempt = 1): Promise<void> {
    try {
      let tenant = await this.prisma.tenant.findFirst({ where: { slug: 'default-isp' } }) || await this.prisma.tenant.findFirst();
      if (!tenant) return;
      const envUser = process.env.ACS_AUTH_USERNAME || '';
      const envPass = process.env.ACS_AUTH_PASSWORD || '';
      const unset = !tenant.acsPassword || tenant.acsPassword === LEGACY_DEFAULT_PASSWORD;
      if (unset && envUser && envPass) {
        tenant = await this.prisma.tenant.update({ where: { id: tenant.id }, data: { acsUsername: envUser, acsPassword: envPass } });
        this.logger.log(`Credencial CWMP do .env adotada pelo sistema (usuário "${envUser}")`);
      }
      if (!tenant.acsUsername || !tenant.acsPassword || tenant.acsPassword === LEGACY_DEFAULT_PASSWORD) {
        this.logger.warn('Credencial CWMP não configurada — defina em Configurações → Credenciais TR-069');
        return;
      }
      await this.applyCwmpAuth(tenant.acsUsername, tenant.acsPassword);
      this.logger.log(`Credencial CWMP aplicada no GenieACS (usuário "${tenant.acsUsername}")`);
    } catch (err: any) {
      const delay = Math.min(60_000, 5_000 * attempt);
      this.logger.warn(`Sincronização da credencial CWMP falhou (${err.message}); nova tentativa em ${delay / 1000}s`);
      this.retry = setTimeout(() => this.syncOnStartup(attempt + 1).catch(() => undefined), delay);
    }
  }
}
