import type { AccountStatus, AuditOutcome, RoleChangeRequestStatus } from '../enums';
import type { StaffPermission, StaffRole, UserRole } from '../roles';

export interface ApiErrorResponse {
  code: string;
  message: string;
  requestId: string;
  details?: unknown;
}

export type UserAuthProvider = 'LOCAL' | 'GOOGLE';

export interface UserProfileDto {
  id: string;
  email: string;
  displayName: string;
  roles: UserRole[];
  status: AccountStatus;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  authProvider?: UserAuthProvider;
  avatarUrl?: string | null;
  createdAt: string;
}

export interface UserAuthResponseDto {
  user: UserProfileDto;
  accessToken?: string;
  refreshToken?: string;
  expiresInSeconds: number;
  isNewUser?: boolean;
}

export interface RegisterResponseDto {
  user: UserProfileDto;
  message: string;
  verificationRequired: boolean;
  otpExpiresInSeconds: number;
  deliveryChannel: 'resend' | 'console' | 'memory';
}

export interface VerifyEmailResponseDto {
  message: string;
  user: UserProfileDto;
  accessToken?: string;
  refreshToken?: string;
  expiresInSeconds?: number;
}

export interface AuthProvidersDto {
  googleEnabled: boolean;
  googleClientId: string | null;
  googleMockAllowed: boolean;
  emailOtpEnabled: true;
  otpExpiresInSeconds: number;
  mailDriver: 'resend' | 'console' | 'memory';
}

export interface StaffProfileDto {
  id: string;
  email: string;
  displayName: string;
  roles: StaffRole[];
  permissions: StaffPermission[];
  status: AccountStatus;
  mfaEnabled: boolean;
  idleTimeoutSeconds: number;
  lastActivityAt: string;
}

export interface StaffLoginChallengeDto {
  mfaRequired: true;
  mfaSetupRequired: boolean;
  challengeToken: string;
  otpAuthUri?: string;
  manualSecret?: string;
}

export interface StaffAuthResponseDto {
  staff: StaffProfileDto;
  accessToken?: string;
  expiresInSeconds: number;
}

export interface RoleChangeRequestDto {
  id: string;
  targetStaffId: string;
  targetStaffEmail?: string;
  requestedByStaffId: string;
  approvedByStaffId: string | null;
  previousRoles: StaffRole[];
  requestedRoles: StaffRole[];
  reason: string;
  status: RoleChangeRequestStatus;
  decidedAt: string | null;
  createdAt: string;
}

export interface AuditLogDto {
  id: string;
  actorId: string | null;
  actorType: 'USER' | 'STAFF' | 'SYSTEM';
  actorRoles: string[];
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: AuditOutcome;
  reason: string | null;
  requestId: string;
  redactedChanges: Record<string, unknown> | null;
  createdAt: string;
}

export interface PaginatedResponseDto<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}
