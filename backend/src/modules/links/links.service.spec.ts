import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { ValidationDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { LinksService } from './links.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const CAMPAIGN = '22222222-2222-4222-8222-222222222222';

function setup() {
  const created: Array<{ code: string; targetUrl: string; utm: Record<string, string> }> = [];
  let collisions = 0;
  const prisma = {
    trackedLink: {
      create: jest.fn(async ({ data }: { data: (typeof created)[number] }) => {
        if (collisions > 0) {
          collisions -= 1;
          throw new Prisma.PrismaClientKnownRequestError('dup', {
            code: 'P2002',
            clientVersion: 'test',
          });
        }
        created.push(data);
        return { id: `id-${created.length}`, code: data.code };
      }),
    },
    campaign: { findFirst: jest.fn(async () => ({ name: 'Diwali Mega Sale' })) },
  };
  const config = { get: () => 'https://qr.test/l/' } as unknown as ConfigService;
  const service = new LinksService(prisma as unknown as PrismaService, config);
  return { service, prisma, created, collide: (n: number) => (collisions = n) };
}

describe('LinksService', () => {
  it('creates a link with merged UTM and a short URL', async () => {
    const { service, created } = setup();
    const link = await service.createTrackedLink('https://shop.example.com/p?utm_source=ig', {
      organizationId: ORG,
      campaignId: CAMPAIGN,
      utm: { content: 'hero' },
    });
    expect(link.shortUrl).toBe(`https://qr.test/l/${link.code}`);
    const target = new URL(created[0].targetUrl);
    expect(target.searchParams.get('utm_source')).toBe('ig');
    expect(target.searchParams.get('utm_medium')).toBe('whatsapp');
    expect(target.searchParams.get('utm_campaign')).toBe('diwali-mega-sale');
    expect(created[0].utm.utm_content).toBe('hero');
  });

  it('retries code collisions and gives up after a bounded number of attempts', async () => {
    const { service, collide, prisma } = setup();
    collide(2);
    await expect(
      service.createTrackedLink('https://a.example.com', { organizationId: ORG }),
    ).resolves.toMatchObject({ id: 'id-1' });
    expect(prisma.trackedLink.create).toHaveBeenCalledTimes(3);
    collide(10);
    await expect(
      service.createTrackedLink('https://a.example.com', { organizationId: ORG }),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  });

  it('rejects private targets as validation errors', async () => {
    const { service } = setup();
    await expect(
      service.createTrackedLink('http://192.168.1.1/admin', { organizationId: ORG }),
    ).rejects.toBeInstanceOf(ValidationDomainError);
  });

  it('caches campaign slugs per organization and campaign', async () => {
    const { service, prisma } = setup();
    await service.createTrackedLink('https://a.example.com', {
      organizationId: ORG,
      campaignId: CAMPAIGN,
    });
    await service.createTrackedLink('https://b.example.com', {
      organizationId: ORG,
      campaignId: CAMPAIGN,
    });
    expect(prisma.campaign.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.campaign.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: CAMPAIGN, organizationId: ORG } }),
    );
  });

  describe('rewriteText', () => {
    it('rewrites each distinct URL once and keeps punctuation', async () => {
      const { service, created } = setup();
      const out = await service.rewriteText(
        'Sale: https://a.example.com/x. Again https://a.example.com/x, or (https://b.example.com)!',
        { organizationId: ORG },
      );
      expect(created).toHaveLength(2);
      const short = out.match(/https:\/\/qr\.test\/l\/[A-Za-z0-9]{8}/g) ?? [];
      expect(short).toHaveLength(3);
      expect(new Set(short).size).toBe(2);
      expect(out).toMatch(/^Sale: https:\/\/qr\.test\/l\/\w{8}\. Again /);
      expect(out.endsWith(')!')).toBe(true);
    });

    it('leaves short links, placeholders and unsafe URLs untouched', async () => {
      const { service, created } = setup();
      const text =
        'Mine https://qr.test/l/AbCdEf12 order https://x.example.com/o/{{1}} local http://localhost/a';
      expect(await service.rewriteText(text, { organizationId: ORG })).toBe(text);
      expect(created).toHaveLength(0);
    });

    it('returns text without URLs unchanged', async () => {
      const { service } = setup();
      expect(await service.rewriteText('Hello there', { organizationId: ORG })).toBe('Hello there');
      expect(await service.rewriteText('', { organizationId: ORG })).toBe('');
    });
  });
});
