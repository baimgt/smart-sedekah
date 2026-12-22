export const USER_ROLES = ['DONOR', 'CAMPAIGNER'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const STAFF_ROLES = [
  'VERIFIER',
  'ADMIN',
  'FINANCE_MAKER',
  'FINANCE_APPROVER',
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const STAFF_PERMISSIONS = [
  'queue:read',
  'queue:claim',
  'documents:preview',
  'verification:recommend',
  'campaigns:decide',
  'campaigns:pause',
  'users:read',
  'users:suspend',
  'users:revoke_sessions',
  'staff:read',
  'staff:request_role_change',
  'staff:approve_role_change',
  'staff:revoke_sessions',
  'audit:read',
  'transactions:read',
  'transactions:reconcile',
  'payouts:read',
  'payouts:create',
  'payouts:approve',
  'payouts:record_transfer',
  'reports:read',
  'reports:approve_public',
  'system:read',
  'system:controls',
] as const;
export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];

/**
 * Matriks pemisahan wewenang (PRD 3.2 & A05):
 * - VERIFIER memeriksa berkas & memberi rekomendasi; tidak bisa ubah peran atau cairkan dana.
 * - ADMIN memutuskan publikasi & mengelola akun; TIDAK otomatis memiliki hak pencairan dana.
 * - FINANCE_MAKER menyiapkan & mencatat transfer; tidak bisa menyetujui pencairan.
 * - FINANCE_APPROVER menyetujui pelepasan dana secara terpisah dari pembuat.
 */
export const STAFF_ROLE_PERMISSIONS: Record<
  StaffRole,
  readonly StaffPermission[]
> = {
  VERIFIER: [
    'queue:read',
    'queue:claim',
    'documents:preview',
    'verification:recommend',
  ],
  ADMIN: [
    'queue:read',
    'documents:preview',
    'campaigns:decide',
    'campaigns:pause',
    'users:read',
    'users:suspend',
    'users:revoke_sessions',
    'staff:read',
    'staff:request_role_change',
    'staff:approve_role_change',
    'staff:revoke_sessions',
    'audit:read',
    'reports:read',
    'reports:approve_public',
    'system:read',
    'system:controls',
  ],
  FINANCE_MAKER: [
    'transactions:read',
    'transactions:reconcile',
    'payouts:read',
    'payouts:create',
    'payouts:record_transfer',
    'reports:read',
    'system:read',
  ],
  FINANCE_APPROVER: [
    'transactions:read',
    'payouts:read',
    'payouts:approve',
    'reports:read',
    'system:read',
  ],
};

export function getPermissionsForStaffRoles(
  roles: readonly StaffRole[],
): StaffPermission[] {
  const perms = new Set<StaffPermission>();
  for (const role of roles) {
    const granted = STAFF_ROLE_PERMISSIONS[role];
    if (granted) {
      for (const perm of granted) {
        perms.add(perm);
      }
    }
  }
  return Array.from(perms);
}

export function hasStaffPermission(
  roles: readonly StaffRole[],
  permission: StaffPermission,
): boolean {
  return roles.some((role) =>
    STAFF_ROLE_PERMISSIONS[role]?.includes(permission),
  );
}

export function canRequestRoleChange(
  requesterStaffId: string,
  targetStaffId: string,
  requesterRoles: readonly StaffRole[],
): { allowed: boolean; reason?: string } {
  if (!hasStaffPermission(requesterRoles, 'staff:request_role_change')) {
    return { allowed: false, reason: 'Peran tidak memiliki izin mengajukan perubahan peran' };
  }
  if (requesterStaffId === targetStaffId) {
    return { allowed: false, reason: 'Staf dilarang mengubah perannya sendiri' };
  }
  return { allowed: true };
}

export function canApproveRoleChange(
  requesterStaffId: string,
  approverStaffId: string,
  targetStaffId: string,
  approverRoles: readonly StaffRole[],
): { allowed: boolean; reason?: string } {
  if (!hasStaffPermission(approverRoles, 'staff:approve_role_change')) {
    return { allowed: false, reason: 'Peran tidak memiliki izin menyetujui perubahan peran' };
  }
  if (approverStaffId === requesterStaffId) {
    return { allowed: false, reason: 'Perubahan hak istimewa wajib disetujui Admin kedua yang berbeda' };
  }
  if (approverStaffId === targetStaffId) {
    return { allowed: false, reason: 'Target staf tidak dapat menyetujui perubahan perannya sendiri' };
  }
  return { allowed: true };
}

export function canApprovePayout(
  createdByStaffId: string,
  approverStaffId: string,
  approverRoles: readonly StaffRole[],
): { allowed: boolean; reason?: string } {
  if (!hasStaffPermission(approverRoles, 'payouts:approve')) {
    return { allowed: false, reason: 'Peran tidak memiliki izin Penyetuju Keuangan' };
  }
  if (createdByStaffId === approverStaffId) {
    return { allowed: false, reason: 'Pembuat permintaan pencairan tidak boleh menyetujuinya sendiri' };
  }
  return { allowed: true };
}

export function canDecideCampaign(
  ownerEmailNormalized: string,
  staffEmailNormalized: string,
  staffRoles: readonly StaffRole[],
): { allowed: boolean; reason?: string } {
  if (!hasStaffPermission(staffRoles, 'campaigns:decide')) {
    return { allowed: false, reason: 'Peran tidak memiliki izin memutuskan publikasi kampanye' };
  }
  if (
    ownerEmailNormalized.trim().toLowerCase() ===
    staffEmailNormalized.trim().toLowerCase()
  ) {
    return { allowed: false, reason: 'Staf dilarang menyetujui atau memutuskan kampanyenya sendiri' };
  }
  return { allowed: true };
}

export function canRecommendCampaign(
  ownerEmailNormalized: string,
  staffEmailNormalized: string,
  staffRoles: readonly StaffRole[],
): { allowed: boolean; reason?: string } {
  if (!hasStaffPermission(staffRoles, 'verification:recommend')) {
    return { allowed: false, reason: 'Peran tidak memiliki izin mengirim rekomendasi verifikasi' };
  }
  if (
    ownerEmailNormalized.trim().toLowerCase() ===
    staffEmailNormalized.trim().toLowerCase()
  ) {
    return { allowed: false, reason: 'Verifikator dilarang memverifikasi kampanyenya sendiri' };
  }
  return { allowed: true };
}
