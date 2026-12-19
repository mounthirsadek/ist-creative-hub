import { Module } from '@nestjs/common';
import { AuditController, HealthController } from './admin.controller';
import { DashboardController } from './dashboard.controller';
import { SchedulerService } from './scheduler.service';

@Module({ controllers: [AuditController, HealthController, DashboardController], providers: [SchedulerService] })
export class AdminModule {}
