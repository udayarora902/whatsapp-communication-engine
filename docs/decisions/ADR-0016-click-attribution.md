# ADR 0016: Tracked links and revenue attribution

Status: Accepted
Date: 2026-11-21

## Context

Brands judge WhatsApp marketing by revenue. Read receipts and replies are weak signals, and WhatsApp's own link preview crawler fetches every URL in a message, which would inflate naive click counts.

## Decision

- Campaigns, automations and standalone links rewrite URLs to short links (`/l/:code`) carrying UTM parameters. The redirect reads only Redis on the request path. The click is recorded asynchronously on the `link-click` queue, and the IP is stored only as a salted hash.
- Known preview crawlers, including WhatsApp and facebookexternalhit, are stored with isBot and never counted.
- Orders are attributed to the last human campaign click by that contact within a configurable window (default 7 days). The recipient row records convertedAt and revenueMinor once and is never overwritten.
- Click attribution takes precedence. The older reply based attribution skips any order whose contact has a qualifying click, decided from stored clicks so listener order does not matter.
- Analytics read recipient revenue first and fall back to reply attribution only when no click attribution exists.

## Consequences

- Revenue per campaign is defensible and deduplicated.
- Only last click is supported. Multi touch models and currency conversion are follow ups.
- URL buttons whose approved template URL has a fixed base cannot be tracked, because only the dynamic suffix is a parameter.
