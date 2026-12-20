# Event schema

Browser events travel as `CustomEvent('analytics:event')`, are batched by the collector, and are accepted by `POST /api/events`. Server lifecycle events are written by assignment and inclusion and cannot be forged by the browser.

## Browser events

| Name | Notes |
| --- | --- |
| `section_rendered` | Render acknowledgment. Missing acks never drop an included visitor from the primary outcome. |
| `menu_viewed` | Menu inspection |
| `catering_selected` | Treatment-only |
| `add_to_cart` | Cart mutation |
| `checkout_started` | Checkout reached |
| `order_confirmation_viewed` | Confirmation viewed. Not an authoritative booking. |

## Server events

| Name | Uniqueness |
| --- | --- |
| `experiment_bucketed` | `lifecycle_key = bucket:{versionId}:{visitorId}` |
| `experiment_included` | `lifecycle_key = include:{assignmentId}` |

## Batch contract

- `event_id`: UUID, unique in D1
- `name`: allowlisted browser name
- `client_timestamp`: diagnostic only; `received_at` is authoritative
- `properties`: allowlisted keys only
- `context_token`: required signed assignment context once the visitor has an assignment
- Limits: 20 events / batch, 32 KiB batch, 2 KiB properties

A retry with the same `event_id` is acknowledged as a duplicate when the payload matches. A mismatched retry returns 409.

Rejected and duplicate counters are stored in `ingest_counters`. A counter is attributed to a version only when a signed visitor cookie maps to a D1 assignment. Otherwise it is stored as unattributed (`experiment_version_id = 0`).

Orders are created only by `POST /api/orders`. Confirmation views never write bookings.
