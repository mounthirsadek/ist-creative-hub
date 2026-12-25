import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AssetKind, Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsEnum, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { randomUUID } from 'crypto';
import { memoryStorage } from 'multer';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CryptoService } from '../common/crypto.service';
import { CurrentUser, ReqMeta, RequestMeta, RequireAnyPermission, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { paged, PageQuery, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { loadEnv } from '../config/env';
import { detectFileType, StorageService } from '../storage/storage.service';
import { visibleAssets } from './visibility';

const toTags = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.split(',').map((s) => s.trim()).filter(Boolean) : value);

class UploadDto {
  @IsEnum(AssetKind) kind: AssetKind;
  @IsString() @MinLength(1) @MaxLength(200) title: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @Transform(toTags) @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsString() @MaxLength(60) providerKey?: string;
  @IsOptional() @IsString() @MaxLength(2000) @Matches(/^https:\/\//) sourceUrl?: string;
}
class UpdateAssetDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) tags?: string[];
}
class AssetQuery extends PageQuery {
  @IsOptional() @IsEnum(AssetKind) kind?: AssetKind;
  @IsOptional() @IsString() tag?: string;
}
class LicenseDto {
  @IsString() @MaxLength(60) providerKey: string;
  @IsString() @MaxLength(200) licenseHolder: string;
  @IsString() @MaxLength(200) resourceId: string;
  @IsOptional() @IsString() @MaxLength(300) resourceTitle?: string;
  @IsString() @MaxLength(120) licenseType: string;
  @IsDateString() licenseDate: string;
  @IsOptional() @IsDateString() expiresAt?: string | null;
  @IsOptional() @IsString() @MaxLength(4000) usageRestrictions?: string;
  @IsString() @MaxLength(2000) @Matches(/^https:\/\//) sourceUrl: string;
  @IsOptional() @IsString() certificateAssetId?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}
class LicenseQuery extends PageQuery {
  @IsOptional() @IsString() providerKey?: string;
}

const MAX_BYTES = () => loadEnv().MAX_UPLOAD_MB * 1024 * 1024;

@ApiTags('Assets') @ApiBearerAuth()
@Controller('assets')
export class AssetsController {
  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService, private readonly audit: AuditService, private readonly crypto: CryptoService) {}

