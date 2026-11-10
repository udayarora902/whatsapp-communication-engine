import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerModule as PinoLoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { IncomingMessage } from 'node:http';
import { traceLogFields } from '../observability/trace-context';

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-hub-signature-256"]',
  'res.headers["set-cookie"]',
  'password',
  'passwordHash',
  'accessToken',
  'refreshToken',
  'token',
  'secret',
  'ciphertext',
];

@Module({
  imports: [
    PinoLoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const env = config.get<string>('env');
        return {
          pinoHttp: {
            level: config.get<string>('logLevel') ?? 'info',
            mixin: traceLogFields,
            redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
            genReqId: (req: IncomingMessage) =>
              (req.headers['x-request-id'] as string | undefined) ?? randomUUID(),
            autoLogging: {
              ignore: (req: IncomingMessage) =>
                (req.url?.startsWith('/health') ?? false) ||
                (req.url?.startsWith('/metrics') ?? false),
            },
            customProps: (req: IncomingMessage & { organizationId?: string }) => ({
              organizationId: req.organizationId,
            }),
            transport:
              env === 'development'
                ? { target: 'pino-pretty', options: { singleLine: true, colorize: true } }
                : undefined,
          },
        };
      },
    }),
  ],
  exports: [PinoLoggerModule],
})
export class LoggerModule {}
