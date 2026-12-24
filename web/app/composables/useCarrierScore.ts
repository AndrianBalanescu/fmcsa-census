import { computed, watch, type MaybeRefOrGetter, toValue } from 'vue'
import { exactCount, formatFitCount, signedPoints } from '~/composables/useCarrierPresentation'
import { CATEGORY_GAPS, categoryCellMap, categoryHits } from '~/composables/useCategoryGaps'
import { filePoints, meanFilePoints } from '~/composables/useFilePoints'
import type { CarrierSearchResult, SnapshotOosMarket } from '~/composables/useDuckDB'
import { requestVinSeen, trailerSeenMark, vinSeenCount, vinSeenMark } from '~/composables/useVinSeen'

export type ScoreTone = 'clean' | 'marked' | 'same' | 'none'
export type ScoreGlyph = 'truck' | 'trailer' | 'driver' | 'cdl' | 'insp' | 'crash' | 'viol'

export interface ScoreRow {
  id: string
  glyph: ScoreGlyph
  name: string
  count: string
  rate: string
  gap: string
  title: string
  tone: ScoreTone
  hue: 'fleet' | 'driver' | 'crash' | 'plain'
}

export const SHORT_CAT = CATEGORY_GAPS.map(item => item.short)

export const exact = exactCount
export const signed = signedPoints

export function scoreTone(n: number | null): ScoreTone {
  if (n == null || !Number.isFinite(n)) return 'none'
  if (n > 0) return 'clean'
  if (n < 0) return 'marked'
  return 'same'
}

/** Alias kept for the lab components that named the same function toneOf. */
export const toneOf = scoreTone

export function splitRate(rate: string): { num: string; unit: string } {
  const match = rate.match(/^(.*?)(%|\/100|\/insp)$/)
  if (!match) return { num: rate, unit: '' }
  return { num: match[1] || '', unit: match[2] || '' }
}

export function fitCh(text: string): Record<string, string> {
  return { '--ch': String(Math.max(1, text.length)) }
}

function trailerCount(dot: number): string {
  const mark = trailerSeenMark(dot)
  if (!mark) return '—'
  const n = Number(mark.text.replace(/,/g, ''))
  return Number.isFinite(n) ? formatFitCount(n) : mark.text
}

