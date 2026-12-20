import type { Brand, MenuItem, Restaurant, RestaurantMenus } from './types'

export const BRAND: Brand = {
  name: 'Noshly',
  tagline: 'Food for tables big and small',
}

export const RESTAURANTS: Restaurant[] = [
  {
    id: 'resto-harbor-bowl',
    name: 'Harbor Bowl',
    cuisine: 'Pan-Asian bowls',
    description: 'Warm rice bowls, crunchy toppings, and ginger-bright sides.',
    etaMinutes: 28,
    rating: 4.8,
    priceLevel: '$$',
    cateringAvailable: true,
    coverImage: '/images/restaurants/harbor-bowl.jpg',
    coverAlt: 'Assorted Asian rice bowls on a wooden table',
  },
  {
    id: 'resto-nonna-flame',
    name: 'Nonna Flame',
    cuisine: 'Italian',
    description: 'Wood-fired pies, slow sauces, and desserts worth sharing.',
    etaMinutes: 35,
    rating: 4.7,
    priceLevel: '$$',
    cateringAvailable: true,
    coverImage: '/images/restaurants/nonna-flame.jpg',
    coverAlt: 'Fresh margherita pizza with basil',
  },
  {
    id: 'resto-green-spoon',
    name: 'Green Spoon Café',
    cuisine: 'Salads & sandwiches',
    description: 'Bright midday plates—no catering trays at this café.',
    etaMinutes: 22,
    rating: 4.6,
    priceLevel: '$',
    cateringAvailable: false,
    coverImage: '/images/restaurants/green-spoon.jpg',
    coverAlt: 'Colorful grain and vegetable salad bowl',
  },
]

const MENUS: Record<string, RestaurantMenus> = {
  'resto-harbor-bowl': {
    regular: [
      item('hb-reg-miso-salmon', 'Miso Glazed Salmon Bowl', 'Charred salmon, pickled cucumber, sesame rice.', 1499, 'Salmon rice bowl with vegetables'),
      item('hb-reg-spicy-tofu', 'Spicy Tofu Crunch Bowl', 'Crispy tofu, chili crisp, cabbage slaw.', 1299, 'Colorful tofu vegetable bowl'),
      item('hb-reg-chicken-katsu', 'Chicken Katsu Bowl', 'Panko chicken, tonkatsu drizzle, soft egg.', 1399, 'Crispy chicken cutlet over rice'),
      item('hb-reg-edamame', 'Salted Edamame', 'Flaky salt, warm pods.', 499, 'Bowl of salted edamame'),
      item('hb-reg-ginger-ale', 'House Ginger Ale', 'Fresh ginger, not too sweet.', 349, 'Glass of ginger ale with ice'),
    ],
    catering: [
      item('hb-cat-salmon-tray', 'Miso Salmon Bowl Tray', 'Feeds about 10.', 12999, 'Salmon rice bowl tray for catering', 10),
      item('hb-cat-tofu-tray', 'Spicy Tofu Bowl Tray', 'Feeds about 10.', 10999, 'Tofu bowl catering tray', 10),
      item('hb-cat-katsu-tray', 'Chicken Katsu Bowl Tray', 'Feeds about 10.', 11999, 'Chicken katsu catering tray', 10),
      item('hb-cat-edamame-platter', 'Edamame Party Platter', 'Feeds about 12.', 3999, 'Edamame party platter', 12),
      item('hb-cat-drink-pack', 'Ginger Ale Catering Pack (12)', 'Twelve bottles.', 2999, 'Ginger ale bottles for catering', 12),
    ],
  },
  'resto-nonna-flame': {
    regular: [
      item('nf-reg-margherita', 'Margherita Pizza (12")', 'San Marzano, basil, fresh mozzarella.', 1599, 'Margherita pizza close-up'),
      item('nf-reg-rigatoni', 'Rigatoni Arrabbiata', 'Spicy tomato, garlic, pecorino.', 1499, 'Plate of rigatoni pasta'),
      item('nf-reg-caesar', 'Nonna Caesar Salad', 'Crisp romaine, anchovy dressing.', 999, 'Caesar salad in a bowl'),
      item('nf-reg-garlic-knots', 'Garlic Knots (4)', 'Buttery, herby, shareable.', 599, 'Fresh baked garlic bread knots'),
      item('nf-reg-tiramisu', 'Tiramisu Cup', 'Espresso-soaked and fluffy.', 749, 'Tiramisu dessert cup'),
    ],
    catering: [
      item('nf-cat-pizza-pack', 'Margherita Pizza Pack (5 pies)', 'Feeds about 20.', 6999, 'Pizza pack for catering', 20),
      item('nf-cat-rigatoni-tray', 'Rigatoni Family Tray', 'Feeds about 12.', 8999, 'Large pasta catering tray', 12),
      item('nf-cat-caesar-tray', 'Caesar Salad Catering Tray', 'Feeds about 12.', 5999, 'Caesar salad catering tray', 12),
      item('nf-cat-knots-batch', 'Garlic Knots Batch (24)', 'Feeds about 12.', 3499, 'Batch of garlic knots', 12),
      item('nf-cat-tiramisu-tray', 'Tiramisu Sheet Tray', 'Feeds about 16.', 6499, 'Tiramisu sheet tray', 16),
    ],
  },
  'resto-green-spoon': {
    regular: [
      item('gs-reg-harvest-bowl', 'Harvest Grain Bowl', 'Farro, roasted squash, lemon tahini.', 1299, 'Harvest grain salad bowl'),
      item('gs-reg-turkey-club', 'Turkey Club Sandwich', 'Roasted turkey, avocado, toasted sourdough.', 1199, 'Turkey club sandwich'),
      item('gs-reg-tomato-soup', 'Roasted Tomato Soup', 'Creamy, with herb oil.', 699, 'Bowl of tomato soup'),
      item('gs-reg-side-salad', 'Side Citrus Salad', 'Fennel, orange, olives.', 549, 'Fresh citrus side salad'),
      item('gs-reg-lemonade', 'Sparkling Lemonade', 'House-pressed and bubbly.', 399, 'Glass of sparkling lemonade'),
    ],
    catering: [],
  },
}

function item(
  id: string,
  name: string,
  description: string,
  priceCents: number,
  imageAlt: string,
  serves?: number,
): MenuItem {
  return {
    id,
    name,
    description,
    priceCents,
    image: `/images/menu/${id}.jpg`,
    imageAlt,
    ...(serves !== undefined ? { serves } : {}),
  }
}

export function listRestaurants(): Restaurant[] {
  return RESTAURANTS
}

export function getRestaurant(id: string): Restaurant | null {
  return RESTAURANTS.find((restaurant) => restaurant.id === id) ?? null
}

export function getMenus(restaurantId: string): RestaurantMenus | null {
  return MENUS[restaurantId] ?? null
}

/** Hide catering items when the storefront is not showing the catering toggle. */
export function menusForStorefrontPayload(
  menus: RestaurantMenus,
  includeCatering: boolean,
): RestaurantMenus {
  if (includeCatering) return menus
  return { regular: menus.regular, catering: [] }
}

export function getMenuItems(
  restaurantId: string,
  menuType: 'regular' | 'catering',
): MenuItem[] {
  const menus = getMenus(restaurantId)
  if (!menus) return []
  return menus[menuType]
}

export function getMenuItem(
  restaurantId: string,
  itemId: string,
): MenuItem | null {
  const menus = getMenus(restaurantId)
  if (!menus) return null
  return (
    [...menus.regular, ...menus.catering].find((entry) => entry.id === itemId) ??
    null
  )
}
