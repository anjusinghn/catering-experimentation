# Noshly catering experiment lab

Fictional restaurant storefront and a self-contained A/B lab. The primary question is whether a Regular / Catering toggle changes gross bookings per included visitor.

This is a learning system. It does not operate Uber Eats, take real payments, or use hosted analytics.

Requires Node.js 22.19.0 or later.

## Layout

| Path | Role |
| --- | --- |
| `noshly-app/` | TanStack Start app on Cloudflare Workers |
| `noshly-app/experiments/catering-menu/` | Frozen experiment configs |
| `noshly-app/migrations/` | D1 schema |
| `docs/architecture.md` | Runtime, assignment, outcomes, inference |
| `docs/maturity-policy.md` | Observation window, lag, cancellations |
| `docs/event-schema.md` | Browser and server event contract |
| `LICENSE` | MIT |

## Local startup

From the repository root:

```powershell
cd noshly-app
npm install
Copy-Item -Force .dev.vars.example .dev.vars
npm run db:migrate:local
npm run experiment:publish:local
npm run demo:load:local
npm run dev
```

On macOS or Linux, use `cp .dev.vars.example .dev.vars`.

Open the URL Vite prints, usually `http://localhost:3000`.

- Storefront: `/`
- Local observed report: `/reports/1?source=d1`
- Isolated demo report: `/reports/1?view=results&source=demo&scenario=positive`
- Fixture report: `/reports/1?view=results&source=fixture&scenario=positive`
- Report API: `/api/experiments/1/report`

Production builds ignore `?layout=` preview overrides. Development layout preview does not write experiment rows.

## Tests

```powershell
cd noshly-app
npm test
npm run typecheck
npm run build
```

Statistics fixtures:

```powershell
npm run stats:fixtures
```

Large simulations stay local:

```powershell
npm run stats:simulate -- --scenario aa --iterations 80 --seed 1 --candidates 2500
```

The Bernoulli × lognormal simulator is not the `$10 / $30 / $0.30` planning model.

## Architecture

A committed navigation issues a sticky visitor cookie. The Worker reads the frozen plan from KV, HMAC-assigns A/B/OUT, includes eligible visitors, and SSR-renders the assigned section. The browser batches events to `/api/events`. `/api/orders` writes server-priced cents. After the 14-day window and 2-day lag, SQL builds visitor outcomes, including zeros. `/api/experiments/:version/report` and `/reports/:version` run the statistics module.

Details: `docs/architecture.md`.

## Security

- HMAC and visitor-signing secrets stay in `.dev.vars` locally and `wrangler secret` remotely.
- Reports redact visitor IDs and omit cookies, context tokens, secrets, and customer name/address/phone.
- Local reset and demo-load tools are CLI-only.

## License

Project code is MIT. Chart.js is MIT. Photographs are Unsplash (`noshly-app/docs/IMAGE-LICENSES.md`). Fonts are Manrope and Source Serif 4 under the SIL Open Font License.

A previous Workers Free deploy exists at https://noshly-app.noshlylab.workers.dev. Do not redeploy, reset remote D1, or rotate secrets without explicit approval.
