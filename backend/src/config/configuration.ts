export interface AppConfig {
  env: 'development' | 'test' | 'production';
  port: number;
  appUrl: string;
  apiPrefix: string;
  logLevel: string;
  database: { url: string };
  redis: { url: string; keyPrefix: string };
  auth: {
    accessSecret: string;
    refreshSecret: string;
    accessTtlSeconds: number;
    refreshTtlSeconds: number;
    googleClientId?: string;
    googleClientSecret?: string;
  };
  encryptionKey: string;
  meta: {
    appId?: string;
    appSecret?: string;
    webhookVerifyToken: string;
    graphApiVersion: string;
  };
  storage: {
    driver: 'local' | 's3';
    localPath: string;
    s3: {
      endpoint?: string;
      bucket?: string;
      region?: string;
      accessKey?: string;
      secretKey?: string;
    };
  };
  ai: {
    defaultProvider: string;
    anthropicApiKey?: string;
    openaiApiKey?: string;
    geminiApiKey?: string;
    embeddingsProvider: string;
    vectorStore: 'pgarray' | 'pgvector';
    ocrEnabled: boolean;
  };
  worker: { concurrency: number };
  security: {
    mfaIssuer: string;
    maxFailedLogins: number;
    lockoutMinutes: number;
    rlsEnabled: boolean;
    exposeDevTokens: boolean;
    frontendUrl: string;
  };
  observability: {
    metricsEnabled: boolean;
    metricsToken?: string;
    otelEnabled: boolean;
    otelEndpoint?: string;
    serviceName: string;
    requestTimeoutMs: number;
  };
  retention: {
    messagesDays: number;
    auditLogsDays: number;
    webhookDeliveriesDays: number;
    integrationEventsDays: number;
    aiRunsDays: number;
  };
  integrations: {
    shopifyApiKey?: string;
    shopifyApiSecret?: string;
    smtpUrl?: string;
    evolutionBaseUrl?: string;
    evolutionApiKey?: string;
    evolutionEnabled: boolean;
    mockAutoStatus: boolean;
    metaEmbeddedSignupConfigId?: string;
  };
  billing: {
    trialEndBehavior: 'downgrade_free' | 'expire';
    pastDueGraceDays: number;
  };
  growth: {
    shortLinkBaseUrl: string;
    ipHashSalt: string;
    widgetScriptUrl: string;
  };
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return value === 'true' || value === '1';
}

