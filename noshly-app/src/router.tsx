import { createRouter as createTanStackRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

/**
 * Disable speculative preloading for experiment integrity.
 *
 * TanStack Router's intent preload runs loaders with preload=true, but known
 * edge cases around root beforeLoad flags make "soft" gating alone risky.
 * Trade-off: slightly slower client navigations; safer enrollment semantics.
 * Experiment-sensitive routes also pass committed=!preload as a second gate.
 */
export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: false,
    defaultPreloadStaleTime: 0,
  })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
