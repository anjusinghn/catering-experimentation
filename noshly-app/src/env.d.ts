/**
 * Cloudflare Workers bindings for Noshly.
 * Keep secrets out of this file — they come from .dev.vars / wrangler secret.
 */
declare namespace Cloudflare {
  interface Env {
    DB: D1Database
    EXPERIMENT_KV: KVNamespace
    /** HMAC secret for assignment hashing — Worker secret only. */
    ASSIGNMENT_HMAC_SECRET: string
    /** HMAC secret for visitor cookie + context token — Worker secret only. */
    VISITOR_SIGNING_SECRET: string
    /** Production storefront enrollment version. Validated positive integer. */
    PRODUCTION_STOREFRONT_VERSION?: string
  }
}

interface Env extends Cloudflare.Env {}
