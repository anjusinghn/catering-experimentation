import { Link, createFileRoute } from '@tanstack/react-router'
import { useBindAnalyticsToken } from '../components/AnalyticsProvider'
import { CartSummary } from '../components/CartSummary'
import { CheckoutForm } from '../components/CheckoutForm'
import { validateAppSearch } from '../lib/search'
import { fetchAnalyticsContext, fetchPreviewLayout } from '../server/catalog'

export const Route = createFileRoute('/checkout')({
  validateSearch: validateAppSearch,
  loaderDeps: ({ search }) => ({ searchLayout: search.layout }),
  loader: async ({ deps }) => {
    const [layout, analytics] = await Promise.all([
      fetchPreviewLayout({
        data: { searchLayout: deps.searchLayout ?? null },
      }),
      fetchAnalyticsContext(),
    ])
    return { layout, contextToken: analytics.contextToken }
  },
  component: CheckoutPage,
  head: () => ({
    meta: [{ title: 'Checkout — Noshly' }],
  }),
})

function CheckoutPage() {
  const { layout, contextToken } = Route.useLoaderData()
  useBindAnalyticsToken(contextToken)

  return (
    <div className="page">
      <p className="breadcrumb">
        <Link to="/" search={{ layout }}>
          Restaurants
        </Link>
        <span aria-hidden="true"> / </span>
        <span>Checkout</span>
      </p>

      <div className="split">
        <section className="panel" aria-labelledby="checkout-heading">
          <h1 id="checkout-heading">Simulated checkout</h1>
          <CheckoutForm layout={layout} />
        </section>
        <aside className="panel" aria-labelledby="summary-heading">
          <h2 id="summary-heading">Order summary</h2>
          <CartSummary layout={layout} variant="checkout" />
        </aside>
      </div>
    </div>
  )
}
