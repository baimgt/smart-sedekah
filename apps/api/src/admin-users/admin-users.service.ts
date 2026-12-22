import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';
import {
  canApproveRoleChange,
  canRequestRoleChange,
  getPermissionsForStaffRoles,
  type CreateRoleChangeRequestInput,
  type DecideRoleChangeRequestInput,
  type PaginatedResponseDto,
  type RestoreUserInput,
  type RoleChangeRequestDto,
  type StaffProfileDto,
  type StaffRole,
  type SuspendUserInput,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import { AuditService } from '../audit/audit.service';
import {
  AuthToken,
  AuthTokenDocument,
  RoleChangeRequest,
  RoleChangeRequestDocument,
  StaffUser,
  StaffUserDocument,
  User,
  UserDocument,
} from '../database/schemas';

@Injectable()
export class AdminUsersService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(StaffUser.name)
    private readonly staffModel: Model<StaffUserDocument>,
    @InjectModel(AuthToken.name)
    private readonly authTokenModel: Model<AuthTokenDocument>,
    @InjectModel(RoleChangeRequest.name)
    private readonly roleRequestModel: Model<RoleChangeRequestDocument>,
    private readonly auditService: AuditService,
  ) {}

  async searchUsers(params: {
    q?: string;
    status?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResponseDto<UserProfileDto>> {
    const filter: FilterQuery<UserDocument> = {};
    if (params.status === 'ACTIVE' || params.status === 'SUSPENDED') {
      filter.status = params.status;
    }
    if (params.q && params.q.trim()) {
      const q = params.q.trim();
      const orClauses: FilterQuery<UserDocument>[] = [
        { emailNormalized: { $regex: q, $options: 'i' } },
        { displayName: { $regex: q, $options: 'i' } },
      ];
      if (Types.ObjectId.isValid(q)) {
        orClauses.push({ _id: new Types.ObjectId(q) });
      }
      filter.$or = orClauses;
    }

    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 20));
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      this.userModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      this.userModel.countDocuments(filter),
    ]);

    return {
      items: docs.map((u) => this.mapUser(u)),
      total,
      page,
      limit,
    };
  }

  async getUserById(userId: string): Promise<UserProfileDto> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Akun pengguna tidak ditemukan',
      });
    }
    const user = await this.userModel.findById(userId);
    if (!user) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Akun pengguna tidak ditemukan',
      });
    }
    return this.mapUser(user);
  }

  async suspendUser(
    userId: string,
    input: SuspendUserInput,
    actor: { id: string; roles: string[] },
    requestId: string,
  ): Promise<UserProfileDto> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Akun pengguna tidak ditemukan',
      });
    }
    const user = await this.userModel.findByIdAndUpdate(
      userId,
      {
        $set: { status: 'SUSPENDED', suspendedReason: input.reason },
        $inc: { sessionVersion: 1 },
      },
      { new: true },
    );
    if (!user) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Akun pengguna tidak ditemukan',
      });
    }

    await this.authTokenModel.updateMany(
      { subjectId: user._id, subjectType: 'USER', revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'ADMIN_USER_SUSPEND',
      resourceType: 'user',
      resourceId: String(user._id),
      outcome: 'SUCCESS',
      reason: input.reason,
      requestId,
      changes: {
        status: 'SUSPENDED',
        sessionsRevoked: true,
        newSessionVersion: user.sessionVersion,
      },
    });

    return this.mapUser(user);
  }

  async restoreUser(
    userId: string,
    input: RestoreUserInput,
    actor: { id: string; roles: string[] },
    requestId: string,
  ): Promise<UserProfileDto> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Akun pengguna tidak ditemukan',
      });
    }
    const user = await this.userModel.findByIdAndUpdate(
      userId,
      { $set: { status: 'ACTIVE', suspendedReason: null } },
      { new: true },
    );
    if (!user) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Akun pengguna tidak ditemukan',
      });
    }

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'ADMIN_USER_RESTORE',
      resourceType: 'user',
      resourceId: String(user._id),
      outcome: 'SUCCESS',
      reason: input.reason,
      requestId,
      changes: { status: 'ACTIVE' },
    });

    return this.mapUser(user);
  }

  async revokeUserSessions(
    userId: string,
    reason: string | undefined,
    actor: { id: string; roles: string[] },
    requestId: string,
  ): Promise<{ message: string; newSessionVersion: number }> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Akun pengguna tidak ditemukan',
      });
    }
    const user = await this.userModel.findByIdAndUpdate(
      userId,
      { $inc: { sessionVersion: 1 } },
      { new: true },
    );
    if (!user) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Akun pengguna tidak ditemukan',
      });
    }

    await this.authTokenModel.updateMany(
      { subjectId: user._id, subjectType: 'USER', revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'ADMIN_USER_REVOKE_SESSIONS',
      resourceType: 'user',
      resourceId: String(user._id),
      outcome: 'SUCCESS',
      reason: reason || 'Pencabutan sesi oleh Admin',
      requestId,
      changes: { newSessionVersion: user.sessionVersion },
    });

    return {
      message: 'Seluruh sesi pengguna berhasil dicabut.',
      newSessionVersion: user.sessionVersion,
    };
  }

  async listStaff(idleTimeoutSeconds: number): Promise<StaffProfileDto[]> {
    const docs = await this.staffModel.find().sort({ createdAt: 1 });
    return docs.map((s) => ({
      id: String(s._id),
      email: s.email,
      displayName: s.displayName,
      roles: s.roles,
      permissions: getPermissionsForStaffRoles(s.roles),
      status: s.status,
      mfaEnabled: s.mfaEnabled,
      idleTimeoutSeconds,
      lastActivityAt: new Date(s.lastActivityAt).toISOString(),
    }));
  }

  async listRoleChangeRequests(): Promise<RoleChangeRequestDto[]> {
    const docs = await this.roleRequestModel
      .find()
      .sort({ createdAt: -1 })
      .limit(100);
    const staffIds = Array.from(
      new Set(docs.map((d) => String(d.targetStaffId))),
    );
    const staffDocs = await this.staffModel
      .find({ _id: { $in: staffIds } })
      .select('_id email')
      .lean();
    const emailMap = new Map(staffDocs.map((s) => [String(s._id), s.email]));

    return docs.map((reqDoc) => ({
      id: String(reqDoc._id),
      targetStaffId: String(reqDoc.targetStaffId),
      targetStaffEmail: emailMap.get(String(reqDoc.targetStaffId)),
      requestedByStaffId: String(reqDoc.requestedByStaffId),
      approvedByStaffId: reqDoc.approvedByStaffId
        ? String(reqDoc.approvedByStaffId)
        : null,
      previousRoles: reqDoc.previousRoles,
      requestedRoles: reqDoc.requestedRoles,
      reason: reqDoc.reason,
      status: reqDoc.status,
      decidedAt: reqDoc.decidedAt
        ? new Date(reqDoc.decidedAt).toISOString()
        : null,
      createdAt: new Date(reqDoc.createdAt).toISOString(),
    }));
  }

  async createRoleChangeRequest(
    targetStaffId: string,
    input: CreateRoleChangeRequestInput,
    actor: { id: string; roles: string[] },
    requestId: string,
  ): Promise<RoleChangeRequestDto> {
    const check = canRequestRoleChange(
      actor.id,
      targetStaffId,
      actor.roles as StaffRole[],
    );
    if (!check.allowed) {
      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'STAFF_ROLE_CHANGE_REQUEST',
        resourceType: 'staff_user',
        resourceId: targetStaffId,
        outcome: 'DENIED',
        reason: check.reason,
        requestId,
      });
      throw new ForbiddenException({
        code: 'ROLE_CHANGE_REQUEST_FORBIDDEN',
        message: check.reason,
      });
    }

    if (!Types.ObjectId.isValid(targetStaffId)) {
      throw new NotFoundException({
        code: 'STAFF_NOT_FOUND',
        message: 'Akun staf target tidak ditemukan',
      });
    }
    const target = await this.staffModel.findById(targetStaffId);
    if (!target) {
      throw new NotFoundException({
        code: 'STAFF_NOT_FOUND',
        message: 'Akun staf target tidak ditemukan',
      });
    }

    const reqDoc = await this.roleRequestModel.create({
      targetStaffId: target._id,
      requestedByStaffId: new Types.ObjectId(actor.id),
      previousRoles: target.roles,
      requestedRoles: input.requestedRoles,
      reason: input.reason,
      status: 'PENDING',
    });

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'STAFF_ROLE_CHANGE_REQUESTED',
      resourceType: 'role_change_request',
      resourceId: String(reqDoc._id),
      outcome: 'SUCCESS',
      reason: input.reason,
      requestId,
      changes: {
        targetStaffId: String(target._id),
        previousRoles: target.roles,
        requestedRoles: input.requestedRoles,
      },
    });

    return {
      id: String(reqDoc._id),
      targetStaffId: String(reqDoc.targetStaffId),
      targetStaffEmail: target.email,
      requestedByStaffId: String(reqDoc.requestedByStaffId),
      approvedByStaffId: null,
      previousRoles: reqDoc.previousRoles,
      requestedRoles: reqDoc.requestedRoles,
      reason: reqDoc.reason,
      status: reqDoc.status,
      decidedAt: null,
      createdAt: new Date(reqDoc.createdAt).toISOString(),
    };
  }

  async decideRoleChangeRequest(
    requestIdParam: string,
    input: DecideRoleChangeRequestInput,
    actor: { id: string; roles: string[] },
    correlationId: string,
  ): Promise<RoleChangeRequestDto> {
    if (!Types.ObjectId.isValid(requestIdParam)) {
      throw new NotFoundException({
        code: 'ROLE_REQUEST_NOT_FOUND',
        message: 'Permintaan perubahan peran tidak ditemukan',
      });
    }

    const reqDoc = await this.roleRequestModel.findById(requestIdParam);
    if (!reqDoc) {
      throw new NotFoundException({
        code: 'ROLE_REQUEST_NOT_FOUND',
        message: 'Permintaan perubahan peran tidak ditemukan',
      });
    }
    if (reqDoc.status !== 'PENDING') {
      throw new ConflictException({
        code: 'ROLE_REQUEST_ALREADY_DECIDED',
        message: 'Permintaan perubahan peran sudah diputuskan sebelumnya',
      });
    }

    const check = canApproveRoleChange(
      String(reqDoc.requestedByStaffId),
      actor.id,
      String(reqDoc.targetStaffId),
      actor.roles as StaffRole[],
    );
    if (!check.allowed) {
      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'STAFF_ROLE_CHANGE_DECISION',
        resourceType: 'role_change_request',
        resourceId: String(reqDoc._id),
        outcome: 'DENIED',
        reason: check.reason,
        requestId: correlationId,
      });
      throw new ForbiddenException({
        code: 'DUAL_ADMIN_APPROVAL_REQUIRED',
        message: check.reason,
      });
    }

    const now = new Date();
    const nextStatus = input.action === 'APPROVE' ? 'APPROVED' : 'REJECTED';

    // Update atomik dengan filter status PENDING untuk mencegah balapan keputusan bersamaan
    const updatedReq = await this.roleRequestModel.findOneAndUpdate(
      { _id: reqDoc._id, status: 'PENDING' },
      {
        $set: {
          status: nextStatus,
          approvedByStaffId: new Types.ObjectId(actor.id),
          decisionNote: input.note ?? null,
          decidedAt: now,
        },
      },
      { new: true },
    );

    if (!updatedReq) {
      throw new ConflictException({
        code: 'ROLE_REQUEST_CONFLICT',
        message: 'Permintaan sudah diputuskan oleh Admin lain',
      });
    }

    let newSessionVersion: number | undefined;
    if (nextStatus === 'APPROVED') {
      const updatedTarget = await this.staffModel.findByIdAndUpdate(
        updatedReq.targetStaffId,
        {
          $set: { roles: updatedReq.requestedRoles },
          // Pencabutan sesi lama otomatis saat hak istimewa berubah (PRD 3.2 & A05)
          $inc: { sessionVersion: 1 },
        },
        { new: true },
      );
      if (!updatedTarget) {
        throw new BadRequestException({
          code: 'TARGET_STAFF_MISSING',
          message: 'Akun staf target tidak ditemukan',
        });
      }
      newSessionVersion = updatedTarget.sessionVersion;
    }

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action:
        nextStatus === 'APPROVED'
          ? 'STAFF_ROLE_CHANGE_APPROVED'
          : 'STAFF_ROLE_CHANGE_REJECTED',
      resourceType: 'role_change_request',
      resourceId: String(updatedReq._id),
      outcome: 'SUCCESS',
      reason: input.note || updatedReq.reason,
      requestId: correlationId,
      changes: {
        targetStaffId: String(updatedReq.targetStaffId),
        previousRoles: updatedReq.previousRoles,
        requestedRoles: updatedReq.requestedRoles,
        sessionsRevoked: nextStatus === 'APPROVED',
        ...(newSessionVersion !== undefined ? { newSessionVersion } : {}),
      },
    });

    return {
      id: String(updatedReq._id),
      targetStaffId: String(updatedReq.targetStaffId),
      requestedByStaffId: String(updatedReq.requestedByStaffId),
      approvedByStaffId: String(updatedReq.approvedByStaffId),
      previousRoles: updatedReq.previousRoles,
      requestedRoles: updatedReq.requestedRoles,
      reason: updatedReq.reason,
      status: updatedReq.status,
      decidedAt: updatedReq.decidedAt
        ? new Date(updatedReq.decidedAt).toISOString()
        : null,
      createdAt: new Date(updatedReq.createdAt).toISOString(),
    };
  }

  async revokeStaffSessions(
    targetStaffId: string,
    reason: string | undefined,
    actor: { id: string; roles: string[] },
    requestId: string,
  ): Promise<{ message: string; newSessionVersion: number }> {
    if (!Types.ObjectId.isValid(targetStaffId)) {
      throw new NotFoundException({
        code: 'STAFF_NOT_FOUND',
        message: 'Akun staf tidak ditemukan',
      });
    }
    const staff = await this.staffModel.findByIdAndUpdate(
      targetStaffId,
      { $inc: { sessionVersion: 1 } },
      { new: true },
    );
    if (!staff) {
      throw new NotFoundException({
        code: 'STAFF_NOT_FOUND',
        message: 'Akun staf tidak ditemukan',
      });
    }

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'ADMIN_STAFF_REVOKE_SESSIONS',
      resourceType: 'staff_user',
      resourceId: String(staff._id),
      outcome: 'SUCCESS',
      reason: reason || 'Pencabutan sesi staf oleh Admin',
      requestId,
      changes: { newSessionVersion: staff.sessionVersion },
    });

    return {
      message: 'Seluruh sesi staf berhasil dicabut.',
      newSessionVersion: staff.sessionVersion,
    };
  }

  private mapUser(user: UserDocument): UserProfileDto {
    return {
      id: String(user._id),
      email: user.email,
      displayName: user.displayName,
      roles: user.roles,
      status: user.status,
      emailVerified: Boolean(user.emailVerifiedAt),
      emailVerifiedAt: user.emailVerifiedAt
        ? new Date(user.emailVerifiedAt).toISOString()
        : null,
      createdAt: new Date(user.createdAt).toISOString(),
    };
  }
}
