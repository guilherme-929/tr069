import { Module } from '@nestjs/common';
import { ModelsService } from './models.service';
import { ModelsController } from './models.controller';
import { DiscoveryService } from './discovery.service';
import { HomologationService } from './homologation.service';
import { PrismaService } from '../common/prisma.service';
import { ModelCatalogService } from './model-catalog.service';
import { OuiService } from './oui.service';

@Module({
  controllers: [ModelsController],
  providers: [ModelsService, DiscoveryService, HomologationService, ModelCatalogService, OuiService, PrismaService],
  exports: [ModelsService, DiscoveryService, HomologationService, ModelCatalogService, OuiService],
})
export class ModelsModule {}
