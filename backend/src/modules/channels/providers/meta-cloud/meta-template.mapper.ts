import { TemplateCategory, TemplateStatus } from '@prisma/client';
import { ProviderTemplate } from '../provider.interface';

export interface TemplateRecord {
  id?: string;
  name?: string;
  language?: string;
  category?: string;
  status?: string;
  components?: unknown[];
  rejected_reason?: string;
  quality_score?: { score?: string };
}

const TEMPLATE_STATUS: Record<string, TemplateStatus> = {
  APPROVED: TemplateStatus.APPROVED,
  PENDING: TemplateStatus.PENDING,
  REJECTED: TemplateStatus.REJECTED,
  PAUSED: TemplateStatus.PAUSED,
  DISABLED: TemplateStatus.DISABLED,
  IN_APPEAL: TemplateStatus.PENDING,
  PENDING_DELETION: TemplateStatus.DISABLED,
  DELETED: TemplateStatus.DISABLED,
};

export function mapMetaTemplateStatus(value: string | undefined): TemplateStatus {
  return TEMPLATE_STATUS[value ?? ''] ?? TemplateStatus.PENDING;
}

export function mapMetaCategory(value: string | undefined): TemplateCategory | undefined {
  if (value === 'MARKETING' || value === 'UTILITY' || value === 'AUTHENTICATION') {
    return value;
  }
  return undefined;
}

export function mapMetaTemplate(t: TemplateRecord): ProviderTemplate | null {
  if (!t.name || !t.language) {
    return null;
  }
  return {
    externalId: t.id,
    name: t.name,
    language: t.language,
    category: mapMetaCategory(t.category) ?? TemplateCategory.UTILITY,
    status: mapMetaTemplateStatus(t.status),
    components: Array.isArray(t.components) ? t.components : [],
    rejectionReason:
      t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : undefined,
    qualityScore: t.quality_score?.score,
  };
}
