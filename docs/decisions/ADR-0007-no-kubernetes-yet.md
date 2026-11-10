# ADR 0007: No Kubernetes until scale justifies it

Status: Accepted
Date: 2026-11-08

## Context

The team is small and the first deployments will run a handful of containers.

## Decision

Docker images for API and worker, Docker Compose for local infrastructure, managed PostgreSQL and Redis, a container platform or plain VMs for the first production deployment. Kubernetes and Helm arrive when replica counts, environments and deployment complexity make them cheaper than the alternatives.

## Consequences

- Faster iteration and lower operational cost now.
- Health endpoints, graceful shutdown and stateless processes are already in place so the move is mechanical.
