import { createFileRoute } from '@tanstack/react-router'
import { ErrorState } from '../components/ErrorState'
import { RestaurantDetail } from '../components/RestaurantDetail'
import { validateAppSearch } from '../lib/search'
import { fetchRestaurantPage } from '../server/catalog'

export const Route = createFileRoute('/restaurant/$restaurantId')({
  validateSearch: validateAppSearch,
  // Belt-and-suspenders with router defaultPreload: false
  preload: false,
  loaderDeps: ({ search }) => ({ searchLayout: search.layout }),
  loader: async ({ params, deps, preload }) => {
    const data = await fetchRestaurantPage({
      data: {
        restaurantId: params.restaurantId,
        searchLayout: deps.searchLayout ?? null,
        // Prefetch / speculative loads must not enroll.
        committed: !preload,
      },
    })
    return { data }
  },
  component: RestaurantPage,
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData?.data
          ? `${loaderData.data.restaurant.name} — Noshly`
          : 'Restaurant not found — Noshly',
      },
    ],
  }),
})

function RestaurantPage() {
  const { data } = Route.useLoaderData()
  const search = Route.useSearch()
  const layout = data?.layout ?? search.layout ?? 'control'

  if (!data) {
    return (
      <div className="page">
        <ErrorState
          title="Restaurant not found"
          message="That restaurant ID is not in the demo catalog."
          layout={layout}
        />
      </div>
    )
  }

  return <RestaurantDetail data={data} />
}
