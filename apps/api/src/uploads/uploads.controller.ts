import { Body, Controller, Get, Param, Post, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { Access, AuthContext, AuthedRequest, CurrentAuth } from '../auth/decorators';
import { ApiDoc, requestMeta, UuidParam } from '../common/http';
import { ZodPipe } from '../common/validation';
import { UploadFields, UploadResult } from '../contract/schemas';
import { IncomingFile, MAX_UPLOAD_BYTES, UploadsService } from './uploads.service';

@Controller('uploads')
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Post()
  @Access('workspace-write')
  // No storage option: Nest keeps the file in memory (file.buffer); nothing touches the disk before it is checked.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 12, fieldSize: 2_000, parts: 14 } }))
  @ApiDoc({
    tag: 'Workspace',
    summary:
      'Upload a photo (JPEG/PNG) or signed list (JPEG/PNG/PDF), max 8 MB and 40 MP (a deployment may accept less: GET /meta maxUploadMb). GPS and time are read from EXIF, then the stored copy is re-encoded without metadata; same clientId = same file (200)',
    multipart: UploadFields,
    response: UploadResult,
    status: 201,
    errors: [409, 413, 429],
  })
  async create(
    @CurrentAuth() auth: AuthContext,
    @UploadedFile() file: IncomingFile | undefined,
    @Body(new ZodPipe(UploadFields)) fields: z.infer<typeof UploadFields>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.uploads.create(auth, file, fields);
    res.status(r.created ? 201 : 200);
    return r.body;
  }

  @Get(':id')
  @Access('workspace-read')
  @ApiDoc({
    tag: 'Workspace',
    summary: 'Download an evidence file (own organisation; coordination for records in submitted, flagged, verified or rejected). Every download is audited',
    produces: 'application/octet-stream',
  })
  async read(@CurrentAuth() auth: AuthContext, @Param('id', new UuidParam('This file')) id: string, @Req() req: AuthedRequest, @Res() res: Response) {
    const f = await this.uploads.read(auth, id, requestMeta(req));
    res
      .status(200)
      .type(f.mime)
      .setHeader('Cache-Control', 'private, no-store')
      // A file opened directly can run nothing (decision 6); PDFs are always downloaded.
      .setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('Content-Disposition', `${f.mime === 'application/pdf' ? 'attachment' : 'inline'}; filename="${f.filename}"`)
      .send(f.data);
  }
}
