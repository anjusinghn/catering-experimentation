import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { CartLine, CartState, MenuType } from '../data/types'
import {
  emptyCart,
  readCartFromStorage,
  writeCartToStorage,
} from '../lib/cart-storage'

interface CartContextValue {
  cart: CartState
  ready: boolean
  itemCount: number
  subtotalCents: number
  addItem: (line: Omit<CartLine, 'quantity'> & { quantity?: number }) => void
  setQuantity: (
    restaurantId: string,
    itemId: string,
    menuType: MenuType,
    quantity: number,
  ) => void
  removeItem: (restaurantId: string, itemId: string, menuType: MenuType) => void
  clear: () => void
}

const CartContext = createContext<CartContextValue | null>(null)

function lineKey(line: Pick<CartLine, 'restaurantId' | 'itemId' | 'menuType'>) {
  return `${line.restaurantId}::${line.menuType}::${line.itemId}`
}

export function CartProvider({ children }: { children: ReactNode }) {
  // Always start empty so SSR HTML matches the first client render.
  const [cart, setCart] = useState<CartState>(emptyCart)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setCart(readCartFromStorage())
    setReady(true)
  }, [])

  const persist = useCallback((next: CartState) => {
    setCart(next)
    writeCartToStorage(next)
  }, [])

  const addItem = useCallback(
    (incoming: Omit<CartLine, 'quantity'> & { quantity?: number }) => {
      const quantity = Math.max(1, incoming.quantity ?? 1)
      setCart((prev) => {
        const key = lineKey(incoming)
        const existing = prev.lines.find((line) => lineKey(line) === key)
        const lines = existing
          ? prev.lines.map((line) =>
              lineKey(line) === key
                ? { ...line, quantity: line.quantity + quantity }
                : line,
            )
          : [...prev.lines, { ...incoming, quantity }]
        const next = { lines }
        writeCartToStorage(next)
        return next
      })
    },
    [],
  )

  const setQuantity = useCallback(
    (
      restaurantId: string,
      itemId: string,
      menuType: MenuType,
      quantity: number,
    ) => {
      const key = lineKey({ restaurantId, itemId, menuType })
      setCart((prev) => {
        const nextQty = Math.floor(quantity)
        const lines =
          !Number.isFinite(nextQty) || nextQty <= 0
            ? prev.lines.filter((line) => lineKey(line) !== key)
            : prev.lines.map((line) =>
                lineKey(line) === key ? { ...line, quantity: nextQty } : line,
              )
        const next = { lines }
        writeCartToStorage(next)
        return next
      })
    },
    [],
  )

  const removeItem = useCallback(
    (restaurantId: string, itemId: string, menuType: MenuType) => {
      const key = lineKey({ restaurantId, itemId, menuType })
      setCart((prev) => {
        const next = {
          lines: prev.lines.filter((line) => lineKey(line) !== key),
        }
        writeCartToStorage(next)
        return next
      })
    },
    [],
  )

  const clear = useCallback(() => {
    persist(emptyCart())
  }, [persist])

  const itemCount = useMemo(
    () => cart.lines.reduce((sum, line) => sum + line.quantity, 0),
    [cart.lines],
  )

  const subtotalCents = useMemo(
    () =>
      cart.lines.reduce(
        (sum, line) => sum + line.priceCents * line.quantity,
        0,
      ),
    [cart.lines],
  )

  const value = useMemo(
    () => ({
      cart,
      ready,
      itemCount,
      subtotalCents,
      addItem,
      setQuantity,
      removeItem,
      clear,
    }),
    [
      cart,
      ready,
      itemCount,
      subtotalCents,
      addItem,
      setQuantity,
      removeItem,
      clear,
    ],
  )

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext)
  if (!ctx) {
    throw new Error('useCart must be used within CartProvider')
  }
  return ctx
}
