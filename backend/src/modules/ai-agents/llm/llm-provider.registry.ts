import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpClientService } from '../../../infra/http/http-client.service';
import {
  ANTHROPIC_PROVIDER_KEY,
  AnthropicProvider,
  DEFAULT_ANTHROPIC_MODEL,
} from './anthropic.provider';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_PROVIDER_KEY,
  GeminiEmbeddingsProvider,
  GeminiProvider,
} from './gemini.provider';
import { LlmProviderNotConfiguredError } from './llm-errors';
import { EmbeddingsProvider, LlmProvider } from './llm-provider.interface';
import {
  MOCK_MODEL,
  MOCK_PROVIDER_KEY,
  MockEmbeddingsProvider,
  MockLlmProvider,
} from './mock.provider';
import {
  DEFAULT_OPENAI_MODEL,
  OPENAI_PROVIDER_KEY,
  OpenAiEmbeddingsProvider,
  OpenAiProvider,
} from './openai.provider';

export const SUPPORTED_PROVIDERS = [
  ANTHROPIC_PROVIDER_KEY,
  OPENAI_PROVIDER_KEY,
  GEMINI_PROVIDER_KEY,
  MOCK_PROVIDER_KEY,
] as const;

export const DEFAULT_MODELS: Record<string, string> = {
  [ANTHROPIC_PROVIDER_KEY]: DEFAULT_ANTHROPIC_MODEL,
  [OPENAI_PROVIDER_KEY]: DEFAULT_OPENAI_MODEL,
  [GEMINI_PROVIDER_KEY]: DEFAULT_GEMINI_MODEL,
  [MOCK_PROVIDER_KEY]: MOCK_MODEL,
};

@Injectable()
export class LlmProviderRegistry {
  private readonly chatProviders = new Map<string, LlmProvider>();
  private readonly embeddingsProviders = new Map<string, EmbeddingsProvider>();

  constructor(
    private readonly config: ConfigService,
    private readonly http: HttpClientService,
  ) {}

  get defaultProviderKey(): string {
    return this.config.get<string>('ai.defaultProvider') ?? ANTHROPIC_PROVIDER_KEY;
  }

  get embeddingsProviderKey(): string {
    return this.config.get<string>('ai.embeddingsProvider') ?? OPENAI_PROVIDER_KEY;
  }

  isSupported(key: string): boolean {
    return (SUPPORTED_PROVIDERS as readonly string[]).includes(key);
  }

  defaultModelFor(provider: string): string {
    return DEFAULT_MODELS[provider] ?? DEFAULT_ANTHROPIC_MODEL;
  }

  getChatProvider(key: string): LlmProvider {
    const cached = this.chatProviders.get(key);
    if (cached) {
      return cached;
    }
    const provider = this.buildChatProvider(key);
    this.chatProviders.set(key, provider);
    return provider;
  }

  getEmbeddingsProvider(key = this.embeddingsProviderKey): EmbeddingsProvider {
    const cached = this.embeddingsProviders.get(key);
    if (cached) {
      return cached;
    }
    const provider = this.buildEmbeddingsProvider(key);
    this.embeddingsProviders.set(key, provider);
    return provider;
  }

  private buildChatProvider(key: string): LlmProvider {
    switch (key) {
      case ANTHROPIC_PROVIDER_KEY:
        return new AnthropicProvider(this.requireKey(key, 'ai.anthropicApiKey'));
      case OPENAI_PROVIDER_KEY:
        return new OpenAiProvider(this.requireKey(key, 'ai.openaiApiKey'), this.http);
      case GEMINI_PROVIDER_KEY:
        return new GeminiProvider(this.requireKey(key, 'ai.geminiApiKey'), this.http);
      case MOCK_PROVIDER_KEY:
        return new MockLlmProvider();
      default:
        throw new LlmProviderNotConfiguredError(key);
    }
  }

  private buildEmbeddingsProvider(key: string): EmbeddingsProvider {
    switch (key) {
      case OPENAI_PROVIDER_KEY:
        return new OpenAiEmbeddingsProvider(this.requireKey(key, 'ai.openaiApiKey'), this.http);
      case GEMINI_PROVIDER_KEY:
        return new GeminiEmbeddingsProvider(this.requireKey(key, 'ai.geminiApiKey'), this.http);
      case MOCK_PROVIDER_KEY:
        return new MockEmbeddingsProvider();
      default:
        throw new LlmProviderNotConfiguredError(key);
    }
  }

  private requireKey(provider: string, configPath: string): string {
    const value = this.config.get<string | undefined>(configPath);
    if (!value) {
      throw new LlmProviderNotConfiguredError(provider);
    }
    return value;
  }
}
