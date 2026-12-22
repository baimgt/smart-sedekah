import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model } from 'mongoose';
import type { AuditLogDto, AuditOutcome, PaginatedResponseDto } from '@smart-sedekah/shared';
import { AuditLog, AuditLogDocument } from '../database/schemas';
import { redactSensitiveData } from '../common/redaction.util';

export interface RecordAuditInput {
  actorId: string | null;
  actorType: 'USER' | 'STAFF' | 'SYSTEM';
  actorRoles?: string[];
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: AuditOutcome;
  reason?: string | null;
  requestId: string;
  changes?: Record<string, unknown> | null;
}

export interface QueryAuditInput {
  actorId?: string;
  action?: string;
  resourceType?: string;
  resourceId?: string;
  outcome?: AuditOutcome;
  requestId?: string;
  page?: number;
  limit?: number;
}

@Injectable()
export class AuditService {
  constructor(
    @InjectModel(AuditLog.name)
    private readonly auditModel: Model<AuditLogDocument>,
  ) {}

  async record(input: RecordAuditInput): Promise<void> {
    const sanitizedReason =
      typeof input.reason === 'string'
        ? (redactSensitiveData(input.reason) as string)
        : null;
    const redactedChanges = input.changes
      ? (redactSensitiveData(input.changes) as Record<string, unknown>)
      : null;

    await this.auditModel.create({
      actorId: input.actorId,
      actorType: input.actorType,
      actorRoles: input.actorRoles ?? [],
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      outcome: input.outcome,
      reason: sanitizedReason,
      requestId: input.requestId || 'unknown',
      redactedChanges,
    });
  }

  async query(input: QueryAuditInput): Promise<PaginatedResponseDto<AuditLogDto>> {
    const filter: FilterQuery<AuditLogDocument> = {};
    if (input.actorId) filter.actorId = input.actorId;
    if (input.action) filter.action = { $regex: input.action, $options: 'i' };
    if (input.resourceType) filter.resourceType = input.resourceType;
    if (input.resourceId) filter.resourceId = input.resourceId;
    if (input.outcome) filter.outcome = input.outcome;
    if (input.requestId) filter.requestId = input.requestId;

    const page = Math.max(1, input.page ?? 1);
    const limit = Math.min(100, Math.max(1, input.limit ?? 25));
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      this.auditModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.auditModel.countDocuments(filter),
    ]);

    return {
      items: docs.map((doc) => ({
        id: String(doc._id),
        actorId: doc.actorId ?? null,
        actorType: doc.actorType,
        actorRoles: doc.actorRoles ?? [],
        action: doc.action,
        resourceType: doc.resourceType,
        resourceId: doc.resourceId ?? null,
        outcome: doc.outcome,
        reason: doc.reason ?? null,
        requestId: doc.requestId,
        redactedChanges: doc.redactedChanges ?? null,
        createdAt: new Date(doc.createdAt).toISOString(),
      })),
      total,
      page,
      limit,
    };
  }
}
