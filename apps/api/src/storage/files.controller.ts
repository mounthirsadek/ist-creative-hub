import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Response } from 'express';
import { Public } from '../common/decorators';
import { StorageService } from './storage.service';

/** Serves HMAC-signed, expiring URLs for the local (development) storage driver only. */
@ApiExcludeController()
@Controller('files')
export class FilesController {
  constructor(private readonly storage: StorageService) {}

  @Public() @Get('local')
  async local(@Query() query: Record<string, string>, @Res() res: Response) {
    const file = await this.storage.readLocalSigned(query);
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `${file.inline ? 'inline' : 'attachment'}; filename="${file.name}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(file.body);
  }
}
