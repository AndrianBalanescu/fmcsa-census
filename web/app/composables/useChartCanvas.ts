import {
  Chart,
  ArcElement,
  BarController,
  BarElement,
  BubbleController,
  CategoryScale,
  DoughnutController,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PieController,
  PointElement,
  PolarAreaController,
  RadarController,
  RadialLinearScale,
  ScatterController,
  Tooltip,
  type ChartConfiguration,
  type ChartOptions,
  type ChartType,
  type Plugin,
  type TooltipItem,
} from 'chart.js'

let registered = false

export const CHART_COLORS = {
  ink: '#172b3a',
  muted: '#6b7e89',
  grid: '#e4eef2',
  green: '#008938',
  blue: '#1a56c4',
  slate: '#4d6472',
  teal: '#3d6f8a',
  rust: '#8a5344',
  sand: '#c4b48a',
  pale: '#b7c6ce',
  soft: '#f4f8fa',
  white: '#ffffff',
} as const

/** Rotating palette for multi-slice / multi-series lab charts. */
export const CHART_PALETTE = [
  '#008938',
  '#1a56c4',
  '#172b3a',
  '#8a5344',
  '#3d6f8a',
  '#c4843a',
  '#4d6472',
  '#7a2e3a',
  '#c4b48a',
  '#0c5d56',
] as const

function ensureRegistered() {
  if (registered) return
  Chart.register(
    ArcElement,
    BarController,
    BarElement,
    BubbleController,
    CategoryScale,
    DoughnutController,
    Filler,
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PieController,
    PointElement,
    PolarAreaController,
    RadarController,
    RadialLinearScale,
    ScatterController,
    Tooltip,
  )
  Chart.defaults.font.family = 'Inter, ui-sans-serif, system-ui, sans-serif'
  Chart.defaults.font.size = 11
  Chart.defaults.color = CHART_COLORS.muted
  registered = true
}

export function fmtNum(value: number | null | undefined, digits = 0): string {
  if (value == null || Number.isNaN(value)) return '—'
  return value.toLocaleString('en-US', {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  })
}

export function fmtPct(value: number | null | undefined, digits = 1): string {
  if (value == null || Number.isNaN(value)) return '—'
  return `${fmtNum(value, digits)}%`
}

export type AxisTooltipOpts = {
  xTitle?: string
  yTitle?: string
  yFmt?: (value: number) => string
  legend?: boolean
  stacked?: boolean
  yMin?: number
  yMax?: number
  beginAtZero?: boolean
  tooltipTitle?: (items: TooltipItem<ChartType>[]) => string
  tooltipLines?: (item: TooltipItem<ChartType>) => string | string[]
}

/** Shared dense axes + index tooltips for every stats chart. */
export function baseChartOptions(opts: AxisTooltipOpts = {}): ChartOptions {
  const yFmt = opts.yFmt ?? ((v: number) => fmtNum(v, 0))
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 280 },
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        display: opts.legend ?? false,
        position: 'bottom',
        labels: {
          boxWidth: 8,
          boxHeight: 8,
          padding: 4,
          color: CHART_COLORS.ink,
          font: { size: 10, weight: 600 },
        },
      },
      tooltip: {
        backgroundColor: CHART_COLORS.ink,
        titleColor: '#fff',
        bodyColor: '#d7e4ea',
        borderColor: '#2a4554',
        borderWidth: 1,
        padding: 10,
        displayColors: true,
        boxPadding: 4,
        titleFont: { size: 12, weight: 700 },
        bodyFont: { size: 11, family: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
        callbacks: {
          title: items => (opts.tooltipTitle ? opts.tooltipTitle(items) : (items[0]?.label ?? '')),
          label: item => {
            if (opts.tooltipLines) {
              const lines = opts.tooltipLines(item)
              return Array.isArray(lines) ? lines : [lines]
            }
            const raw = item.raw
            let value: number | null = null
            if (typeof raw === 'number') value = raw
            else if (Array.isArray(raw) && raw.length === 2) {
              return ` ${item.dataset.label ?? 'Range'}: ${yFmt(Number(raw[0]))} – ${yFmt(Number(raw[1]))}`
            }
            else if (raw && typeof raw === 'object' && 'y' in (raw as object)) {
              value = Number((raw as { y: number }).y)
            }
            return ` ${item.dataset.label ?? 'Value'}: ${yFmt(value ?? item.parsed.y ?? 0)}`
          },
        },
      },
    },
    scales: {
      x: {
        stacked: opts.stacked ?? false,
        title: opts.xTitle
          ? { display: true, text: opts.xTitle, color: CHART_COLORS.muted, font: { size: 10, weight: 600 } }
          : undefined,
        ticks: {
          maxRotation: 0,
          autoSkip: true,
          autoSkipPadding: 10,
          maxTicksLimit: 10,
          color: CHART_COLORS.muted,
          font: { size: 10 },
        },
        grid: { color: CHART_COLORS.grid, drawTicks: false },
        border: { color: CHART_COLORS.grid },
      },
      y: {
        stacked: opts.stacked ?? false,
        beginAtZero: opts.beginAtZero ?? false,
        min: opts.yMin,
        max: opts.yMax,
        title: opts.yTitle
          ? { display: true, text: opts.yTitle, color: CHART_COLORS.muted, font: { size: 10, weight: 600 } }
          : undefined,
        ticks: {
          color: CHART_COLORS.muted,
          font: { size: 10, family: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
          callback: value => yFmt(Number(value)),
        },
        grid: { color: CHART_COLORS.grid, drawTicks: false },
        border: { color: CHART_COLORS.grid },
      },
    },
  }
}

/** Horizontal dashed reference line at a fixed Y value. */
export function constantLinePlugin(y: number | null | undefined, label: string): Plugin {
  return {
    id: 'constantLine',
    afterDraw(chart) {
      if (y == null || !Number.isFinite(y)) return
      const { ctx, chartArea, scales } = chart
      const yScale = scales.y
      if (!yScale || !chartArea) return
      const py = yScale.getPixelForValue(y)
      if (py < chartArea.top || py > chartArea.bottom) return
      ctx.save()
      ctx.beginPath()
      ctx.setLineDash([4, 4])
      ctx.strokeStyle = CHART_COLORS.muted
      ctx.lineWidth = 1.2
      ctx.moveTo(chartArea.left, py)
      ctx.lineTo(chartArea.right, py)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = CHART_COLORS.muted
      ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText(label, chartArea.right - 2, py - 4)
      ctx.restore()
    },
  }
}

export function mountChart<TType extends ChartType = ChartType>(
  canvas: HTMLCanvasElement,
  config: ChartConfiguration<TType>,
): Chart<TType> {
  ensureRegistered()
  return new Chart(canvas, config)
}

export function replaceChartData(chart: Chart, config: ChartConfiguration) {
  chart.data = config.data
  chart.options = config.options ?? chart.options
  chart.update('none')
}

export function destroyChart(chart: Chart | null | undefined) {
  chart?.destroy()
}
