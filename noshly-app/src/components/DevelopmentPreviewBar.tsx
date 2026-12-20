import { useNavigate } from '@tanstack/react-router'
import type { PreviewLayout } from '../data/types'
import { LAYOUT_COOKIE } from '../lib/layout'

function persistLayoutCookie(layout: PreviewLayout) {
  if (typeof document === 'undefined') return
  document.cookie = `${LAYOUT_COOKIE}=${layout}; Path=/; Max-Age=604800; SameSite=Lax`
}

export function DevelopmentPreviewBar({
  layout,
  visible,
}: {
  layout: PreviewLayout
  visible: boolean
}) {
  const navigate = useNavigate()

  if (!visible) return null

  function setLayout(next: PreviewLayout) {
    persistLayoutCookie(next)
    void navigate({
      to: '.',
      search: { layout: next },
    })
  }

  return (
    <div className="dev-bar" role="region" aria-label="Development layout preview">
      <div className="dev-bar__inner">
        <p style={{ margin: 0 }}>
          <strong>Dev preview</strong> — local only; ignored in production.
          When active (cookie set), real experiment enrollment is skipped.
          Current:{' '}
          <span className="dev-bar__pill">
            {layout === 'control' ? 'Control (A)' : 'Treatment (B)'}
          </span>
        </p>
        <div className="dev-bar__actions">
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => setLayout('control')}
          >
            Preview control
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => setLayout('treatment')}
          >
            Preview treatment
          </button>
        </div>
      </div>
    </div>
  )
}
