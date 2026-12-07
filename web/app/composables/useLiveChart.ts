import { nextTick, onMounted, onUnmounted, ref, watch, type Ref, type WatchSource } from 'vue'
import type { Chart, ChartConfiguration } from 'chart.js'
import { destroyChart, mountChart } from '~/composables/useChartCanvas'

/** Mount/destroy a Chart.js canvas when deps change. */
export function useLiveChart(
  canvas: Ref<HTMLCanvasElement | null>,
  build: () => ChartConfiguration | null,
  deps: WatchSource[] = [],
) {
  let chart: Chart | null = null

  async function paint() {
    await nextTick()
    destroyChart(chart)
    chart = null
    if (!canvas.value) return
    const config = build()
    if (!config) return
    chart = mountChart(canvas.value, config)
  }

  onMounted(() => { void paint() })
  onUnmounted(() => {
    destroyChart(chart)
    chart = null
  })
  if (deps.length) watch(deps, () => { void paint() }, { deep: true })

  return { paint, chart: () => chart }
}

export function useViewToggle(views: { id: string; label: string }[], initial?: string) {
  const view = ref(initial ?? views[0]?.id ?? '')
  return { view, views }
}
