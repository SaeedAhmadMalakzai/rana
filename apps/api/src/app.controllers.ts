import type { Type } from '@nestjs/common';
import { AssessmentRequestsController } from './assessments/assessment-requests.controller';
import { AssessmentsController } from './assessments/assessments.controller';
import { AuthController, MeController, NotificationsController, OrgTeamController } from './auth/auth.controller';
import {
  ClaimsController,
  EmergencyAdminController,
  HazardFeedController,
  ItemChangesController,
  ItemsAdminController,
  OrganisationAdminController,
  RegistryController,
} from './coordination/coordination.controller';
import { EmergenciesController } from './emergencies/emergencies.controller';
import { ExportsController } from './exports/exports.controller';
import { BulkController } from './ledger/bulk.controller';
import { DistributionsController, VerificationController } from './ledger/distributions.controller';
import { PlacesController, PledgesController } from './ledger/pledges.controller';
import { ReferenceController } from './public/reference.controller';
import { RecordsController } from './records/records.controller';
import { RefreshController } from './refresh/refresh.controller';
import { UploadsController } from './uploads/uploads.controller';
import { SyncController, WorkspaceController } from './workspace/workspace.controller';
import { AccountDeletionController, DeletionRequestsAdminController } from './me/account-deletion.controller';

/** Every controller of the API (the OpenAPI document is built from this list). */
export const CONTROLLERS: Type<unknown>[] = [
  ReferenceController,
  RecordsController,
  RefreshController,
  EmergenciesController,
  ExportsController,
  AuthController,
  MeController,
  NotificationsController,
  OrgTeamController,
  WorkspaceController,
  SyncController,
  UploadsController,
  PledgesController,
  PlacesController,
  BulkController,
  DistributionsController,
  AssessmentsController,
  AssessmentRequestsController,
  VerificationController,
  EmergencyAdminController,
  HazardFeedController,
  ItemsAdminController,
  ItemChangesController,
  RegistryController,
  OrganisationAdminController,
  ClaimsController,
  AccountDeletionController,
  DeletionRequestsAdminController,
];