function int(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optional(value: string | undefined): string | undefined {
  return value && value.length > 0 ? value : undefined;
}

export default (): AppConfig => ({
  env: (process.env.NODE_ENV as AppConfig['env']) ?? 'development',
  port: int(process.env.PORT, 3000),
  appUrl: process.env.APP_URL ?? 'http://localhost:3000',
  apiPrefix: process.env.API_PREFIX ?? 'api',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  database: { url: process.env.DATABASE_URL ?? '' },
  redis: {
    url: process.env.REDIS_URL ?? 'redis://localhost:6379',
    keyPrefix: process.env.REDIS_KEY_PREFIX ?? 'wce',
  },
  auth: {
    accessSecret: process.env.JWT_ACCESS_SECRET ?? '',
    refreshSecret: process.env.JWT_REFRESH_SECRET ?? '',
    accessTtlSeconds: int(process.env.JWT_ACCESS_TTL, 900),
    refreshTtlSeconds: int(process.env.JWT_REFRESH_TTL, 2592000),
    googleClientId: optional(process.env.GOOGLE_CLIENT_ID),
    googleClientSecret: optional(process.env.GOOGLE_CLIENT_SECRET),
  },
  encryptionKey: process.env.ENCRYPTION_KEY ?? '',
  meta: {
    appId: optional(process.env.META_APP_ID),
    appSecret: optional(process.env.META_APP_SECRET),
    webhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ?? 'change-me',
    graphApiVersion: process.env.META_GRAPH_API_VERSION ?? 'v21.0',
  },
  storage: {
    driver: (process.env.STORAGE_DRIVER as 'local' | 's3') ?? 'local',
    localPath: process.env.STORAGE_LOCAL_PATH ?? './storage',
    s3: {
      endpoint: optional(process.env.S3_ENDPOINT),
      bucket: optional(process.env.S3_BUCKET),
      region: optional(process.env.S3_REGION),
      accessKey: optional(process.env.S3_ACCESS_KEY),
      secretKey: optional(process.env.S3_SECRET_KEY),
    },
  },
  ai: {
    defaultProvider: process.env.AI_DEFAULT_PROVIDER ?? 'anthropic',
    anthropicApiKey: optional(process.env.ANTHROPIC_API_KEY),
    openaiApiKey: optional(process.env.OPENAI_API_KEY),
    geminiApiKey: optional(process.env.GEMINI_API_KEY),
    embeddingsProvider: process.env.EMBEDDINGS_PROVIDER ?? 'openai',
    vectorStore: (process.env.VECTOR_STORE as 'pgarray' | 'pgvector') ?? 'pgarray',
    // OCR for scanned PDFs through pdftoppm and tesseract on PATH. See docs/RUNBOOK.md.
    ocrEnabled: bool(process.env.OCR_ENABLED, false),
  },
  worker: { concurrency: int(process.env.WORKER_CONCURRENCY, 5) },
  security: {
    mfaIssuer: process.env.MFA_ISSUER ?? 'WhatsApp Communication Engine',
    maxFailedLogins: int(process.env.MAX_FAILED_LOGINS, 5),
    lockoutMinutes: int(process.env.LOCKOUT_MINUTES, 15),
    rlsEnabled: bool(process.env.RLS_ENABLED, false),
    exposeDevTokens: bool(process.env.EXPOSE_DEV_TOKENS, process.env.NODE_ENV !== 'production'),
    frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:3001',
  },
  observability: {
    metricsEnabled: bool(process.env.METRICS_ENABLED, true),
    metricsToken: optional(process.env.METRICS_TOKEN),
    otelEnabled: bool(process.env.OTEL_ENABLED, false),
    otelEndpoint: optional(process.env.OTEL_EXPORTER_OTLP_ENDPOINT),
    serviceName: process.env.OTEL_SERVICE_NAME ?? 'whatsapp-communication-engine-backend',
    requestTimeoutMs: int(process.env.REQUEST_TIMEOUT_MS, 30000),
  },
  retention: {
    messagesDays: int(process.env.RETENTION_MESSAGES_DAYS, 730),
    auditLogsDays: int(process.env.RETENTION_AUDIT_LOGS_DAYS, 365),
    webhookDeliveriesDays: int(process.env.RETENTION_WEBHOOK_DELIVERIES_DAYS, 30),
    integrationEventsDays: int(process.env.RETENTION_INTEGRATION_EVENTS_DAYS, 90),
    aiRunsDays: int(process.env.RETENTION_AI_RUNS_DAYS, 180),
  },
  integrations: {
    shopifyApiKey: optional(process.env.SHOPIFY_API_KEY),
    shopifyApiSecret: optional(process.env.SHOPIFY_API_SECRET),
    smtpUrl: optional(process.env.SMTP_URL),
    evolutionBaseUrl: optional(process.env.EVOLUTION_BASE_URL),
    evolutionApiKey: optional(process.env.EVOLUTION_API_KEY),
    evolutionEnabled: bool(process.env.EVOLUTION_ENABLED, false),
    mockAutoStatus: bool(process.env.MOCK_AUTO_STATUS, false),
    metaEmbeddedSignupConfigId: optional(process.env.META_EMBEDDED_SIGNUP_CONFIG_ID),
  },
  billing: {
    trialEndBehavior: process.env.TRIAL_END_BEHAVIOR === 'expire' ? 'expire' : 'downgrade_free',
    pastDueGraceDays: int(process.env.PAST_DUE_GRACE_DAYS, 7),
  },
  growth: {
    shortLinkBaseUrl:
      process.env.SHORT_LINK_BASE_URL ?? `${process.env.APP_URL ?? 'http://localhost:3000'}/l`,
    ipHashSalt: process.env.IP_HASH_SALT ?? 'change-me-ip-hash-salt',
    widgetScriptUrl:
      process.env.WIDGET_SCRIPT_URL ??
      `${process.env.APP_URL ?? 'http://localhost:3000'}/widget/v1.js`,
  },
});