  @Get() @RequirePermissions('assets.view')
  async list(@CurrentUser() user: AuthUser, @Query() q: AssetQuery) {
    const where: Prisma.AssetWhereInput = { AND: [visibleAssets(user), { kind: q.kind, ...(q.tag ? { tags: { has: q.tag } } : {}), ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}) }] };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([this.prisma.asset.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }), this.prisma.asset.count({ where })]);
    const data = await Promise.all(rows.map(async ({ storageKey, ...a }) => ({ ...a, previewUrl: a.mimeType.startsWith('image/') && a.scanStatus !== 'INFECTED' ? await this.storage.signedUrl(storageKey, { inline: true, contentType: a.mimeType, fileName: a.fileName }) : null })));
    return paged(data, total, q);
  }

  private async load(user: AuthUser, id: string) {
    const asset = await this.prisma.asset.findFirst({ where: { id, AND: [visibleAssets(user)] } });
    if (!asset) throw new AppError(404, 'NOT_FOUND', 'Asset not found');
    return asset;
  }

  @Post() @RequirePermissions('assets.manage')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload an asset. The file type is verified by content, scanned for malware and stored privately.' })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 200 * 1024 * 1024, files: 1 } }))
  async upload(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @Body() dto: UploadDto, @ReqMeta() meta: RequestMeta) {
    if (!file) throw new AppError(400, 'VALIDATION_ERROR', 'Attach a file');
    if (file.size > MAX_BYTES()) throw new AppError(413, 'FILE_TOO_LARGE', `Files may be at most ${loadEnv().MAX_UPLOAD_MB} MB`);
    if (dto.kind === 'AI_OUTPUT') throw new AppError(400, 'VALIDATION_ERROR', 'AI outputs are registered automatically by the AI workspace');
    if (dto.kind === 'THIRD_PARTY_SOURCE') {
      // Provider-specific retention policy: third-party source files may only be stored when the provider's licence
      // explicitly permits it, which an administrator records on the connection (limits.sourceAssetStorage = true).
      if (!dto.providerKey) throw new AppError(400, 'VALIDATION_ERROR', 'providerKey is required for third-party source assets');
      const connections = await this.prisma.providerConnection.findMany({ where: { organizationId: user.organizationId, provider: { key: dto.providerKey } } });
      if (!connections.some((c) => (c.limits as { sourceAssetStorage?: boolean })?.sourceAssetStorage === true)) {
        throw new AppError(403, 'SOURCE_STORAGE_NOT_PERMITTED', 'Storing third-party source files from this provider is not permitted by the configured licence policy. Store the licence record and the source link instead.');
      }
      if (!dto.sourceUrl) throw new AppError(400, 'VALIDATION_ERROR', 'Third-party source assets need the official source link');
    }
    const fileName = file.originalname.replace(/[^\w.\- ()]/g, '_').slice(-180);
    const type = detectFileType(file.buffer, fileName);
    if (!type) throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'This file type is not allowed, or the file content does not match its extension');
    const verdict = await this.storage.scan(file.buffer);
    if (verdict === 'INFECTED') {
      await this.audit.log({ action: 'security.malware_blocked', actor: user, result: 'DENIED', changes: { fileName, size: file.size }, meta });
      throw new AppError(422, 'MALWARE_DETECTED', 'The file was rejected by the malware scanner');
    }
    if ((verdict === 'ERROR' || verdict === 'SKIPPED') && loadEnv().REQUIRE_MALWARE_SCAN) throw new AppError(503, 'SCANNER_UNAVAILABLE', 'The malware scanner is unavailable; uploads are temporarily disabled');
    const storageKey = `companies/${user.companyId}/assets/${randomUUID()}/${fileName}`;
    await this.storage.put(storageKey, file.buffer, type.mime);
    const asset = await this.prisma.asset.create({
      data: { companyId: user.companyId, uploadedById: user.id, kind: dto.kind, title: dto.title, description: dto.description, tags: dto.tags ?? [], storageKey, fileName, mimeType: type.mime, sizeBytes: file.size, checksum: this.crypto.sha256(file.buffer), scanStatus: verdict === 'CLEAN' ? 'CLEAN' : 'SKIPPED', providerKey: dto.providerKey, sourceUrl: dto.sourceUrl },
    });
    await this.audit.log({ action: 'asset.uploaded', actor: user, targetType: 'Asset', targetId: asset.id, changes: { kind: dto.kind, title: dto.title, fileName, size: file.size, mime: type.mime, scan: verdict }, meta });
    const { storageKey: _k, ...rest } = asset;
    return rest;
  }

  @Get(':id/download') @RequirePermissions('assets.view')
  @ApiOperation({ summary: 'Short-lived signed URL for an asset' })
  async download(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const asset = await this.load(user, id);
    if (asset.scanStatus === 'INFECTED') throw new AppError(403, 'FORBIDDEN', 'This file is quarantined');
    await this.audit.log({ action: 'asset.downloaded', actor: user, targetType: 'Asset', targetId: id, meta });
    return { url: await this.storage.signedUrl(asset.storageKey, { fileName: asset.fileName, contentType: asset.mimeType }), expiresInSeconds: loadEnv().SIGNED_URL_TTL_SECONDS };
  }

  @Patch(':id') @RequirePermissions('assets.manage')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateAssetDto, @ReqMeta() meta: RequestMeta) {
    const asset = await this.load(user, id);
    if (user.scope === 'SELF' && asset.uploadedById !== user.id) throw new AppError(403, 'FORBIDDEN', 'You can only edit assets you uploaded');
    const updated = await this.prisma.asset.update({ where: { id }, data: dto });
    await this.audit.log({ action: 'asset.updated', actor: user, targetType: 'Asset', targetId: id, changes: dto, meta });
    const { storageKey: _k, ...rest } = updated;
    return rest;
  }

  @Delete(':id') @HttpCode(204) @RequirePermissions('assets.manage')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const asset = await this.load(user, id);
    if (user.scope === 'SELF' && asset.uploadedById !== user.id) throw new AppError(403, 'FORBIDDEN', 'You can only delete assets you uploaded');
    if (await this.prisma.assetLicense.count({ where: { certificateAssetId: id } })) throw new AppError(409, 'ASSET_IN_USE', 'This file is the certificate of a licence record and cannot be deleted');
    await this.prisma.asset.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log({ action: 'asset.deleted', actor: user, targetType: 'Asset', targetId: id, meta });
  }
}

