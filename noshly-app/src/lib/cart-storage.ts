import type { CartState } from '../data/types'

export const CART_STORAGE_KEY = 'noshly.cart.v1'

export function emptyCart(): CartState {
  return { lines: [] }
}

export function readCartFromStorage(): CartState {
  if (typeof window === 'undefined') return emptyCart()
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY)
    if (!raw) return emptyCart()
    const parsed = JSON.parse(raw) as CartState
    if (!parsed || !Array.isArray(parsed.lines)) return emptyCart()
    return parsed
  } catch {
    return emptyCart()
  }
}

export function writeCartToStorage(cart: CartState): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart))
}

export const ORDER_STORAGE_KEY = 'noshly.lastOrder.v1'
