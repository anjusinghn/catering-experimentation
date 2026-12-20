# Maturity and cancellation policy

Policy version: `window14-lag2-v1`.

This lag is application policy (`MATURITY_LAG_DAYS = 2`). It is not part of the frozen experiment JSON. The published window remains `outcome_window_days: 14`.

## Order window

- Window starts at `included_at` and ends at `observation_deadline = included_at + 14 days`.
- An order enters the visitor outcome when `created_at >= included_at` and `created_at < observation_deadline`.
- Orders from any demo restaurant count, including movement between storefronts.

## Maturity

```text
maturity_cutoff = observation_deadline + 2 days
```

An inclusion is mature for analysis cutoff `T` when `maturity_cutoff <= T`. Otherwise it is pending. Primary aggregates use mature inclusions only.

The lag exists so late cancellations shortly after the observation window can still enter the outcome before it is treated as final.

## Adjustments

Adjustments are append-only signed cent deltas. Remaining order value cannot go negative.

For a mature inclusion, an adjustment enters the outcome when:

- the parent order is inside the observation window, and
- `adjustment.created_at <= maturity_cutoff`

Later adjustments stay persisted for audit and do not rewrite a mature outcome.

Order status (`placed`, `adjusted`, `cancelled`) is diagnostic. Money always comes from `amount_cents + SUM(qualifying adjustments)`.

## Attribution

| Visitor state | In primary denominator? |
| --- | --- |
| Unenrolled | No |
| OUT | No |
| A/B bucketed, not included | No |
| A/B included | Yes, once mature |

Browser events never create money. Inclusion never depends on analytics delivery.
