import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from 'react'
import {
  dispatchAnalyticsEvent,
  getAnalyticsCollector,
} from '../lib/analytics/collector'
import type { AnalyticsProperties, BrowserEventName } from '../lib/analytics/schema'
import { LAYOUT_COOKIE, isPreviewAllowed, parseLayout } from '../lib/layout'

type AnalyticsContextValue = {
  track: (
    target: EventTarget,
    name: BrowserEventName,
    properties?: AnalyticsProperties,
  ) => string
  contextToken: string | null
  setContextToken: (token: string | null) => void
}

const AnalyticsContext = createContext<AnalyticsContextValue | null>(null)

function readPreviewCookie(): boolean {
  if (typeof document === 'undefined') return false
  if (!isPreviewAllowed()) return false
  const match = document.cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${LAYOUT_COOKIE}=`))
  if (!match) return false
  return Boolean(parseLayout(match.slice(LAYOUT_COOKIE.length + 1)))
}

export function AnalyticsProvider({
  children,
  contextToken = null,
  enabled = true,
}: {
  children: ReactNode
  contextToken?: string | null
  enabled?: boolean
}) {
  const tokenRef = useRef(contextToken)

  useEffect(() => {
    const preview = readPreviewCookie()
    const collector = getAnalyticsCollector({
      enabled: enabled && !preview,
      getContextToken: () => tokenRef.current,
    })
    collector.setEnabled(enabled && !preview)
    collector.start()
    return () => {
      collector.stop()
    }
  }, [enabled])

  const value: AnalyticsContextValue = {
    contextToken: tokenRef.current,
    setContextToken: (token) => {
      tokenRef.current = token
    },
    track: (target, name, properties) =>
      dispatchAnalyticsEvent(target, name, properties, tokenRef.current),
  }

  return (
    <AnalyticsContext.Provider value={value}>
      {children}
    </AnalyticsContext.Provider>
  )
}

export function useBindAnalyticsToken(token: string | null) {
  const ctx = useContext(AnalyticsContext)
  useEffect(() => {
    if (!ctx) return
    ctx.setContextToken(token)
    return () => ctx.setContextToken(null)
  }, [ctx, token])
}

export function useAnalytics() {
  const ctx = useContext(AnalyticsContext)
  if (!ctx) {
    return {
      contextToken: null,
      track: (
        target: EventTarget,
        name: BrowserEventName,
        properties?: AnalyticsProperties,
      ) => dispatchAnalyticsEvent(target, name, properties, null),
    }
  }
  return ctx
}
