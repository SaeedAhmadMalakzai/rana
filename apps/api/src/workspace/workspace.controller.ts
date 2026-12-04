import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Access, AuthContext, CurrentAuth } from '../auth/decorators';
import { ApiDoc } from '../common/http';
import { ZodPipe } from '../common/validation';
import { SyncChangesQuery, SyncQuery, SyncResponse, WorkspaceQuery, WorkspaceSummary } from '../contract/schemas';
import { WorkspaceService } from './workspace.service';

@Controller('workspace')
export class WorkspaceController {
  constructor(private readonly workspace: WorkspaceService) {}

  @Get('summary')
  @Access('org-member')
  @ApiDoc({ tag: 'Workspace', summary: "Your organisation's dashboard for one emergency (default: the first active one you work in)", query: WorkspaceQuery, response: WorkspaceSummary })
  summary(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(WorkspaceQuery)) q: z.infer<typeof WorkspaceQuery>) {
    return this.workspace.summary(auth, q.emergency);
  }
}

@Controller('sync')
export class SyncController {
  constructor(private readonly workspace: WorkspaceService) {}

  @Get('bootstrap')
  @Access('workspace-read')
  @ApiDoc({ tag: 'Workspace', summary: 'Everything a phone needs to work offline in one emergency', query: SyncQuery, response: SyncResponse })
  bootstrap(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(SyncQuery)) q: z.infer<typeof SyncQuery>) {
    return this.workspace.sync(auth, q.emergency, undefined);
  }

  @Get('changes')
  @Access('workspace-read')
  @ApiDoc({ tag: 'Workspace', summary: 'Rows changed since serverTime of the last sync (grid rows are always complete); removed villages in removedPlaceIds', query: SyncChangesQuery, response: SyncResponse })
  changes(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(SyncChangesQuery)) q: z.infer<typeof SyncChangesQuery>) {
    return this.workspace.sync(auth, q.emergency, q.since);
  }
}
