# Architecture Decision Records

Each file records one decision: the context, the choice, the alternatives considered and the consequences. Numbering is sequential. Superseded decisions stay in place with a note pointing to the replacement.

Template:

```
# ADR NNNN: Title

Status: Accepted | Superseded by ADR MMMM | Proposed
Date: YYYY-MM-DD

## Context
## Decision
## Alternatives considered
## Consequences
```

| Number | Title |
| --- | --- |
| 0001 | PostgreSQL over MongoDB |
| 0002 | NestJS modular monolith with a separate worker process |
| 0003 | Prisma as the data access layer with a multi-file schema |
| 0004 | Official Meta Cloud API first; unofficial adapters isolated |
| 0005 | Custom workflow engine instead of embedding n8n |
| 0006 | Tenant isolation strategy and Row Level Security follow-up |
| 0007 | No Kubernetes until scale justifies it |
| 0008 | Local Postgres now, Supabase later, embeddings in arrays until pgvector |
| 0009 | BullMQ job design: deterministic ids, idempotent processors, persisted long waits |
| 0010 | Authentication: JWT access tokens with rotating refresh tokens, API keys with scopes |
| 0011 | 300 line file limit and module ownership rules |
| 0012 | Realtime inbox updates bridged through Redis |
| 0013 | Privacy requests and data retention |
| 0014 | GST, proration and webhook replay protection in billing |
| 0015 | Single sign on and agency access |
| 0016 | Tracked links and revenue attribution |
| 0017 | Campaign A/B testing |
