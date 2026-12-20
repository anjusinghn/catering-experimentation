import { getMenus, RESTAURANTS } from '../data/catalog'
import type { Restaurant } from '../data/types'
import type { StorefrontCuisine, StorefrontSort } from './search'

export const CUISINE_FILTERS: Array<{
  id: StorefrontCuisine | 'all'
  label: string
  icon: string
}> = [
  { id: 'all', label: 'All', icon: '/icons/all.svg' },
  { id: 'bowls', label: 'Bowls', icon: '/icons/bowls.svg' },
  { id: 'italian', label: 'Italian', icon: '/icons/italian.svg' },
  { id: 'salads', label: 'Salads', icon: '/icons/salads.svg' },
]

export function cuisineForRestaurant(restaurant: Restaurant): StorefrontCuisine {
  if (restaurant.id === 'resto-nonna-flame') return 'italian'
  if (restaurant.id === 'resto-green-spoon') return 'salads'
  return 'bowls'
}

function restaurantHaystack(restaurant: Restaurant): string {
  const menus = getMenus(restaurant.id)
  const itemNames = (menus?.regular ?? []).map((item) => item.name)
  return [restaurant.name, restaurant.cuisine, ...itemNames].join(' ').toLowerCase()
}

export function browseRestaurants(input: {
  restaurants?: Restaurant[]
  q?: string
  cuisine?: StorefrontCuisine
  sort?: StorefrontSort
}): Restaurant[] {
  const query = input.q?.trim().toLowerCase() ?? ''
  let list = [...(input.restaurants ?? RESTAURANTS)]

  if (input.cuisine) {
    list = list.filter((restaurant) => cuisineForRestaurant(restaurant) === input.cuisine)
  }
  if (query) {
    list = list.filter((restaurant) => restaurantHaystack(restaurant).includes(query))
  }

  const sort = input.sort ?? 'featured'
  if (sort === 'rating') {
    list.sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name))
  } else if (sort === 'eta') {
    list.sort((a, b) => a.etaMinutes - b.etaMinutes || a.name.localeCompare(b.name))
  } else if (sort === 'name') {
    list.sort((a, b) => a.name.localeCompare(b.name))
  }

  return list
}
