import { Body, Controller, Delete, Get, HttpCode, Injectable, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ReportFrequency } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import * as ExcelJS from 'exceljs';
import { Response } from 'express';
import PDFDocument from 'pdfkit';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermissions } from '../common/decorators';
import { PrincipalService } from '../common/guards';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ReportFilters, ReportKey, ReportResult, REPORTS, ReportsService } from './reports.service';

class ReportQuery implements ReportFilters {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() providerKey?: string;
  @IsOptional() @IsString() userId?: string;
  @IsOptional() @IsString() projectId?: string;
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() compare?: boolean;
  @IsOptional() @IsIn(['all', 'real', 'mock']) dataMode?: 'all' | 'real' | 'mock';
  @IsOptional() @IsIn(['csv', 'xlsx', 'pdf']) format?: 'csv' | 'xlsx' | 'pdf';
}
class ScheduleDto {
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsIn(REPORTS.map((r) => r.key)) reportKey: ReportKey;
  @IsOptional() @IsObject() filters?: ReportFilters;
  @IsIn(['csv', 'xlsx', 'pdf']) format: 'csv' | 'xlsx' | 'pdf';
  @IsEnum(ReportFrequency) frequency: ReportFrequency;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsEmail({}, { each: true }) recipients: string[];
  @IsOptional() @IsBoolean() enabled?: boolean;
}

const MIME = { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf' };

/** Neutralises spreadsheet formula injection (cells starting with = + - @ tab CR). */
const safeCell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /^[=+\-@\t\r]/.test(s) && typeof v !== 'number' ? `'${s}` : s;
};

@Injectable()
export class ReportExporter {
  async render(report: ReportResult, format: 'csv' | 'xlsx' | 'pdf'): Promise<Buffer> {
    if (format === 'csv') {
      const esc = (v: unknown) => `"${safeCell(v).replace(/"/g, '""')}"`;
      const lines = [report.columns.map((c) => esc(c.label)).join(','), ...report.rows.map((r) => report.columns.map((c) => esc(r[c.key])).join(','))];
      return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
    }
    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      wb.creator = 'IST Creative Hub';
      const ws = wb.addWorksheet(report.title.slice(0, 31));
      ws.addRow([report.title]).font = { bold: true, size: 14 };
      ws.addRow([`Period: ${report.period.from} → ${report.period.to}`, '', `Generated: ${report.generatedAt}`]);
      ws.addRow([]);
      const header = ws.addRow(report.columns.map((c) => c.label));
      header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      header.eachCell((cell) => (cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF12394A' } }));
      for (const r of report.rows) ws.addRow(report.columns.map((c) => (typeof r[c.key] === 'number' ? r[c.key] : safeCell(r[c.key]))));
      ws.columns.forEach((col) => (col.width = 20));
      ws.addRow([]);
      for (const [k, v] of Object.entries(report.summary)) ws.addRow([k, v]);
      for (const note of report.notes) ws.addRow([`Note: ${note}`]);
      return Buffer.from(await wb.xlsx.writeBuffer());
    }
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.fillColor('#12394A').fontSize(16).text(`IST Creative Hub — ${report.title}`);
      doc.moveDown(0.3).fillColor('#555').fontSize(9).text(`Period ${report.period.from} → ${report.period.to}   ·   Generated ${report.generatedAt}`);
      doc.moveDown(0.5).fillColor('#172B3A').fontSize(9).text(Object.entries(report.summary).map(([k, v]) => `${k}: ${v ?? '—'}`).join('    '));
      doc.moveDown(0.8);
      const cols = report.columns.slice(0, 10);
      const width = (doc.page.width - 72) / cols.length;
      const drawRow = (cells: string[], bold: boolean) => {
        if (doc.y > doc.page.height - 60) doc.addPage();
        const y = doc.y;
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
        let height = 0;
        cells.forEach((cell, i) => { height = Math.max(height, doc.heightOfString(cell, { width: width - 6 })); doc.text(cell, 36 + i * width, y, { width: width - 6 }); });
        doc.y = y + height + 4;
        doc.moveTo(36, doc.y - 2).lineTo(doc.page.width - 36, doc.y - 2).strokeColor('#DDE3EA').lineWidth(0.5).stroke();
      };
      drawRow(cols.map((c) => c.label), true);
      for (const r of report.rows.slice(0, 1500)) drawRow(cols.map((c) => String(r[c.key] ?? '').replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?').slice(0, 80)), false);
      if (report.rows.length > 1500) doc.moveDown().text(`… ${report.rows.length - 1500} more rows — use the Excel or CSV export for the full data set.`, 36);
      doc.moveDown().fontSize(7.5).fillColor('#555');
      for (const note of report.notes) doc.text(`Note: ${note}`, 36);
      doc.end();
    });
  }
}

/** Runs scheduled reports and e-mails them to their recipients, with the creator's permissions and data scope. */
@Injectable()
export class ScheduledReportsRunner {
  constructor(private readonly prisma: PrismaService, private readonly reports: ReportsService, private readonly exporter: ReportExporter, private readonly principals: PrincipalService, private readonly notifications: NotificationsService) {}

