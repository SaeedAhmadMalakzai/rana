import type { Provider } from '@nestjs/common';
import { AssessmentRequestsService } from './assessments/assessment-requests.service';
import { AssessmentsService } from './assessments/assessments.service';
import { ClaimsService } from './coordination/claims.service';
import { EmergencyAdminService } from './coordination/emergency-admin.service';
import { ItemsAdminService } from './coordination/items-admin.service';
import { RegistryService } from './coordination/registry.service';
import { ExportsService } from './exports/exports.service';
import { BulkService } from './ledger/bulk.service';
import { DistributionsService } from './ledger/distributions.service';
import { PlacesService } from './ledger/places.service';
import { PledgesService } from './ledger/pledges.service';
import { env } from './config/env';
import { VercelBlobStorage } from './uploads/blob-storage';
import { FILE_STORAGE, LocalDiskStorage } from './uploads/storage';
import { UploadsService } from './uploads/uploads.service';
import { WorkspaceService } from './workspace/workspace.service';
import { AccountDeletionService } from './me/account-deletion.service';
import { JobsService } from './jobs/jobs.service';
import { RecordsService } from './records/records.service';
import { RefreshService } from './refresh/refresh.service';

/** Services of the workspace, coordination and open-data areas. */
export const PROVIDERS: Provider[] = [
  { provide: FILE_STORAGE, useFactory: () => (env().STORAGE_DRIVER === 'vercel-blob' ? new VercelBlobStorage() : new LocalDiskStorage()) },
  UploadsService,
  DistributionsService,
  PledgesService,
  PlacesService,
  BulkService,
  WorkspaceService,
  AssessmentsService,
  AssessmentRequestsService,
  EmergencyAdminService,
  ItemsAdminService,
  ClaimsService,
  AccountDeletionService,
  RegistryService,
  ExportsService,
  JobsService,
  RecordsService,
  RefreshService,
];
