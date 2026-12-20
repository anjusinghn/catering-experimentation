import { useEffect, useRef } from 'react'
import type { ChartConfiguration } from 'chart.js'

/**
 * Browser-only Chart.js host. Chart.js is imported dynamically so SSR never
 * constructs a canvas chart. destroy() runs on unmount / config change.
 */
export function ReportChart({
  config,
  label,
}: {
  config: ChartConfiguration
  label: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    let cancelled = false
    let chart: { destroy: () => void } | null = null
    const canvas = canvasRef.current
    if (!canvas) return

    void import('chart.js/auto').then((mod) => {
      if (cancelled || !canvasRef.current) return
      const Chart = mod.default
      Chart.defaults.font.family = 'Manrope, Segoe UI, sans-serif'
      Chart.defaults.font.size = 11
      Chart.defaults.color = '#4b4b4b'
      Chart.defaults.borderColor = '#ececec'
      Chart.defaults.plugins.legend.labels.boxWidth = 10
      Chart.defaults.plugins.legend.labels.boxHeight = 10
      Chart.defaults.plugins.tooltip.backgroundColor = '#142018'
      Chart.defaults.plugins.tooltip.titleColor = '#ffffff'
      Chart.defaults.plugins.tooltip.bodyColor = '#ffffff'
      Chart.defaults.plugins.tooltip.cornerRadius = 6
      Chart.defaults.plugins.tooltip.padding = 8
      chart = new Chart(canvasRef.current, config)
    })

    return () => {
      cancelled = true
      chart?.destroy()
    }
  }, [config, label])

  return (
    <div className="report-chart" role="img" aria-label={label}>
      <canvas ref={canvasRef} />
    </div>
  )
}
