import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { promises as fs } from 'fs';
import * as path from 'path';

/**
 * Base pública de OUIs do IEEE (MA-L): OUI de 24 bits → fabricante registrado.
 * Fica em DATA_DIR (volume persistente) e é atualizada mensalmente; se o download
 * falhar, a cópia local continua valendo.
 */
const SOURCE_URL = process.env.OUI_SOURCE_URL || 'https://standards-oui.ieee.org/oui/oui.csv';

@Injectable()
export class OuiService implements OnModuleInit {
  private readonly logger = new Logger(OuiService.name);
  private readonly file = path.join(process.env.DATA_DIR || '/app/data', 'oui.csv');
  private table = new Map<string, string>();
  private updatedAt: Date | null = null;
  private downloading: Promise<{ ok: boolean; entries: number; error?: string }> | null = null;

  async onModuleInit() {
    await this.loadFromDisk();
    if (this.table.size === 0) {
      // Não bloqueia o boot: baixa em segundo plano.
      this.refresh().catch(() => undefined);
    }
  }

  lookup(oui?: string | null): string | null {
    const key = (oui || '').replace(/[^0-9a-f]/gi, '').slice(0, 6).toUpperCase();
    if (key.length !== 6) return null;
    return this.table.get(key) || null;
  }

  status() {
    return { entries: this.table.size, updatedAt: this.updatedAt, source: SOURCE_URL };
  }

  @Cron('0 4 1 * *')
  async scheduledRefresh() {
    await this.refresh();
  }

  refresh(): Promise<{ ok: boolean; entries: number; error?: string }> {
    if (!this.downloading) {
      this.downloading = this.download().finally(() => { this.downloading = null; });
    }
    return this.downloading;
  }

  private async download(): Promise<{ ok: boolean; entries: number; error?: string }> {
    try {
      const res = await fetch(SOURCE_URL, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; acs-oui-sync/1.0)' },
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const csv = await res.text();
      const parsed = this.parse(csv);
      if (parsed.size < 10_000) throw new Error(`arquivo inesperado (${parsed.size} entradas)`);
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await fs.writeFile(tmp, csv, 'utf8');
      await fs.rename(tmp, this.file);
      this.table = parsed;
      this.updatedAt = new Date();
      this.logger.log(`Base OUI atualizada: ${parsed.size} fabricantes`);
      return { ok: true, entries: parsed.size };
    } catch (err: any) {
      this.logger.warn(`Falha ao baixar base OUI (${SOURCE_URL}): ${err.message}`);
      return { ok: false, entries: this.table.size, error: err.message };
    }
  }

  private async loadFromDisk() {
    try {
      const [csv, stat] = await Promise.all([fs.readFile(this.file, 'utf8'), fs.stat(this.file)]);
      this.table = this.parse(csv);
      this.updatedAt = stat.mtime;
      this.logger.log(`Base OUI carregada: ${this.table.size} fabricantes`);
    } catch {
      this.logger.log('Base OUI ainda não baixada');
    }
  }

  /** CSV do IEEE: Registry,Assignment,"Organization Name","Organization Address" */
  private parse(csv: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const line of csv.split(/\r?\n/)) {
      const m = line.match(/^MA-L,([0-9A-Fa-f]{6}),("(?:[^"]|"")*"|[^,]*)/);
      if (m) out.set(m[1].toUpperCase(), m[2].replace(/^"|"$/g, '').replace(/""/g, '"').trim());
    }
    return out;
  }
}