@ApiTags('Licenses') @ApiBearerAuth()
@Controller('licenses')
export class LicensesController {
  constructor(private readonly prisma: PrismaService, private readonly scope: ScopeService, private readonly audit: AuditService, private readonly storage: StorageService) {}

  @Get() @RequireAnyPermission('licenses.view', 'licenses.manage')
  async list(@CurrentUser() user: AuthUser, @Query() q: LicenseQuery) {
    const where: Prisma.AssetLicenseWhereInput = { AND: [this.scope.where(user, 'registeredById'), { providerKey: q.providerKey, ...(q.q ? { OR: [{ resourceTitle: { contains: q.q, mode: 'insensitive' } }, { resourceId: { contains: q.q, mode: 'insensitive' } }] } : {}) }] };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([this.prisma.assetLicense.findMany({ where, orderBy: { licenseDate: 'desc' }, skip, take }), this.prisma.assetLicense.count({ where })]);
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.registeredById) } }, select: { id: true, fullName: true } });
    return paged(rows.map((r) => ({ ...r, registeredByName: users.find((u) => u.id === r.registeredById)?.fullName })), total, q);
  }

  @Get(':id') @RequireAnyPermission('licenses.view', 'licenses.manage')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const license = await this.prisma.assetLicense.findFirst({ where: { id, AND: [this.scope.where(user, 'registeredById')] } });
    if (!license) throw new AppError(404, 'NOT_FOUND', 'Licence record not found');
    const certificate = license.certificateAssetId ? await this.prisma.asset.findUnique({ where: { id: license.certificateAssetId } }) : null;
    return { ...license, certificateUrl: certificate && !certificate.deletedAt ? await this.storage.signedUrl(certificate.storageKey, { fileName: certificate.fileName, contentType: certificate.mimeType }) : null };
  }

  private async validate(user: AuthUser, dto: LicenseDto) {
    if (!(await this.prisma.provider.count({ where: { key: dto.providerKey } }))) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown provider');
    if (dto.certificateAssetId && !(await this.prisma.asset.count({ where: { id: dto.certificateAssetId, companyId: { in: user.companyIds }, kind: 'LICENSE_CERTIFICATE', deletedAt: null } }))) throw new AppError(400, 'VALIDATION_ERROR', 'Licence certificate not found');
    return { ...dto, licenseDate: new Date(dto.licenseDate), expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null };
  }

  @Post() @RequirePermissions('licenses.manage')
  async create(@CurrentUser() user: AuthUser, @Body() dto: LicenseDto, @ReqMeta() meta: RequestMeta) {
    const license = await this.prisma.assetLicense.create({ data: { ...(await this.validate(user, dto)), companyId: user.companyId, registeredById: user.id } });
    await this.audit.log({ action: 'license.registered', actor: user, targetType: 'AssetLicense', targetId: license.id, changes: dto, meta });
    return license;
  }

  @Patch(':id') @RequirePermissions('licenses.manage')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: LicenseDto, @ReqMeta() meta: RequestMeta) {
    const before = await this.prisma.assetLicense.findFirst({ where: { id, AND: [this.scope.where(user, 'registeredById')] } });
    if (!before) throw new AppError(404, 'NOT_FOUND', 'Licence record not found');
    const license = await this.prisma.assetLicense.update({ where: { id }, data: await this.validate(user, dto) });
    await this.audit.log({ action: 'license.updated', actor: user, targetType: 'AssetLicense', targetId: id, changes: { before, after: dto }, meta });
    return license;
  }
}
