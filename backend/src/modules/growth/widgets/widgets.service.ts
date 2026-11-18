import { Injectable } from '@nestjs/common';
import { ChatWidget, Prisma } from '@prisma/client';
import { NotFoundDomainError } from '../../../common/errors/domain.errors';
import { paginate, Paginated, PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { GrowthSupportService } from '../common/growth-support.service';
import { normalizeAllowedOrigin } from '../common/origin-match';
import { generatePublicKey, PUBLIC_KEY_LENGTH } from '../common/random-codes';
import { appendReferenceToken, buildWaMeUrl, widgetReferenceCode } from '../common/reference-token';
import { CreateWidgetDto, UpdateWidgetDto } from '../dto/widgets.dto';
import { buildWidgetScript } from './widget-script';
import {
  PublicWidgetConfig,
  resolveWidgetSettings,
  toPublicConfig,
  WidgetSettings,
} from './widget-settings';

const KEY_ATTEMPTS = 5;
const PUBLIC_KEY_FORMAT = new RegExp(`^[A-Za-z0-9]{${PUBLIC_KEY_LENGTH}}$`);

export type WidgetView = Omit<ChatWidget, 'settings'> & {
  settings: WidgetSettings;
  scriptUrl: string;
};

@Injectable()
export class WidgetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: GrowthSupportService,
  ) {}

  async create(organizationId: string, dto: CreateWidgetDto): Promise<WidgetView> {
    await this.support.requirePhoneDigits(organizationId, dto.channelId);
    const settings = resolveWidgetSettings({}, dto.settings ?? {});
    for (let attempt = 1; ; attempt += 1) {
      try {
        const widget = await this.prisma.chatWidget.create({
          data: {
            organizationId,
            channelId: dto.channelId,
            name: dto.name,
            publicKey: generatePublicKey(),
            allowedOrigins: this.cleanOrigins(dto.allowedOrigins),
            settings: settings as unknown as Prisma.InputJsonValue,
            isActive: dto.isActive ?? true,
          },
        });
        return this.present(widget);
      } catch (error) {
        const duplicate =
          error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
        if (!duplicate || attempt >= KEY_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  async list(organizationId: string, query: PaginationQueryDto): Promise<Paginated<WidgetView>> {
    const where = { organizationId };
    const [items, total] = await Promise.all([
      this.prisma.chatWidget.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.chatWidget.count({ where }),
    ]);
    return paginate(
      items.map((w) => this.present(w)),
      total,
      query,
    );
  }

  async get(organizationId: string, id: string): Promise<WidgetView> {
    return this.present(await this.require(organizationId, id));
  }

  async update(organizationId: string, id: string, dto: UpdateWidgetDto): Promise<WidgetView> {
    const current = await this.require(organizationId, id);
    if (dto.channelId && dto.channelId !== current.channelId) {
      await this.support.requirePhoneDigits(organizationId, dto.channelId);
    }
    const settings = dto.settings
      ? resolveWidgetSettings(current.settings, dto.settings)
      : undefined;
    await this.prisma.chatWidget.updateMany({
      where: { id, organizationId },
      data: {
        name: dto.name,
        channelId: dto.channelId,
        allowedOrigins: dto.allowedOrigins ? this.cleanOrigins(dto.allowedOrigins) : undefined,
        settings: settings ? (settings as unknown as Prisma.InputJsonValue) : undefined,
        isActive: dto.isActive,
      },
    });
    return this.get(organizationId, id);
  }

  async remove(organizationId: string, id: string): Promise<void> {
    const result = await this.prisma.chatWidget.deleteMany({ where: { id, organizationId } });
    if (result.count === 0) {
      throw new NotFoundDomainError('Widget', id);
    }
  }

  async embed(organizationId: string, id: string): Promise<{ scriptUrl: string; html: string }> {
    const widget = await this.require(organizationId, id);
    const scriptUrl = this.support.widgetScriptUrl(widget.publicKey);
    const src = scriptUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return { scriptUrl, html: `<script src="${src}" async defer></script>` };
  }

  // Public lookups: malformed, unknown and inactive keys are indistinguishable.
  async findActiveByKey(publicKey: string): Promise<ChatWidget> {
    if (!PUBLIC_KEY_FORMAT.test(publicKey)) {
      throw new NotFoundDomainError('Widget');
    }
    const widget = await this.prisma.chatWidget.findFirst({ where: { publicKey, isActive: true } });
    if (!widget) {
      throw new NotFoundDomainError('Widget');
    }
    return widget;
  }

  async publicConfig(widget: ChatWidget): Promise<PublicWidgetConfig> {
    const digits = await this.support.findPhoneDigits(widget.organizationId, widget.channelId);
    if (!digits) {
      throw new NotFoundDomainError('Widget');
    }
    const settings = resolveWidgetSettings(widget.settings);
    const text = appendReferenceToken(
      settings.prefilledText,
      widgetReferenceCode(widget.publicKey),
    );
    return toPublicConfig(
      settings,
      buildWaMeUrl(digits, text),
      this.support.optInUrl(widget.publicKey),
    );
  }

  async script(publicKey: string): Promise<string> {
    const widget = await this.findActiveByKey(publicKey);
    return buildWidgetScript(await this.publicConfig(widget));
  }

  private async require(organizationId: string, id: string): Promise<ChatWidget> {
    const widget = await this.prisma.chatWidget.findFirst({ where: { id, organizationId } });
    if (!widget) {
      throw new NotFoundDomainError('Widget', id);
    }
    return widget;
  }

  private present(widget: ChatWidget): WidgetView {
    return {
      ...widget,
      settings: resolveWidgetSettings(widget.settings),
      scriptUrl: this.support.widgetScriptUrl(widget.publicKey),
    };
  }

  private cleanOrigins(origins: string[]): string[] {
    return [...new Set(origins.map(normalizeAllowedOrigin))];
  }
}
