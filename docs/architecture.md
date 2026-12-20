# Architecture

Noshly is a fictional three-restaurant storefront plus an experimentation lab on Cloudflare Workers, KV, and D1.

## Runtime

| Layer | Responsibility |
| --- | --- |
| Browser | Hydration, cart, analytics collector, Chart.js reports, planner |
| Worker | SSR, assignment, inclusion, event/order APIs, report assembly |
| KV | Immutable config bytes and the active pointer |
| D1 | Versions, assignments, inclusions, events, orders, adjustments |

Published configs live in `noshly-app/experiments/catering-menu/`. The publisher writes the same bytes to D1 and KV. If those copies disagree, enrollment fails closed.

## Experiment lifecycle

1. A committed navigation issues or reuses the HttpOnly visitor cookie. Prefetch does not mint identity or write rows.
2. HMAC-SHA256 with domain-separated `rollout` and `arm` messages assigns A, B, or OUT. The decision is sticky for that visitor and version.
3. The first visit to a catering-capable restaurant includes A/B visitors. Inclusion uses the same pretreatment rule in both arms.
4. SSR selects `regular-menu` or `regular-menu-with-catering-toggle`. Treatment markup appears only after inclusion.
5. The browser batches allowlisted events to `/api/events` with a signed context token.
6. `/api/orders` ignores client prices and recomputes integer cents from the catalog.

Cookie identity is a browser identity, not a person.

## Outcomes and inference

Primary metric: gross bookings USD per mature included visitor, zeros included. OUT and bucket-only visitors are excluded.

Orders count in `[included_at, observation_deadline)`. Adjustments count when `created_at <= maturity_cutoff`. See `docs/maturity-policy.md`.

Primary test: two-sided normal approximation. Welch t is a labeled reference. Equivalence uses a 90% interval against ±$0.10. Noninferiority is a demonstration analysis only. The frozen stopping rule is 157,000 mature visitors per arm with no pending windows.

Missing render acknowledgments never drop an included visitor from the primary outcome.

## Reporting sources

| Source | Meaning |
| --- | --- |
| `d1` | Observed `catering-menu` rows. Local only; production returns 403. |
| `demo` | Isolated D1 datasets under `noshly-demo-*`. Default demonstration report. |
| `fixture` | Summary statistics only, not reconstructed visitors. |

Reports do not poll. Drilldown is paginated. Quota or storage failures are explicit unavailable states.

## Numerical methods

The statistics module is local TypeScript. It does not call an external stats library.

- Normal survival uses an `erfc` approximation; two-sided p-values use `2 S(|z|)`.
- Inverse normal uses Acklam’s approximation with Halley refinement.
- Student t uses Lanczos `log Γ` and regularized incomplete beta.
- Zero sample variance yields a point effect with no invented p-value or interval.

## Limitations

- Local and fixture samples do not power the frozen experiment.
- Historical rejected/duplicate counters before `ingest_counters` are unavailable.
- Catering checkout is limited by restaurant availability, not by arm. The primary metric counts orders from either menu.
