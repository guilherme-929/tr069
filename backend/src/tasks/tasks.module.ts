import { Module, forwardRef } from '@nestjs/common';
import { TasksMaintenanceService } from './tasks-maintenance.service';
import { TasksController } from './tasks.controller';
import { RetentionService } from './retention.service';
import { PrismaService } from '../common/prisma.service';
import { AcsModule } from '../acs/acs.module';

@Module({
  imports: [forwardRef(() => AcsModule)],
  controllers: [TasksController],
  providers: [TasksMaintenanceService, RetentionService, PrismaService],
  exports: [TasksMaintenanceService, RetentionService],
})
export class TasksModule {}
