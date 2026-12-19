import { Global, Module } from '@nestjs/common';
import { ApprovalsController } from './approvals/approvals.controller';
import { ApprovalsService } from './approvals/approvals.service';
import { AssetsController, LicensesController } from './assets/assets.controller';
import { DownloadsController } from './creative/downloads.controller';
import { DownloadsService } from './creative/downloads.service';
import { GenerationsController } from './creative/generations.controller';
import { GenerationsService } from './creative/generations.service';
import { ResourcesController } from './creative/resources.controller';
import { BudgetsService } from './credits/budgets.service';
import { CreditsController } from './credits/credits.controller';
import { CreditsService } from './credits/credits.service';
import { NotificationsController } from './notifications/notifications.controller';
import { NotificationsService } from './notifications/notifications.service';
import { CompaniesController, DepartmentsController } from './org/companies.controller';
import { ProjectsController } from './org/projects.controller';
import { RolesController } from './org/roles.controller';
import { UsersController } from './org/users.controller';
import { ProvidersController } from './providers/providers.controller';
import { ProvidersService } from './providers/providers.service';
import { QueueService } from './queue/queue.service';
import { ReportExporter, ReportsController, ScheduledReportsRunner } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { SettingsController } from './settings/settings.controller';
import { SettingsService } from './settings/settings.service';
import { FilesController } from './storage/files.controller';
import { StorageService } from './storage/storage.service';
import { SubscriptionsController, SubscriptionsService } from './subscriptions/subscriptions.controller';

const services = [
  SettingsService, NotificationsService, StorageService, QueueService, CreditsService, BudgetsService, ApprovalsService, ProvidersService,
  SubscriptionsService, DownloadsService, GenerationsService, ReportsService, ReportExporter, ScheduledReportsRunner,
];

/** Business modules. Kept as one Nest module because the domains are tightly related; each folder is a bounded context. */
@Global()
@Module({
  controllers: [
    SettingsController, NotificationsController, FilesController, CreditsController, ApprovalsController, ProvidersController, CompaniesController, DepartmentsController,
    UsersController, RolesController, ProjectsController, SubscriptionsController, ResourcesController, DownloadsController, GenerationsController, AssetsController,
    LicensesController, ReportsController,
  ],
  providers: services,
  exports: services,
})
export class CoreModule {}
