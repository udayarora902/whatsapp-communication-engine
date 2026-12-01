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

## Addendum (2026-12-01): ad attribution versus click attribution

Click to WhatsApp ads start conversations; campaigns send messages with tracked links. They answer different questions, so they are attributed independently and an order may be credited to both.

- Click attribution (above) asks which campaign message drove the purchase. It credits the campaign recipient, at most once per recipient.
- Ad attribution asks which ad brought the buyer into WhatsApp. On `order.created` the order is credited to the ad (referral `sourceId`) of the contact's most recently started referred conversation whose referral arrived inside `settings.attribution.adWindowDays` (default 7, maximum 90). Each conversation keeps its first referral (first touch per conversation); across conversations the latest ad wins.
- Ad conversions live in `ad_conversions`, unique on organization and order id, so redelivered order events never double count. Revenue is stored in minor units of the order currency and reported per currency, never converted. `ad.conversion` is emitted once per credited order and is a public webhook event.
- `GET /api/v1/messages/ad-referrals/summary` adds `conversions` and `revenue` per source, counted for conversations whose referral falls inside the requested range, so they line up with the conversation counts.
- Summing campaign revenue and ad revenue double counts orders credited to both. Reports must present them side by side, not added.

