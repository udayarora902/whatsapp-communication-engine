# Product

<!-- impeccable:product-schema 1 -->

Facts marked (inferred) come from the PRD and the owner's written instructions, not from an interview; the owner asked for autonomous work without questions. Correct any of them by editing this file.

## Platform

web

## Stack

delegated: Next.js App Router, TypeScript strict, Tailwind CSS, shadcn/ui primitives, TanStack Query, React Hook Form with Zod, React Flow for the automation builder, Socket.IO client for the inbox. Named in the PRD; the backend is the NestJS API in `backend/`.

## Users

- Marketing managers at Indian D2C brands running WhatsApp campaigns, retargeting and Shopify commerce flows, judged on revenue (inferred).
- Support agents and support managers working a shared inbox all day, often on a laptop in an office or at home, sometimes on a phone (inferred).
- Owners and admins configuring channels, team, roles, billing, security and integrations (from PRD roles).
- Developers using API keys and webhooks; agencies operating several client workspaces (from backend features).

## Product Purpose

A multi-tenant WhatsApp customer engagement platform: connect WhatsApp Business accounts, run personalized campaigns, automate customer journeys, operate a team inbox, deploy AI agents, and measure engagement and revenue. Success is businesses running recurring engagement workflows that produce attributable revenue (PRD primary metric).

## Positioning

Commerce first WhatsApp marketing for D2C brands: ready-made Shopify flows (COD confirmation, COD to prepaid, abandoned cart), click and ad revenue attribution, A/B tested campaigns, and an inbox with AI agents, on the official Meta Cloud API.

## Operating Context

- Templates must be approved by Meta before marketing sends; free form replies are only allowed within 24 hours of the customer's last message.
- Opt out, suppression and consent are legal obligations, not settings.
- Teams work across several channels (phone numbers) and, for agencies, several client workspaces.
- Currency defaults to INR with GST invoices; timezones default to Asia/Kolkata.

## Capabilities and Constraints

- Every capability is backed by an existing REST endpoint documented in Swagger at `/docs`; the UI must not invent capabilities the API lacks.
- Permissions are granular (see `backend/src/modules/rbac/permissions.catalog.ts`); navigation and actions follow the signed in member's permissions.
- Product name: WhatsApp Communication Engine. Undecided: logo, marketing site, mobile apps.

## Brand Commitments

- No emojis anywhere in the product (owner instruction).
- Product name WhatsApp Communication Engine; no logo or brand palette exists yet.

## Evidence on Hand

No customers, testimonials, case studies or real data exist. Demo content must be labelled as sample data and never presented as customer proof.

## Product Principles

- Revenue is the headline: every marketing surface connects activity to attributed orders.
- Compliance is built in: consent, opt out, template approval and the service window are visible where they block an action, with the reason.
- The inbox is a workplace: fast, dense, keyboard friendly, live.
- Nothing is a dead end: every empty or failed state says what to do next.

## Accessibility & Inclusion

WCAG 2.2 AA (inferred, enterprise buyers expect it). Full keyboard operation of the inbox and builder; Indian English copy with Unicode safe rendering for Hindi and other Indic scripts in customer names and messages.
