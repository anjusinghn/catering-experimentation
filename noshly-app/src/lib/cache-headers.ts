/** Personalized HTML / assignment responses must not enter shared caches. */
export const PRIVATE_NO_STORE = 'private, no-store, max-age=0, must-revalidate'

export function personalizedCacheHeaders(): Record<string, string> {
  return {
    'Cache-Control': PRIVATE_NO_STORE,
    Vary: 'Cookie',
  }
}
