// Spending pace: cumulative spending (budgeted categories) day by day, against
// the monthly budget (a flat reference line) and an even pace (a diagonal from
// zero to the budget on the last day). Inline SVG, no chart library.
//
// Dataviz rules applied: one series in a validated colour (--color-series), 2px
// line with round joins, a faint area under it, recessive grid, reference lines
// labelled directly (one series, so no legend box), a crosshair + tooltip on
// hover and on the arrow keys, and a table view of the same numbers.
import { useEffect, useMemo, useRef, useState } from 'react'
import { formatYen } from '../format'
import { useT } from '../i18n'

export interface PacePoint {
  day: number // 1..daysInMonth
  spent: number // cumulative yen at the end of that day
}

interface Props {
  points: PacePoint[] // day 1 up to today (or the whole month)
  daysInMonth: number
  budget: number
  monthLabel: string
}

const HEIGHT = 260
const PAD = { top: 20, right: 16, bottom: 30, left: 72 }

// 1, 2 or 5 × 10^n: steps people read without effort.
function niceStep(max: number, ticks: number) {
  const raw = max / ticks
  const pow = 10 ** Math.floor(Math.log10(raw))
  const unit = raw / pow
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow
}

export function PaceChart({ points, daysInMonth, budget, monthLabel }: Props) {
  const { t, locale } = useT()
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(720)
  const [active, setActive] = useState<number | null>(null) // index into points

  // Measure the container so text stays at its real size (no viewBox stretching).
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const geo = useMemo(() => {
    const top = Math.max(budget, ...points.map((p) => p.spent)) * 1.08 || 1
    const step = niceStep(top, 4)
    const yMax = Math.ceil(top / step) * step
    const innerW = width - PAD.left - PAD.right
    const innerH = HEIGHT - PAD.top - PAD.bottom
    const x = (day: number) => PAD.left + (day / daysInMonth) * innerW
    const y = (yen: number) => PAD.top + innerH - (yen / yMax) * innerH
    const yTicks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step)
    const xTicks = [1, 8, 15, 22, daysInMonth].filter((d, i, a) => d <= daysInMonth && a.indexOf(d) === i)
    // The line starts at zero on day 0, so day 1 already shows a slope.
    const path = [`M${x(0)},${y(0)}`, ...points.map((p) => `L${x(p.day)},${y(p.spent)}`)].join(' ')
    const last = points[points.length - 1]
    const area = last ? `${path} L${x(last.day)},${y(0)} Z` : ''
    return { x, y, yTicks, xTicks, path, area, innerW, innerH }
  }, [points, daysInMonth, budget, width])

  const evenPace = (day: number) => Math.round((budget * day) / daysInMonth)
  const shortYen = (n: number) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'JPY', notation: 'compact', maximumFractionDigits: 1 }).format(n)

  // Pointer: pick the nearest day under the cursor.
  function onPointerMove(e: React.PointerEvent<SVGRectElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const day = Math.round(((e.clientX - box.left) / box.width) * daysInMonth)
    const i = points.findIndex((p) => p.day >= Math.max(1, day))
    setActive(i === -1 ? points.length - 1 : i)
  }

  // Keyboard: the arrow keys walk the days, like the pointer does.
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!points.length) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      const cur = active ?? points.length - 1
      setActive(Math.min(points.length - 1, Math.max(0, cur + (e.key === 'ArrowRight' ? 1 : -1))))
    } else if (e.key === 'Escape') {
      setActive(null)
    }
  }

  const a = active !== null ? points[active] : null
  const last = points[points.length - 1]
  // Keep the tooltip inside the chart; 240px covers the widest label in any language.
  const tipLeft = a ? Math.min(Math.max(geo.x(a.day) - 110, 0), width - 240) : 0

  return (
    <div className="space-y-3">
      <div
        ref={wrapRef}
        className="chart relative"
        tabIndex={0}
        role="group"
        aria-label={t('chart.aria', { month: monthLabel, amount: formatYen(budget, locale) })}
        aria-describedby="pace-keys"
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
      >
        <p id="pace-keys" className="visually-hidden">{t('chart.keys')}</p>
        <svg width={width} height={HEIGHT} aria-hidden="true" className="block">
          <defs>
            <linearGradient id="pace-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-series)" stopOpacity="0.32" />
              <stop offset="100%" stopColor="var(--color-series)" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Recessive grid and y-axis labels */}
          {geo.yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={width - PAD.right} y1={geo.y(v)} y2={geo.y(v)} className="chart-grid" />
              <text x={PAD.left - 10} y={geo.y(v)} dy="0.32em" textAnchor="end" className="chart-axis">
                {shortYen(v)}
              </text>
            </g>
          ))}
          {geo.xTicks.map((d) => (
            <text key={d} x={geo.x(d)} y={HEIGHT - 8} textAnchor="middle" className="chart-axis">
              {d}
            </text>
          ))}

          {/* Reference lines, labelled where they are drawn */}
          <line x1={geo.x(0)} y1={geo.y(0)} x2={geo.x(daysInMonth)} y2={geo.y(budget)} className="chart-pace" />
          <text x={geo.x(daysInMonth * 0.62)} y={geo.y(evenPace(daysInMonth * 0.62))} dy="1.4em" className="chart-label" textAnchor="middle">
            {t('chart.evenPace')}
          </text>
          <line x1={PAD.left} x2={width - PAD.right} y1={geo.y(budget)} y2={geo.y(budget)} className="chart-budget" />
          <text x={PAD.left + 6} y={geo.y(budget)} dy="-0.6em" className="chart-label chart-label--strong">
            {t('chart.budget', { amount: formatYen(budget, locale) })}
          </text>

          {/* The series: area, then the 2px line on top */}
          {points.length > 0 && (
            <>
              <path d={geo.area} fill="url(#pace-fill)" className="chart-area" />
              {/* pathLength=1 lets CSS draw the line with a dash offset of 1 → 0 */}
              <path d={geo.path} pathLength={1} className="chart-series" />
              {/* End marker: where the month stands today */}
              <circle cx={geo.x(last.day)} cy={geo.y(last.spent)} r={5} className="chart-dot chart-dot--end" />
            </>
          )}

          {/* Crosshair */}
          {a && (
            <g>
              <line x1={geo.x(a.day)} x2={geo.x(a.day)} y1={PAD.top} y2={PAD.top + geo.innerH} className="chart-crosshair" />
              <circle cx={geo.x(a.day)} cy={geo.y(a.spent)} r={6} className="chart-dot chart-dot--active" />
            </g>
          )}

          {/* Hit area larger than the line: the whole plot */}
          <rect
            x={PAD.left}
            y={PAD.top}
            width={geo.innerW}
            height={geo.innerH}
            fill="transparent"
            onPointerMove={onPointerMove}
            onPointerLeave={() => setActive(null)}
          />
        </svg>

        {a && (
          <div className="chart-tip" style={{ left: tipLeft }} role="status">
            <p className="font-display text-sm font-semibold text-ink">{t('chart.day', { day: a.day })}</p>
            <p className="mt-1 flex justify-between gap-4 text-sm">
              <span className="text-muted">{t('chart.spentSoFar')}</span>
              <span className="num text-ink">{formatYen(a.spent, locale)}</span>
            </p>
            <p className="flex justify-between gap-4 text-sm">
              <span className="text-muted">{t('chart.evenPace')}</span>
              <span className="num text-ink">{formatYen(evenPace(a.day), locale)}</span>
            </p>
          </div>
        )}
      </div>

      {/* The same numbers as a table, for screen readers and for checking values */}
      <details className="text-sm">
        <summary className="cursor-pointer font-display font-semibold text-muted hover:text-ink">{t('chart.showTable')}</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="ledger">
            <thead>
              <tr>
                <th scope="col">{t('chart.colDay')}</th>
                <th scope="col" className="num">{t('chart.spentSoFar')}</th>
                <th scope="col" className="num">{t('chart.evenPace')}</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.day}>
                  <td>{p.day}</td>
                  <td className="num">{formatYen(p.spent, locale)}</td>
                  <td className="num">{formatYen(evenPace(p.day), locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
