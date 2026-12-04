import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Public } from '../auth/decorators';
import { ApiDoc } from '../common/http';
import { ZodPipe } from '../common/validation';
import {
  AlertRow,
  AlertsQuery,
  EarthquakeRow,
  EarthquakesQuery,
  IncidentRow,
  IncidentsCsvQuery,
  IncidentsQuery,
  IncidentsStats,
  IncidentsStatsQuery,
  page,
} from '../contract/schemas';
import { RecordsService } from './records.service';

@Controller()
export class RecordsController {
  constructor(private readonly records: RecordsService) {}

  @Get('incidents')
  @Public()
  @ApiDoc({
    tag: 'Records by date',
    summary: 'Incident records for a day, month, year or range (major = 10+ killed, 100+ homes destroyed or 500+ families)',
    query: IncidentsQuery,
    response: page(IncidentRow),
  })
  incidents(@Query(new ZodPipe(IncidentsQuery)) q: z.infer<typeof IncidentsQuery>) {
    return this.records.incidents(q);
  }

  @Get('incidents/stats')
  @Public()
  @ApiDoc({ tag: 'Records by date', summary: 'Totals and counts per day, month or year for a selection of incident records', query: IncidentsStatsQuery, response: IncidentsStats })
  incidentsStats(@Query(new ZodPipe(IncidentsStatsQuery)) q: z.infer<typeof IncidentsStatsQuery>) {
    return this.records.incidentsStats(q);
  }

  @Get('incidents.csv')
  @Public()
  @ApiDoc({ tag: 'Records by date', summary: 'The selected incident records as a CSV file', query: IncidentsCsvQuery, produces: 'text/csv' })
  async incidentsCsv(@Query(new ZodPipe(IncidentsCsvQuery)) q: z.infer<typeof IncidentsCsvQuery>, @Res() res: Response) {
    const body = await this.records.incidentsCsv(q);
    const label = q.date ?? q.month ?? (q.year ? String(q.year) : [q.from, q.to].filter(Boolean).join('_to_')) ?? '';
    const filename = `relief-ledger-incidents${label ? `-${label}` : ''}.csv`;
    res.status(200).type('text/csv; charset=utf-8').setHeader('Content-Disposition', `attachment; filename="${filename}"`).send(body);
  }

  @Get('earthquakes')
  @Public()
  @ApiDoc({ tag: 'Records by date', summary: 'Earthquakes (USGS) for a day, month, year or range, newest first', query: EarthquakesQuery, response: page(EarthquakeRow) })
  earthquakes(@Query(new ZodPipe(EarthquakesQuery)) q: z.infer<typeof EarthquakesQuery>) {
    return this.records.earthquakes(q);
  }

  @Get('alerts')
  @Public()
  @ApiDoc({ tag: 'Records by date', summary: 'Disaster alerts (GDACS) that started in a day, month, year or range, newest first', query: AlertsQuery, response: page(AlertRow) })
  alerts(@Query(new ZodPipe(AlertsQuery)) q: z.infer<typeof AlertsQuery>) {
    return this.records.alerts(q);
  }
}
