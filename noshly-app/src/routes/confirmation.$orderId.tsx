import { createFileRoute } from '@tanstack/react-router'
import { useBindAnalyticsToken } from '../components/AnalyticsProvider'
import { ErrorState } from '../components/ErrorState'
import { OrderConfirmation } from '../components/OrderConfirmation'
import { validateAppSearch } from '../lib/search'
import { fetchAnalyticsContext, fetchPreviewLayout } from '../server/catalog'
import { fetchPersistedOrder } from '../server/orders'

export const Route = createFileRoute('/confirmation/$orderId')({
  validateSearch: validateAppSearch,
  loaderDeps: ({ search }) => ({ searchLayout: search.layout }),
  loader: async ({ params, deps }) => {
    const [order, layout, analytics] = await Promise.all([
      fetchPersistedOrder({ data: { orderId: params.orderId } }),
      fetchPreviewLayout({
        data: { searchLayout: deps.searchLayout ?? null },
      }),
      fetchAnalyticsContext(),
    ])
    return { order, layout, contextToken: analytics.contextToken }
  },
  component: ConfirmationPage,
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData?.order
          ? 'Order confirmed — Noshly'
          : 'Order not found — Noshly',
      },
    ],
  }),
})

function ConfirmationPage() {
  const { order, layout, contextToken } = Route.useLoaderData()
  useBindAnalyticsToken(contextToken)

  if (!order) {
    return (
      <div className="page">
        <ErrorState
          title="Order not found"
          message="No order matches that ID for this visitor, or storage is unavailable. Place a new order from checkout."
          layout={layout}
        />
      </div>
    )
  }

  return (
    <div className="page">
      <OrderConfirmation order={order} layout={layout} />
    </div>
  )
}
