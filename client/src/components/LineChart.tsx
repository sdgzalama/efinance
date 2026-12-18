import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { compactNumber, money } from '../format'
import { useElementWidth } from '../hooks'

// One line on the chart.
export type ChartSeries = {
  name: string
  values: number[] // one value per label
  color: string
  dashed?: boolean // the "compare with" line is dashed, so it differs by more than colour
}

type Props = {
  labels: string[] // along the bottom, e.g. Mon … Sun
  series: ChartSeries[] // the first one is drawn on top
  description: string // what the chart shows, read out by screen readers
}

const HEIGHT = 260 // whole chart, including the day names at the bottom
const MARGIN = { top: 16, right: 20, bottom: 30, left: 52 } // room for the axis text
const GRIDLINES = 4 // lines above zero

// A clean gap between gridlines (1, 2, 2.5 or 5 × 10, 100, 1,000 …) so the top line is at
// or above the biggest value. 1,234,000 → 500,000 per line → scale 0 to 2,000,000.
function niceStep(biggest: number): number {
  const rough = biggest / GRIDLINES
  const power = 10 ** Math.floor(Math.log10(rough))
  const multiple = [1, 2, 2.5, 5, 10].find((m) => m * power >= rough) ?? 10
  return multiple * power
}

// A small line chart drawn with SVG (no chart library needed).
// Move the mouse over it, tap it on a phone, or use the ← → keys: a thin vertical line marks the
// day and a box lists every line's value for that day.
function LineChart({ labels, series, description }: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const width = useElementWidth(boxRef)
  const [active, setActive] = useState<number | null>(null) // the day being looked at

  const last = labels.length - 1
  const biggest = Math.max(0, ...series.flatMap((line) => line.values))
  const step = biggest > 0 ? niceStep(biggest) : 250 // no data yet: a 0 – 1,000 scale
  const top = step * GRIDLINES
  const ticks = Array.from({ length: GRIDLINES + 1 }, (_, i) => i * step)
  const tickText = (value: number) => (top >= 10_000 ? compactNumber(value) : value.toLocaleString('en-US'))

  // Value → position on screen.
  const plotWidth = Math.max(width - MARGIN.left - MARGIN.right, 0)
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom
  const x = (index: number) => MARGIN.left + (last > 0 ? (index * plotWidth) / last : plotWidth / 2)
  const y = (value: number) => MARGIN.top + plotHeight - (value / top) * plotHeight

  // The day nearest the pointer.
  function pick(event: PointerEvent<SVGRectElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    const position = ((event.clientX - box.left) / box.width) * last
    setActive(Math.min(last, Math.max(0, Math.round(position))))
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowRight') setActive((day) => (day === null ? 0 : Math.min(day + 1, last)))
    else if (event.key === 'ArrowLeft') setActive((day) => (day === null ? last : Math.max(day - 1, 0)))
    else if (event.key === 'Escape') setActive(null)
    else return
    event.preventDefault()
  }

  // The value box sits beside the vertical line, on whichever side has more room.
  const tooltipOnLeft = active !== null && x(active) > width / 2

  return (
    <div className="line-chart">
      <ul className="chart-legend">
        {series.map((line) => (
          <li key={line.name}>
            <LineKey color={line.color} dashed={line.dashed} />
            {line.name}
          </li>
        ))}
      </ul>

      <div
        ref={boxRef}
        className="line-chart-plot"
        tabIndex={0}
        role="group"
        aria-label={`${description}. Use the left and right arrow keys to read each day.`}
        onKeyDown={handleKey}
        onFocus={() => setActive((day) => day ?? 0)}
        onBlur={() => setActive(null)}
      >
        {width > 0 && (
          <svg width={width} height={HEIGHT} role="img" aria-label={description}>
            {/* Gridlines and the amounts on the left. */}
            {ticks.map((value) => (
              <g key={value}>
                <line
                  className="chart-grid"
                  x1={MARGIN.left}
                  x2={MARGIN.left + plotWidth}
                  y1={y(value)}
                  y2={y(value)}
                />
                <text className="chart-axis-text" x={MARGIN.left - 8} y={y(value)} textAnchor="end" dy="0.32em">
                  {tickText(value)}
                </text>
              </g>
            ))}

            {/* Day names along the bottom. */}
            {labels.map((label, index) => (
              <text key={label} className="chart-axis-text" x={x(index)} y={HEIGHT - 8} textAnchor="middle">
                {label}
              </text>
            ))}

            {/* The vertical line on the day being looked at. */}
            {active !== null && (
              <line className="chart-crosshair" x1={x(active)} x2={x(active)} y1={MARGIN.top} y2={MARGIN.top + plotHeight} />
            )}

            {/* The lines, last one first so the main line is drawn on top. */}
            {[...series].reverse().map((line) => (
              <g key={line.name}>
                <path
                  d={line.values.map((value, index) => `${index ? 'L' : 'M'}${x(index)},${y(value)}`).join('')}
                  fill="none"
                  stroke={line.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeDasharray={line.dashed ? '6 4' : undefined}
                />
                {line.values.map((value, index) => (
                  <circle
                    key={index}
                    cx={x(index)}
                    cy={y(value)}
                    r={index === active ? 5 : 4}
                    fill={line.color}
                    stroke="#fff" // a white ring keeps dots readable where lines cross
                    strokeWidth={2}
                  />
                ))}
              </g>
            ))}

            {/* An invisible layer over the whole plot catches the mouse and taps. */}
            <rect
              className="chart-hit-area"
              x={MARGIN.left}
              y={MARGIN.top}
              width={plotWidth}
              height={plotHeight}
              fill="transparent"
              onPointerMove={pick}
              onPointerDown={pick}
              onPointerLeave={(event) => event.pointerType === 'mouse' && setActive(null)}
            />
          </svg>
        )}

        {active !== null && width > 0 && (
          <div
            className="chart-tooltip"
            style={{
              left: x(active),
              top: MARGIN.top,
              transform: tooltipOnLeft ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)',
            }}
          >
            <div className="chart-tooltip-day">{labels[active]}</div>
            {series.map((line) => (
              <div className="chart-tooltip-row" key={line.name}>
                <LineKey color={line.color} dashed={line.dashed} />
                <strong>{money(line.values[active] ?? 0)}</strong>
                <span>{line.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// A short stroke in the line's colour (dashed for a dashed line), used in the legend and the value box.
function LineKey({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <svg className="chart-key" width="22" height="10" aria-hidden="true">
      <line x1="1" x2="21" y1="5" y2="5" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={dashed ? '5 3' : undefined} />
    </svg>
  )
}

export default LineChart