  static next(frequency: ReportFrequency, from = new Date()) {
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), 5, 0, 0));
    if (frequency === 'DAILY') d.setUTCDate(d.getUTCDate() + 1);
    else if (frequency === 'WEEKLY') d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7));
    else { d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(1); }
    return d;
  }

  async runDue(now = new Date()) {
    const due = await this.prisma.scheduledReport.findMany({ where: { enabled: true, nextRunAt: { lte: now } }, take: 50 });
    for (const s of due) {
      // Claim first so two workers never send the same report twice.
      const claimed = await this.prisma.scheduledReport.updateMany({ where: { id: s.id, nextRunAt: s.nextRunAt }, data: { nextRunAt: ScheduledReportsRunner.next(s.frequency, now), lastRunAt: now } });
      if (claimed.count !== 1) continue;
      const principal = await this.principals.load(s.createdById);
      if (!principal || !principal.permissions.has('reports.export')) {
        await this.prisma.scheduledReport.update({ where: { id: s.id }, data: { enabled: false } });
        continue;
      }
      try {
        const days = s.frequency === 'DAILY' ? 1 : s.frequency === 'WEEKLY' ? 7 : 31;
        const report = await this.reports.run(principal, s.reportKey as ReportKey, { ...(s.filters as ReportFilters), from: new Date(now.getTime() - days * 86_400_000).toISOString(), to: now.toISOString() });
        const file = await this.exporter.render(report, s.format as 'csv' | 'xlsx' | 'pdf');
        const sent = await this.notifications.sendMail(s.recipients, `${s.name} (${report.period.from} → ${report.period.to})`, `Scheduled report "${s.name}" is attached.\n\n${Object.entries(report.summary).map(([k, v]) => `${k}: ${v}`).join('\n')}`, [{ filename: `${s.reportKey}-${report.period.to}.${s.format}`, content: file }]);
        await this.notifications.notify([s.createdById], { type: 'report.scheduled', severity: sent ? 'info' : 'warning', title: sent ? 'Scheduled report sent' : 'Scheduled report could not be e-mailed', body: sent ? `${s.name} was sent to ${s.recipients.length} recipient(s).` : `${s.name} was generated but e-mail delivery is not configured or failed.`, link: '/reports' });
      } catch (err) {
        await this.notifications.notify([s.createdById], { type: 'report.scheduled', severity: 'error', title: 'Scheduled report failed', body: `${s.name}: ${(err as Error).message}`, link: '/reports' });
      }
    }
    return due.length;
  }
}

@ApiTags('Reports') @ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService, private readonly exporter: ReportExporter, private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get() @RequirePermissions('reports.view')
  catalogue(@CurrentUser() user: AuthUser) {
    return REPORTS.filter((r) => (!r.financial || user.permissions.has('reports.financial')) && (r.key !== 'audit-activity' || user.permissions.has('audit.view')));
  }

  @Get('schedules') @RequirePermissions('reports.export')
  schedules(@CurrentUser() user: AuthUser) {
    return this.prisma.scheduledReport.findMany({ where: { organizationId: user.organizationId, ...(user.scope === 'ORGANIZATION' ? {} : { createdById: user.id }) }, orderBy: { createdAt: 'desc' } });
  }

  @Post('schedules') @RequirePermissions('reports.export')
  @ApiOperation({ summary: 'Schedule a report for e-mail delivery (daily / weekly / monthly)' })
  async schedule(@CurrentUser() user: AuthUser, @Body() dto: ScheduleDto, @ReqMeta() meta: RequestMeta) {
    await this.reports.run(user, dto.reportKey, { ...dto.filters, from: new Date(Date.now() - 86_400_000).toISOString() }); // validates permission + filters
    const row = await this.prisma.scheduledReport.create({ data: { organizationId: user.organizationId, createdById: user.id, name: dto.name, reportKey: dto.reportKey, filters: (dto.filters ?? {}) as object, format: dto.format, frequency: dto.frequency, recipients: dto.recipients, enabled: dto.enabled ?? true, nextRunAt: ScheduledReportsRunner.next(dto.frequency) } });
    await this.audit.log({ action: 'report.scheduled', actor: user, targetType: 'ScheduledReport', targetId: row.id, changes: dto, meta });
    return row;
  }

  @Delete('schedules/:id') @HttpCode(204) @RequirePermissions('reports.export')
  async unschedule(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const done = await this.prisma.scheduledReport.deleteMany({ where: { id, organizationId: user.organizationId, ...(user.scope === 'ORGANIZATION' ? {} : { createdById: user.id }) } });
    if (!done.count) throw new AppError(404, 'NOT_FOUND', 'Schedule not found');
    await this.audit.log({ action: 'report.unscheduled', actor: user, targetType: 'ScheduledReport', targetId: id, meta });
  }

  @Get(':key') @RequirePermissions('reports.view')
  @ApiOperation({ summary: 'Run a report (JSON), or export it with ?format=csv|xlsx|pdf' })
  async run(@CurrentUser() user: AuthUser, @Param('key') key: string, @Query() q: ReportQuery, @Res({ passthrough: true }) res: Response, @ReqMeta() meta: RequestMeta) {
    const { format, ...filters } = q;
    const report = await this.reports.run(user, key as ReportKey, filters);
    if (!format) return report;
    if (!user.permissions.has('reports.export')) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to export reports');
    const file = await this.exporter.render(report, format);
    await this.audit.log({ action: 'report.exported', actor: user, targetType: 'Report', targetId: key, changes: { format, filters, rows: report.rows.length }, meta });
    res.setHeader('Content-Type', MIME[format]);
    res.setHeader('Content-Disposition', `attachment; filename="${key}-${report.period.from}_${report.period.to}.${format}"`);
    res.send(file);
  }
}
