import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { API_PREFIX_EXCLUDES } from '../../src/infra/observability/global-prefix';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';
import { PrismaService } from '../../src/infra/prisma/prisma.service';
import { RedisService } from '../../src/infra/redis/redis.service';

export interface TestTenant {
  userId: string;
  organizationId: string;
  accessToken: string;
  refreshToken: string;
  headers: Record<string, string>;
}

export class TestApp {
  app!: INestApplication;
  prisma!: PrismaService;
  redis!: RedisService;

  async init(customize?: (builder: TestingModuleBuilder) => TestingModuleBuilder): Promise<this> {
    let builder = Test.createTestingModule({ imports: [AppModule] });
    if (customize) {
      builder = customize(builder);
    }
    const moduleRef = await builder.compile();
    this.app = moduleRef.createNestApplication({ rawBody: true, logger: false });
    this.app.setGlobalPrefix('api', { exclude: API_PREFIX_EXCLUDES });
    this.app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    this.app.useGlobalFilters(new HttpExceptionFilter());
    await this.app.init();
    this.prisma = this.app.get(PrismaService);
    this.redis = this.app.get(RedisService);
    return this;
  }

  http(): ReturnType<typeof request> {
    return request(this.app.getHttpServer());
  }

  async resetDatabase(): Promise<void> {
    const tables = await this.prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    const names = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
    if (names.length > 0) {
      await this.prisma.$executeRawUnsafe(`TRUNCATE TABLE ${names} RESTART IDENTITY CASCADE`);
    }
    await this.redis.deleteByPattern(`${this.redis.keyPrefix}:*`);
  }

  async createTenant(overrides: { email?: string; organizationName?: string } = {}): Promise<TestTenant> {
    const email = overrides.email ?? `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
    const res = await this.http()
      .post('/api/v1/auth/register')
      .send({
        email,
        password: 'super-secret-password-1',
        fullName: 'Test User',
        organizationName: overrides.organizationName ?? 'Test Org',
      })
      .expect(201);
    const body = res.body as {
      user: { id: string };
      organization: { id: string };
      tokens: { accessToken: string; refreshToken: string };
    };
    return {
      userId: body.user.id,
      organizationId: body.organization.id,
      accessToken: body.tokens.accessToken,
      refreshToken: body.tokens.refreshToken,
      headers: {
        authorization: `Bearer ${body.tokens.accessToken}`,
        'x-organization-id': body.organization.id,
      },
    };
  }

  async createMockChannel(organizationId: string): Promise<{ id: string }> {
    return this.prisma.channel.create({
      data: {
        organizationId,
        type: 'WHATSAPP',
        provider: 'MOCK',
        name: 'Mock WhatsApp',
        status: 'CONNECTED',
        externalId: `mock-${organizationId}`,
        capabilities: { text: true, template: true, media: true, interactive: true },
      },
      select: { id: true },
    });
  }

  async close(): Promise<void> {
    await this.app.close();
  }
}