export function useCarrierScore(
  carrier: MaybeRefOrGetter<CarrierSearchResult>,
  market: MaybeRefOrGetter<SnapshotOosMarket | null | undefined>,
) {
  watch(() => toValue(carrier).dot, dot => { if (dot) requestVinSeen(dot) }, { immediate: true })

  // One evaluation per signal change. The groups, the shipped block, and the
  // rank cells all read the same category lookup and the same file points.
  const model = computed(() => {
    const c = toValue(carrier)
    const pool = toValue(market)
    const cells = categoryCellMap(c, pool)
    const cellOf = (n: number) => cells.byN.get(n)

    function stopShare(key: 'unsafe' | 'hos' | 'maint' | 'drugs' | 'hazmat' | 'fitness'): { count: string, rate: string, title: string } {
      const stops = categoryHits.value.get(c.dot)
      if (!stops) return { count: '…', rate: '', title: 'Roadside stop counts are still loading.' }
      if (stops.stops < 1) return { count: '0', rate: '', title: 'No roadside stops in this file, so this category has no share.' }
      const hits = stops[key]
      const rate = `${((100 * hits) / stops.stops).toFixed(1)}%`
      return {
        count: exact(hits),
        rate,
        title: `${exact(hits)} of ${exact(stops.stops)} roadside stops had this violation. The printed share is the recorded share.`,
      }
    }

    const vin = vinSeenMark(c.dot, c.power_units)
    const vinCount = vinSeenCount(c.dot)
    const trailer = trailerSeenMark(c.dot)
    const vehicleGap = filePoints(c.vehicle_insp, c.vehicle_oos, c.vehicle_oos_rate, pool?.vehicleRate)
    const driverGap = filePoints(c.driver_insp, c.driver_oos, c.driver_oos_rate, pool?.driverRate)
    const avg = meanFilePoints(vehicleGap, driverGap)
    const vehN = c.vehicle_insp ?? 0
    const drvN = c.driver_insp ?? 0
    const inspN = c.insp_total ?? 0
    const crash = cellOf(2)
    const crashGap = !crash || crash.text === '—' ? null : Number(crash.text.replace('−', '-').replace('+', ''))
    const rank = (n: number, id: string, glyph: ScoreGlyph, name: string, hue: ScoreRow['hue'], sample: { count: string, rate: string, title: string }): ScoreRow => {
      const cell = cellOf(n)
      return {
        id, glyph, name, hue,
        count: sample.count,
        rate: sample.rate,
        gap: cell?.text || '—',
        title: `${sample.title} ${cell?.title || ''}`.trim(),
        tone: cell?.tone || 'none',
      }
    }

    const fleet: ScoreRow[] = [
      {
        id: 'fleet', glyph: 'truck', name: 'Fleet', hue: 'fleet',
        count: exact(c.power_units),
        rate: '',
        gap: '',
        title: `Power units on the MCS-150 filing, including tractors, straight trucks, and buses. ${exact(c.power_units)}.`,
        tone: 'none',
      },
      {
        id: 'seen', glyph: 'truck', name: 'Insp. VINs', hue: 'fleet',
        count: vinCount == null ? '…' : (vin?.text || exact(vinCount)),
        rate: vinCount == null ? '…' : (vin?.pct || '—'),
        gap: '',
        title: vin?.title || 'Distinct VINs seen on inspections, divided by filed power units. Still loading, or the VIN read failed. Not an out-of-service rate.',
        tone: 'none',
      },
      {
        id: 'vinsp', glyph: 'insp', name: 'Vehicle insp', hue: 'fleet',
        count: exact(c.vehicle_insp),
        rate: vehN > 0 && c.vehicle_oos_rate != null ? `${c.vehicle_oos_rate.toFixed(1)}%` : '',
        gap: signed(vehicleGap),
        title: vehN < 1 ? 'No vehicle inspections in this 24-month file.' : `Vehicle out-of-service share on ${exact(vehN)} vehicle inspections. A plus is cleaner than the pool.`,
        tone: scoreTone(vehicleGap),
      },
      rank(4, 'maint', 'truck', 'Maint', 'fleet', stopShare('maint')),
      rank(6, 'hazmat', 'truck', 'Hazmat', 'fleet', stopShare('hazmat')),
      {
        id: 'crash', glyph: 'crash', name: 'Crash', hue: 'crash',
        count: exact(c.crash_total),
        rate: inspN > 0 ? `${((100 * (c.crash_total ?? 0)) / inspN).toFixed(1)}/100` : '',
        gap: signed(crashGap),
        title: crash?.title || 'Crash gap uses every inspection in the 24-month file.',
        tone: scoreTone(crashGap),
      },
      {
        id: 'trl', glyph: 'trailer', name: 'Trailers', hue: 'plain',
        count: trailer ? trailer.text : '—',
        rate: '',
        gap: '',
        title: trailer?.title || 'Trailer VINs seen. There is no filed trailer count.',
        tone: 'none',
      },
    ]

    const driver: ScoreRow[] = [
      {
        id: 'drivers', glyph: 'driver', name: 'Drivers', hue: 'driver',
        count: exact(c.drivers), rate: '', gap: '',
        title: `Total drivers on the MCS-150 filing. ${exact(c.drivers)}.`,
        tone: 'none',
      },
      {
        id: 'cdl', glyph: 'cdl', name: 'CDL', hue: 'driver',
        count: exact(c.total_cdl), rate: '', gap: '',
        title: `CDL holders on the MCS-150 filing. ${exact(c.total_cdl)}.`,
        tone: 'none',
      },
      {
        id: 'dinsp', glyph: 'insp', name: 'Driver insp', hue: 'driver',
        count: exact(c.driver_insp),
        rate: drvN > 0 && c.driver_oos_rate != null ? `${c.driver_oos_rate.toFixed(1)}%` : '',
        gap: signed(driverGap),
        title: drvN < 1 ? 'No driver inspections in this 24-month file.' : `Driver out-of-service share on ${exact(drvN)} driver inspections. A plus is cleaner than the pool.`,
        tone: scoreTone(driverGap),
      },
      rank(1, 'unsafe', 'driver', 'Unsafe', 'driver', stopShare('unsafe')),
      rank(3, 'hos', 'driver', 'Hours', 'driver', stopShare('hos')),
      rank(5, 'drugs', 'driver', 'Drugs', 'driver', stopShare('drugs')),
      rank(7, 'fitness', 'driver', 'Fitness', 'driver', stopShare('fitness')),
    ]

    const rest: ScoreRow[] = [
      {
        id: 'viol', glyph: 'viol', name: 'Viol', hue: 'plain',
        count: exact(c.viol_total),
        rate: inspN > 0 ? `${((c.viol_total ?? 0) / inspN).toFixed(1)}/insp` : '',
        gap: '',
        title: 'Citation counts on inspections. One inspection can carry several, so this can be above 1. It is not a percent.',
        tone: 'none',
      },
      {
        id: 'avg', glyph: 'insp', name: 'AVG', hue: 'plain',
        count: '',
        rate: '',
        gap: signed(avg) || '—',
        title: avg == null ? 'AVG stays blank until both inspection rows have a comparison.' : `AVG ${signed(avg)}. The mean of the vehicle gap and the driver gap only.`,
        tone: scoreTone(avg),
      },
    ]

    const groups = { fleet, driver, rest }

    const shipped = {
      seenText: vinCount == null ? (vin?.text || '…') : formatFitCount(vinCount),
      seenTone: vin?.tone || '',
      seenPct: vin?.pct || (vin ? '—' : '…'),
      seenTitle: vin?.title || 'Seen VINs divided by filed power units. Still loading, or the VIN read failed. Not an out-of-service rate.',
      fleet: formatFitCount(c.power_units),
      vinsp: formatFitCount(c.vehicle_insp),
      vinspViol: formatFitCount(c.vehicle_viol_total),
      vinspOos: formatFitCount(c.vehicle_oos),
      vinspOosHit: (c.vehicle_oos ?? 0) > 0,
      vinspTitle: (c.vehicle_insp ?? 0) < 1
        ? `No vehicle inspections in this 24-month file. Vehicle violations: ${exact(c.vehicle_viol_total)}. Vehicle out-of-service: ${exact(c.vehicle_oos)}.`
        : `Vehicle inspections, levels 1, 2, 5, and 6. ${exact(c.vehicle_insp)}. Vehicle violations: ${exact(c.vehicle_viol_total)}. Vehicle out-of-service: ${exact(c.vehicle_oos)}.`,
      drivers: formatFitCount(c.drivers),
      dinsp: formatFitCount(c.driver_insp),
      dinspViol: formatFitCount(c.driver_viol_total),
      dinspOos: formatFitCount(c.driver_oos),
      dinspOosHit: (c.driver_oos ?? 0) > 0,
      dinspTitle: (c.driver_insp ?? 0) < 1
        ? `No driver inspections in this 24-month file. Driver violations: ${exact(c.driver_viol_total)}. Driver out-of-service: ${exact(c.driver_oos)}.`
        : `Driver inspections, levels 1, 2, 3, and 6. ${exact(c.driver_insp)}. Driver violations: ${exact(c.driver_viol_total)}. Driver out-of-service: ${exact(c.driver_oos)}.`,
      cdl: formatFitCount(c.total_cdl),
      crash: formatFitCount(c.crash_total),
      viol: formatFitCount(c.viol_total),
      trailers: trailerCount(c.dot),
      trailerTitle: trailer?.title || 'Trailer VINs seen. There is no filed trailer count.',
      vehGap: signed(vehicleGap) || '—',
      drvGap: signed(driverGap) || '—',
      avg: signed(avg) || '—',
      vehTone: scoreTone(vehicleGap),
      drvTone: scoreTone(driverGap),
      avgTone: scoreTone(avg),
    }

    const receipts = {
      fleet: fleet.filter(row => row.id === 'fleet' || row.id === 'seen' || row.id === 'vinsp'),
      driver: driver.filter(row => row.id === 'drivers' || row.id === 'cdl' || row.id === 'dinsp'),
      crash: fleet.find(row => row.id === 'crash')!,
      trailer: fleet.find(row => row.id === 'trl')!,
      viol: rest.find(row => row.id === 'viol')!,
      avg: rest.find(row => row.id === 'avg')!,
    }

    return { groups, cats: cells.list, shipped, receipts }
  })

  return {
    groups: computed(() => model.value.groups),
    cats: computed(() => model.value.cats),
    fleetReceipts: computed(() => model.value.receipts.fleet),
    driverReceipts: computed(() => model.value.receipts.driver),
    crashReceipt: computed(() => model.value.receipts.crash),
    trailerReceipt: computed(() => model.value.receipts.trailer),
    violReceipt: computed(() => model.value.receipts.viol),
    avgReceipt: computed(() => model.value.receipts.avg),
    shipped: computed(() => model.value.shipped),
  }
}
