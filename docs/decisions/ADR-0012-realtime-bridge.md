# ADR 0012: Realtime inbox updates bridged through Redis

Status: Accepted
Date: 2026-11-09

## Context

Socket.IO runs only in API processes, but inbound messages and delivery statuses are processed in the worker. Domain events are in-process, so worker events never reached connected agents, and with several API replicas an event raised on one replica would miss sockets on another.

## Decision

`InboxRealtimeService` publishes every realtime emit to a Redis channel. Each API process that has bound the Socket.IO namespace subscribes and forwards messages to its local sockets. `InboxModule` is also loaded in the worker (`InboxWorkerModule`) so routing, SLA and realtime listeners run where the events originate; its crons take distributed locks.

## Alternatives considered

- Socket.IO Redis adapter plus emitter packages: equivalent result with two more dependencies.
- Re-emitting all domain events across processes: would run listeners twice in processes that load both modules.

## Consequences

- One extra Redis round trip per realtime event.
- Delivery is at most once; clients refetch on reconnect.
