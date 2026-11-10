import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DomainEvent, EventName } from './event-names';

@Injectable()
export class DomainEventPublisher {
  constructor(private readonly emitter: EventEmitter2) {}

  publish<T extends Record<string, unknown>>(name: EventName, organizationId: string, payload: T): DomainEvent<T> {
    const event: DomainEvent<T> = {
      name,
      organizationId,
      occurredAt: new Date().toISOString(),
      payload,
    };
    this.emitter.emit(name, event);
    return event;
  }

  async publishAsync<T extends Record<string, unknown>>(
    name: EventName,
    organizationId: string,
    payload: T,
  ): Promise<DomainEvent<T>> {
    const event: DomainEvent<T> = { name, organizationId, occurredAt: new Date().toISOString(), payload };
    await this.emitter.emitAsync(name, event);
    return event;
  }
}
