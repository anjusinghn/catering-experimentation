import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
  useRouterState,
} from '@tanstack/react-router'
import { AnalyticsProvider } from '../components/AnalyticsProvider'
import { CartProvider } from '../components/CartProvider'
import { DevelopmentPreviewBar } from '../components/DevelopmentPreviewBar'
import { Header } from '../components/Header'
import { SiteFooter } from '../components/SiteFooter'
import { BRAND } from '../data/catalog'
import { isDevelopmentRuntime } from '../lib/runtime'
import { shouldShowDevPreviewBar } from '../lib/layout'
import { validateAppSearch } from '../lib/search'
import { fetchPreviewLayout } from '../server/catalog'
import appCss from '../styles.css?url'
import type { ReactNode } from 'react'

export const Route = createRootRoute({
  validateSearch: validateAppSearch,
  // Root must not enroll; restaurant/home loaders own experiment side effects.
  preload: false,
  loaderDeps: ({ search }) => ({
    searchLayout: search.layout,
  }),
  loader: async ({ deps }) => {
    const layout = await fetchPreviewLayout({
      data: { searchLayout: deps.searchLayout ?? null },
    })
    const showDevBar = shouldShowDevPreviewBar(isDevelopmentRuntime())
    return { layout, showDevBar }
  },
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      {
        title: `${BRAND.name} — Food delivery demo`,
      },
      {
        name: 'description',
        content:
          'Noshly is a fictional food-ordering storefront for learning A/B experimentation.',
      },
    ],
    links: [
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700;800&display=swap',
      },
      { rel: 'stylesheet', href: appCss },
    ],
  }),
  component: RootComponent,
  shellComponent: RootDocument,
})

function RootComponent() {
  const { layout, showDevBar } = Route.useLoaderData()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const onReports = pathname.startsWith('/reports')

  return (
    <CartProvider>
      <AnalyticsProvider>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <div className="app-shell">
          <Header layout={layout} />
          <DevelopmentPreviewBar
            layout={layout}
            visible={showDevBar && !onReports}
          />
          <main id="main">
            <Outlet />
          </main>
          <SiteFooter />
        </div>
      </AnalyticsProvider>
    </CartProvider>
  )
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
