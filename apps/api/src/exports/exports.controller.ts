import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthContext, OptionalAuth, Public } from '../auth/decorators';
import { ApiDoc } from '../common/http';
import { notFound } from '../common/problem';
import { ZodPipe } from '../common/validation';
import { ExportQuery, ExportsList } from '../contract/schemas';
import { ExportFormat, ExportsService } from './exports.service';

const FILE_RE = /^([a-z]{2,20})\.(csv|json|geojson)$/;

@Controller('exports')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Get()
  @Public()
  @ApiDoc({ tag: 'Open data', summary: 'Downloadable datasets with row counts, licence and source', response: ExportsList })
  list() {
    return this.exports.list();
  }

  @Get(':file')
  @Public()
  @ApiDoc({
    tag: 'Open data',
    summary: 'A dataset as {dataset}.csv, .json or .geojson; ?emergency= filters; mine=true (signed in) adds private fields of your own deliveries or promises',
    query: ExportQuery,
    produces: 'text/csv',
  })
  async file(@OptionalAuth() auth: AuthContext | null, @Param('file') file: string, @Query(new ZodPipe(ExportQuery)) q: z.infer<typeof ExportQuery>, @Res() res: Response) {
    const m = FILE_RE.exec(file);
    if (!m) throw notFound('This export');
    const out = await this.exports.file(auth, m[1]!, m[2] as ExportFormat, q);
    if (q.mine) res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).type(out.contentType).setHeader('Content-Disposition', `attachment; filename="${out.filename}"`).send(out.body);
  }
}
