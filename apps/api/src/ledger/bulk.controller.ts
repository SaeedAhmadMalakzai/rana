import { Body, Controller, Get, HttpCode, Post, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { Access, AuthContext, AuthedRequest, CurrentAuth, Public } from '../auth/decorators';
import { ApiDoc, requestMeta } from '../common/http';
import { ZodPipe } from '../common/validation';
import { BulkCommitInput, BulkCommitResponse, BulkValidateFields, BulkValidateResponse } from '../contract/schemas';
import { BulkService } from './bulk.service';
import { MAX_SHEET_BYTES } from './sheet';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@Controller('distributions/bulk')
export class BulkController {
  constructor(private readonly bulk: BulkService) {}

  @Post('validate')
  @HttpCode(200)
  @Access('workspace-write')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SHEET_BYTES, files: 1, fields: 4, fieldSize: 200, parts: 6 } }))
  @ApiDoc({
    tag: 'Workspace',
    summary: 'Check a CSV or XLSX file of deliveries (max 2 MB, 5,000 rows); nothing is recorded until commit',
    multipart: BulkValidateFields,
    response: BulkValidateResponse,
    errors: [413],
  })
  validate(
    @CurrentAuth() auth: AuthContext,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Body(new ZodPipe(BulkValidateFields)) fields: z.infer<typeof BulkValidateFields>,
  ) {
    return this.bulk.validate(auth, file, fields.emergencySlug ?? fields.emergency);
  }

  @Post('commit')
  @HttpCode(200)
  @Access('workspace-write')
  @ApiDoc({
    tag: 'Workspace',
    summary: 'Record a validated file. Any error → 422 unless readyOnly; a retried commit returns the same result',
    body: BulkCommitInput,
    response: BulkCommitResponse,
    errors: [409, 422],
  })
  commit(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(BulkCommitInput)) body: z.infer<typeof BulkCommitInput>, @Req() req: AuthedRequest) {
    return this.bulk.commit(auth, body.uploadId, !!body.readyOnly, requestMeta(req));
  }

  @Get('template.csv')
  @Public()
  @ApiDoc({ tag: 'Workspace', summary: 'The bulk-import template with two example rows', produces: 'text/csv' })
  template(@Res() res: Response) {
    res
      .status(200)
      .type('text/csv; charset=utf-8')
      .setHeader('Content-Disposition', 'attachment; filename="relief-ledger-deliveries-template.csv"')
      .send(this.bulk.template());
  }

  @Get('template.xlsx')
  @Public()
  @ApiDoc({ tag: 'Workspace', summary: 'The bulk-import template as an Excel workbook (same columns and example rows as the CSV)', produces: XLSX_MIME })
  templateXlsx(@Res() res: Response) {
    res
      .status(200)
      .type(XLSX_MIME)
      .setHeader('Content-Disposition', 'attachment; filename="relief-ledger-deliveries-template.xlsx"')
      .send(this.bulk.templateXlsx());
  }
}
