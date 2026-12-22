import { SetMetadata } from '@nestjs/common';
import type { StaffPermission } from '@smart-sedekah/shared';

export const STAFF_PERMISSION_METADATA_KEY = 'smart_sedekah_staff_permission';

export const RequireStaffPermission = (permission: StaffPermission) =>
  SetMetadata(STAFF_PERMISSION_METADATA_KEY, permission);
