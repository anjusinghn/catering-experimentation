export type MenuType = 'regular' | 'catering'
export type PreviewLayout = 'control' | 'treatment'
export type PriceLevel = '$' | '$$' | '$$$'

export interface Brand {
  name: string
  tagline: string
}

export interface Restaurant {
  id: string
  name: string
  cuisine: string
  description: string
  etaMinutes: number
  rating: number
  priceLevel: PriceLevel
  cateringAvailable: boolean
  coverImage: string
  coverAlt: string
}

export interface MenuItem {
  id: string
  name: string
  description: string
  priceCents: number
  image: string
  imageAlt: string
  serves?: number
}

export interface RestaurantMenus {
  regular: MenuItem[]
  catering: MenuItem[]
}

export interface CartLine {
  restaurantId: string
  restaurantName: string
  itemId: string
  menuType: MenuType
  name: string
  priceCents: number
  quantity: number
  image: string
}

export interface CartState {
  lines: CartLine[]
}

export interface CheckoutCustomer {
  name: string
  address: string
  phone: string
}

export interface SimulatedOrder {
  id: string
  createdAt: string
  customer: CheckoutCustomer
  lines: CartLine[]
  subtotalCents: number
  paymentNote: string
  layoutPreview: PreviewLayout
}

/** Serialized experiment decision for SSR + hydration. */
export interface ExperimentDecisionView {
  enrollment: 'enrolled' | 'unenrolled' | 'preview' | 'unavailable'
  visitorId: string | null
  decision: 'A' | 'B' | 'OUT' | null
  sectionId: string
  assignmentId: string | null
  inclusionId: string | null
  experimentVersionId: number | null
  diagnostic: string | null
  /** Signed context for browser analytics — validated again on the server. */
  contextToken: string | null
}

/** Authoritative order returned from D1. */
export interface PersistedOrder {
  id: string
  createdAt: string
  customer: CheckoutCustomer
  lines: CartLine[]
  subtotalCents: number
  paymentNote: string
  status: string
}

export interface RestaurantPageData {
  restaurant: Restaurant
  menus: RestaurantMenus
  layout: PreviewLayout
  showToggle: boolean
  experiment: ExperimentDecisionView
}
