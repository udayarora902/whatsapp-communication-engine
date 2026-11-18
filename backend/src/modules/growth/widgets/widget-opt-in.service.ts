import { Injectable } from '@nestjs/common';
import { ChatWidget } from '@prisma/client';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { EVENTS } from '../../../common/events/event-names';
import {
  ForbiddenDomainError,
  RateLimitedDomainError,
  ValidationDomainError,
} from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { runWithTenant } from '../../../infra/tenancy/tenant-context';
import { ConsentService } from '../../contacts/consent.service';
import { tryNormalizeContactPhone } from '../../contacts/contact-phone';
import { ContactsService } from '../../contacts/contacts.service';
import { TagsService } from '../../contacts/tags.service';
import { GrowthSupportService } from '../common/growth-support.service';
import { originMatches } from '../common/origin-match';
import { WidgetOptInDto } from '../dto/widgets.dto';
import { GROWTH_EVENTS, GROWTH_SOURCES } from '../growth.constants';
import { resolveWidgetSettings } from './widget-settings';
import { WidgetsService } from './widgets.service';

export const OPT_IN_LIMIT_PER_IP = 10;
export const OPT_IN_LIMIT_PER_KEY = 300;
const WINDOW_SECONDS = 60;

export interface OptInRequestMeta {
  origin: string | undefined;
  ip: string | undefined;
  userAgent: string | undefined;
}

@Injectable()
export class WidgetOptInService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly widgets: WidgetsService,
    private readonly support: GrowthSupportService,
    private readonly contacts: ContactsService,
    private readonly consent: ConsentService,
    private readonly tags: TagsService,
    private readonly events: DomainEventPublisher,
  ) {}

  async optIn(
    publicKey: string,
    dto: WidgetOptInDto,
    meta: OptInRequestMeta,
  ): Promise<{ ok: true }> {
    const widget = await this.widgets.findActiveByKey(publicKey);
    if (!originMatches(meta.origin, widget.allowedOrigins)) {
      throw new ForbiddenDomainError('Origin is not allowed for this widget');
    }
    const ipHash = this.support.hashIp(meta.ip);
    const [ipOk, keyOk] = await Promise.all([
      this.support.consume(`optin-ip:${publicKey}:${ipHash}`, OPT_IN_LIMIT_PER_IP, WINDOW_SECONDS),
      this.support.consume(`optin-key:${publicKey}`, OPT_IN_LIMIT_PER_KEY, WINDOW_SECONDS),
    ]);
    if (!ipOk || !keyOk) {
      throw new RateLimitedDomainError();
    }
    const settings = resolveWidgetSettings(widget.settings);
    if (!settings.optInForm.enabled) {
      throw new ForbiddenDomainError('Opt-in is not enabled for this widget');
    }
    await runWithTenant(widget.organizationId, () =>
      this.record(widget, dto, {
        origin: meta.origin as string,
        consentText: settings.optInForm.consentText,
        ipHash,
        userAgent: (meta.userAgent ?? '').slice(0, 300),
        tagNames: settings.tagNames,
      }),
    );
    return { ok: true };
  }

  private async record(
    widget: ChatWidget,
    dto: WidgetOptInDto,
    context: {
      origin: string;
      consentText: string;
      ipHash: string;
      userAgent: string;
      tagNames: string[];
    },
  ): Promise<void> {
    const organizationId = widget.organizationId;
    const country = await this.contacts.organizationCountry(organizationId);
    const phone = tryNormalizeContactPhone(dto.phone, country);
    if (!phone) {
      throw new ValidationDomainError('Invalid phone number', { field: 'phone' });
    }
    const name = dto.name?.trim() || undefined;
    const email = dto.email?.trim().toLowerCase() || undefined;
    const existing = await this.prisma.contact.findUnique({
      where: { organizationId_phoneE164: { organizationId, phoneE164: phone } },
      select: { id: true, fullName: true, email: true, deletedAt: true },
    });
    let contactId: string;
    if (existing) {
      contactId = existing.id;
      await this.fillMissingFields(organizationId, existing, name, email);
    } else {
      // findOrCreateByPhone emits CONTACT_CREATED for the new row.
      const created = await this.contacts.findOrCreateByPhone(organizationId, phone, {
        fullName: name,
        email,
        source: GROWTH_SOURCES.WIDGET,
      });
      contactId = created.id;
    }
    await this.consent.optIn(organizationId, contactId, {
      source: GROWTH_SOURCES.WIDGET,
      evidence: {
        widgetId: widget.id,
        origin: context.origin,
        consentText: context.consentText,
        ipHash: context.ipHash,
        userAgent: context.userAgent,
        at: new Date().toISOString(),
      },
    });
    for (const tagName of context.tagNames) {
      await this.tags.addTagByName(organizationId, contactId, tagName);
    }
    this.events.publish(GROWTH_EVENTS.WIDGET_OPT_IN, organizationId, {
      widgetId: widget.id,
      contactId,
    });
  }

  // Existing values are never overwritten from an anonymous web form; only blanks are filled.
  private async fillMissingFields(
    organizationId: string,
    existing: { id: string; fullName: string | null; email: string | null; deletedAt: Date | null },
    name: string | undefined,
    email: string | undefined,
  ): Promise<void> {
    const data: { fullName?: string; email?: string; deletedAt?: null } = {};
    if (name && !existing.fullName) data.fullName = name;
    if (email && !existing.email) data.email = email;
    if (existing.deletedAt) data.deletedAt = null;
    const changedFields = Object.keys(data);
    if (changedFields.length === 0) {
      return;
    }
    await this.prisma.contact.updateMany({ where: { id: existing.id, organizationId }, data });
    this.events.publish(EVENTS.CONTACT_UPDATED, organizationId, {
      contactId: existing.id,
      changedFields,
    });
  }
}
