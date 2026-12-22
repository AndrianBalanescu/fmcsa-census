<script setup lang="ts">
import { computed, watch } from 'vue'
import StatGlyph from '~/components/StatGlyph.vue'
import { carrierHeadline, formatFitCount } from '~/composables/useCarrierPresentation'
import { categoryCells } from '~/composables/useCategoryGaps'
import { FILE_POINTS_FLOOR, filePoints, meanFilePoints } from '~/composables/useFilePoints'
import type { CarrierSearchResult, SnapshotOosMarket } from '~/composables/useDuckDB'
import { requestVinSeen, trailerSeenMark, vinSeenMark } from '~/composables/useVinSeen'

const props = defineProps<{
  carrier: CarrierSearchResult
  market: SnapshotOosMarket | null
  width: number
}>()

watch(() => props.carrier.dot, dot => { if (dot) requestVinSeen(dot) }, { immediate: true })

type Tone = 'clean' | 'marked' | 'same' | 'none'
type Glyph = 'truck' | 'trailer' | 'driver' | 'cdl' | 'insp' | 'crash' | 'viol'

interface Line {
  id: string
  glyph: Glyph
  name: string
  count: string
  exact: string
  countTitle: string
  rate: string
  rateTitle: string
  gap: string
  gapTitle: string
  tone: Tone
  hue: 'fleet' | 'driver' | 'crash' | 'plain'
}

function fit(value: number | null | undefined): string {
  return formatFitCount(value)
}

function exact(value: number | null | undefined): string {
  if (value == null || Number.isNaN(Number(value))) return '—'
  return Number(value).toLocaleString('en-US')
}

function signed(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return ''
  if (n === 0) return '0.0'
  return `${n > 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`
}

function toneOf(n: number | null): Tone {
  if (n == null || !Number.isFinite(n)) return 'none'
  if (n > 0) return 'clean'
  if (n < 0) return 'marked'
  return 'same'
}

function shrink(n: number): string {
  if (n < 1 || n >= FILE_POINTS_FLOOR) return ''
  const missing = FILE_POINTS_FLOOR - n
  return ` Fewer than ${FILE_POINTS_FLOOR} inspections, so the color uses a denominator of ${FILE_POINTS_FLOOR}, with ${missing} ${missing === 1 ? 'inspection' : 'inspections'} added at the pool share. The printed percent is the recorded share.`
}

function scaleOf(company: number | null, pool: number | null, floor: number): number {
  return Math.max(floor, company ?? 0, pool ?? 0) * 1.2
}

function pctOf(value: number | null, scale: number): string {
  if (value == null || !Number.isFinite(value) || scale <= 0) return '0%'
  return `${Math.max(0, Math.min(100, (value / scale) * 100)).toFixed(1)}%`
}

const lines = computed<Line[]>(() => {
  const c = props.carrier
  const market = props.market
  const vin = vinSeenMark(c.dot, c.power_units)
  const trailer = trailerSeenMark(c.dot)
  const vehicleGap = filePoints(c.vehicle_insp, c.vehicle_oos, c.vehicle_oos_rate, market?.vehicleRate)
  const driverGap = filePoints(c.driver_insp, c.driver_oos, c.driver_oos_rate, market?.driverRate)
  const crashCell = categoryCells(c, market).find(cell => cell.n === 2)
  const crashGap = !crashCell || crashCell.text === '—' ? null : Number(crashCell.text.replace('−', '-').replace('+', ''))
  const avg = meanFilePoints(vehicleGap, driverGap)
  const vehN = c.vehicle_insp ?? 0
  const drvN = c.driver_insp ?? 0
  const inspN = c.insp_total ?? 0
  const crashes = c.crash_total ?? 0
  const viols = c.viol_total ?? 0
  const pool = (rate: number | null | undefined, base: number | null | undefined, unit: string) =>
    rate == null ? 'The pool for this file is not loaded.' : `This file's pooled share is ${rate.toFixed(1)}${unit} across ${exact(base)} inspections.`
  const vehRate = vehN > 0 && c.vehicle_oos_rate != null && Number.isFinite(c.vehicle_oos_rate) ? `${c.vehicle_oos_rate.toFixed(1)}%` : ''
  const drvRate = drvN > 0 && c.driver_oos_rate != null && Number.isFinite(c.driver_oos_rate) ? `${c.driver_oos_rate.toFixed(1)}%` : ''
  const per100 = inspN > 0 ? `${((crashes / inspN) * 100).toFixed(1)}/100` : ''
  const perInsp = inspN > 0 ? `${(viols / inspN).toFixed(1)}/insp` : ''
  const noPool = market == null ? ' The pooled rates did not load, so the comparison stays blank.' : ''

  return [
    {
      id: 'fleet', glyph: 'truck', name: 'Fleet', hue: 'fleet',
      count: fit(c.power_units), exact: exact(c.power_units),
      countTitle: `Power units on the MCS-150 filing, including tractors, straight trucks, and buses. ${exact(c.power_units)}.`,
      rate: vin?.pct || (vin ? '—' : '…'),
      rateTitle: vin?.title || 'Seen VINs divided by filed power units. Still loading, or the VIN read failed. Not an out-of-service rate.',
      gap: '', gapTitle: 'A filing count has no pool gap.', tone: 'none',
    },
    {
      id: 'drivers', glyph: 'driver', name: 'Drivers', hue: 'driver',
      count: fit(c.drivers), exact: exact(c.drivers),
      countTitle: `Total drivers on the MCS-150 filing. ${exact(c.drivers)}.`,
      rate: '', rateTitle: 'No rate. A driver count has no inspection denominator and no pool share on this row.',
      gap: '', gapTitle: '', tone: 'none',
    },
    {
      id: 'cdl', glyph: 'cdl', name: 'CDL', hue: 'driver',
      count: fit(c.total_cdl), exact: exact(c.total_cdl),
      countTitle: `CDL holders on the MCS-150 filing. ${exact(c.total_cdl)}.`,
      rate: '', rateTitle: 'No rate. CDL is a filing count.',
      gap: '', gapTitle: '', tone: 'none',
    },
    {
      id: 'trl', glyph: 'trailer', name: 'Trailers', hue: 'plain',
      count: trailer ? trailer.text : '—', exact: trailer ? trailer.text : '—',
      countTitle: trailer?.title || 'No trailer VINs on this row, or that file is still loading. Zero stays off the published list. There is no filed trailer count.',
      rate: '', rateTitle: 'No percent. There is no filed trailer count to divide by.',
      gap: '', gapTitle: '', tone: 'none',
    },
    {
      id: 'vinsp', glyph: 'insp', name: 'Vehicle insp', hue: 'fleet',
      count: fit(c.vehicle_insp), exact: exact(c.vehicle_insp),
      countTitle: `Vehicle inspections, levels 1, 2, 5, and 6. ${exact(c.vehicle_insp)}. Vehicle out-of-service results: ${exact(c.vehicle_oos)}.`,
      rate: vehRate,
      rateTitle: vehN < 1
        ? 'No vehicle inspections in this 24-month file, so there is no out-of-service share.'
        : `Vehicle out-of-service share ${vehRate || '—'} on ${exact(vehN)} vehicle inspections. ${pool(market?.vehicleRate, market?.vehicleInsp, '%')}${shrink(vehN)} A plus means more of these inspections were clean of a vehicle out-of-service mark than the file.${noPool}`,
      gap: signed(vehicleGap),
      gapTitle: vehicleGap == null ? 'No vehicle comparison.' : `Pool minus this share: ${signed(vehicleGap)}.`,
      tone: toneOf(vehicleGap),
    },
    {
      id: 'dinsp', glyph: 'insp', name: 'Driver insp', hue: 'driver',
      count: fit(c.driver_insp), exact: exact(c.driver_insp),
      countTitle: `Driver inspections, levels 1, 2, 3, and 6. ${exact(c.driver_insp)}. Driver out-of-service results: ${exact(c.driver_oos)}.`,
      rate: drvRate,
      rateTitle: drvN < 1
        ? 'No driver inspections in this 24-month file, so there is no out-of-service share.'
        : `Driver out-of-service share ${drvRate || '—'} on ${exact(drvN)} driver inspections. ${pool(market?.driverRate, market?.driverInsp, '%')}${shrink(drvN)} A plus means more of these inspections were clean of a driver out-of-service mark than the file.${noPool}`,
      gap: signed(driverGap),
      gapTitle: driverGap == null ? 'No driver comparison.' : `Pool minus this share: ${signed(driverGap)}.`,
      tone: toneOf(driverGap),
    },
    {
      id: 'crash', glyph: 'crash', name: 'Crash', hue: 'crash',
      count: fit(c.crash_total), exact: exact(c.crash_total),
      countTitle: `Reported crash involvements in the 24-month file. ${exact(c.crash_total)}.`,
      rate: per100,
      rateTitle: inspN < 1
        ? 'No inspections in the 24-month file, so crashes have no rate.'
        : `${exact(crashes)} crash rows per ${exact(inspN)} inspections, ${per100}. The denominator is every inspection in that file, not the vehicle-inspection count. ${market?.crashRate == null ? 'The crash pool is not loaded.' : `The pool is ${market.crashRate.toFixed(1)} per 100.`} ${signed(crashGap) ? `Pool minus this rate: ${signed(crashGap)}.` : ''}`,
      gap: signed(crashGap),
      gapTitle: crashGap == null ? 'No crash comparison.' : `Crashes per 100 inspections, pool minus this company: ${signed(crashGap)}.`,
      tone: toneOf(crashGap),
    },
    {
      id: 'viol', glyph: 'viol', name: 'Viol', hue: 'plain',
      count: fit(c.viol_total), exact: exact(c.viol_total),
      countTitle: `Violation counts in the 24-month inspection file. One inspection can carry several. ${exact(c.viol_total)}.`,
      rate: perInsp,
      rateTitle: inspN < 1
        ? 'No inspections in the 24-month file, so violation counts have no rate.'
        : `${exact(viols)} violation counts on ${exact(inspN)} inspections, ${perInsp}. One inspection can carry several, so this can be above 1. It is not a percent, and it is not the share of inspections that had a violation. That share is not on the search row. This file has no pooled citations-per-inspection, so there is no green or red.`,
      gap: '',
      gapTitle: 'No pool for citations per inspection, so this cell stays blank.',
      tone: 'none',
    },
    {
      id: 'avg', glyph: 'insp', name: 'AVG', hue: 'plain',
      count: '', exact: '',
      countTitle: '',
      rate: '',
      rateTitle: avg == null
        ? 'AVG is the average of the vehicle row and the driver row. It stays blank until both rows have a comparison.'
        : `AVG ${signed(avg)}: the average of the vehicle gap and the driver gap. It is not the average of the percents, and it does not include crashes or violations.`,
      gap: signed(avg) || '—',
      gapTitle: avg == null
        ? 'AVG stays blank until both inspection rows have a comparison.'
        : `AVG ${signed(avg)}. The mean of the two out-of-service gaps only.`,
      tone: toneOf(avg),
    },
  ]
})

const kit = computed(() => {
  const c = props.carrier
  const market = props.market
  const vehN = c.vehicle_insp ?? 0
  const drvN = c.driver_insp ?? 0
  const inspN = c.insp_total ?? 0
  const vehRate = vehN > 0 && c.vehicle_oos_rate != null ? Number(c.vehicle_oos_rate) : null
  const drvRate = drvN > 0 && c.driver_oos_rate != null ? Number(c.driver_oos_rate) : null
  const crashRate = inspN > 0 ? (100 * (c.crash_total ?? 0)) / inspN : null
  const vehScale = scaleOf(vehRate, market?.vehicleRate ?? null, 40)
  const drvScale = scaleOf(drvRate, market?.driverRate ?? null, 20)
  const crashScale = scaleOf(crashRate, market?.crashRate ?? null, 20)
  const vin = vinSeenMark(c.dot, c.power_units)
  return {
    vehOos: exact(c.vehicle_oos),
    drvOos: exact(c.driver_oos),
    vehFill: pctOf(vehRate, vehScale),
    drvFill: pctOf(drvRate, drvScale),
    crashFill: pctOf(crashRate, crashScale),
    vehTick: pctOf(market?.vehicleRate ?? null, vehScale),
    drvTick: pctOf(market?.driverRate ?? null, drvScale),
    crashTick: pctOf(market?.crashRate ?? null, crashScale),
    poolVeh: market?.vehicleRate == null ? '—' : `${market.vehicleRate.toFixed(1)}%`,
    poolDrv: market?.driverRate == null ? '—' : `${market.driverRate.toFixed(1)}%`,
    poolCrash: market?.crashRate == null ? '—' : `${market.crashRate.toFixed(1)}/100`,
    seenTone: vin?.tone || 'even',
    categories: categoryCells(c, market),
  }
})

function at(id: string): Line {
  return lines.value.find(line => line.id === id) || lines.value[0]!
}

function ch(text: string): Record<string, string> {
  return { '--ch': String(Math.max(1, text.length)) }
}

const seen = computed(() => vinSeenMark(props.carrier.dot, props.carrier.power_units))
const headline = computed(() => carrierHeadline(props.carrier.name, props.carrier.dba))
const frameStyle = computed(() => ({ '--w': `${props.width}px` }))
const shortCat = ['Unsafe', 'Crash', 'Hours', 'Maint', 'Drugs', 'Hazmat', 'Fitness']
</script>

<template>
  <div class="boards" :style="frameStyle">
    <section class="variant">
      <h3>1 · As shipped</h3>
      <p>The first set. The percent sits once, on seen VINs. Under it the right column is a vehicle gap, a driver gap, a raw citation count, then AVG.</p>
      <div class="frame">
        <div class="board shipped">
          <div class="seen" :title="at('fleet').rateTitle">
            <span class="seen-n">{{ seen?.text || '…' }}</span>
            <StatGlyph kind="truck" />
            <StatGlyph kind="insp" />
            <b :class="seen?.tone">{{ at('fleet').rate }}</b>
          </div>
          <div class="g3">
            <span class="n hue-fleet" :title="at('fleet').countTitle"><StatGlyph kind="truck" /><b :style="ch(at('fleet').count)">{{ at('fleet').count }}</b></span>
            <span class="n hue-fleet" :title="at('vinsp').countTitle"><StatGlyph kind="insp" /><b :style="ch(at('vinsp').count)">{{ at('vinsp').count }}</b></span>
            <span class="chip" :class="at('vinsp').tone" :title="at('vinsp').rateTitle"><StatGlyph kind="truck" /><b>{{ at('vinsp').gap || '—' }}</b></span>
            <span class="n hue-driver" :title="at('drivers').countTitle"><StatGlyph kind="driver" /><b :style="ch(at('drivers').count)">{{ at('drivers').count }}</b></span>
            <span class="n hue-driver" :title="at('dinsp').countTitle"><StatGlyph kind="insp" /><b :style="ch(at('dinsp').count)">{{ at('dinsp').count }}</b></span>
            <span class="chip" :class="at('dinsp').tone" :title="at('dinsp').rateTitle"><StatGlyph kind="driver" /><b>{{ at('dinsp').gap || '—' }}</b></span>
            <span class="n hue-driver" :title="at('cdl').countTitle"><StatGlyph kind="cdl" /><b :style="ch(at('cdl').count)">{{ at('cdl').count }}</b></span>
            <span class="n hue-crash" :title="at('crash').countTitle"><StatGlyph kind="crash" /><b :style="ch(at('crash').count)">{{ at('crash').count }}</b></span>
            <span class="n" :title="at('viol').countTitle"><StatGlyph kind="viol" /><b :style="ch(at('viol').count)">{{ at('viol').count }}</b></span>
            <span class="n faint" :title="at('trl').countTitle"><StatGlyph kind="trailer" /><b>{{ at('trl').count }}</b></span>
            <span />
            <span class="chip" :class="at('avg').tone" :title="at('avg').rateTitle"><b class="o">Ø</b><b>{{ at('avg').gap }}</b></span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>2 · Rate on its row</h3>
      <p>The first set. The right side is that row’s own rate. Color is still versus the pool.</p>
      <div class="frame">
        <div class="board rates">
          <div v-for="line in lines" :key="line.id" class="row" :class="'hue-' + line.hue">
            <b v-if="line.id === 'avg'" class="o">Ø</b>
            <StatGlyph v-else :kind="line.glyph" />
            <span class="nm">{{ line.name }}</span>
            <b class="num" :style="ch(line.count)" :title="line.countTitle">{{ line.id === 'avg' ? '' : line.count }}</b>
            <span class="rate" :class="{ blank: !line.rate }" :title="line.rateTitle">{{ line.rate || (line.id === 'avg' ? '' : '—') }}</span>
            <span v-if="line.gap" class="chip" :class="line.tone" :title="line.gapTitle">{{ line.id === 'avg' ? 'AVG ' : '' }}{{ line.gap }}</span>
            <span v-else class="chip ghost" :title="line.gapTitle" />
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>3 · Pool column, completed</h3>
      <p>The first set. The right column is only the pool gap, including crashes. Citations stay blank.</p>
      <div class="frame">
        <div class="board gaps">
          <div v-for="line in lines.filter(line => line.id !== 'avg')" :key="line.id" class="row" :class="'hue-' + line.hue">
            <StatGlyph :kind="line.glyph" />
            <b class="num" :style="ch(line.count)" :title="line.countTitle">{{ line.count }}</b>
            <span class="chip" :class="line.gap ? line.tone : 'none'" :title="line.gapTitle || line.rateTitle">{{ line.gap || '—' }}</span>
          </div>
          <div class="row avg" :title="at('avg').rateTitle">
            <b class="o">Ø</b>
            <span class="nm">AVG</span>
            <span class="chip" :class="at('avg').tone">{{ at('avg').gap }}</span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>4 · One line, wraps</h3>
      <p>The first set. Count, rate, and gap share a line and keep one type size. A narrow column wraps the rate under the count.</p>
      <div class="frame">
        <div class="board stack">
          <div v-for="line in lines" :key="line.id" class="row" :class="'hue-' + line.hue" :title="[line.countTitle, line.rateTitle, line.gapTitle].filter(Boolean).join(' ')">
            <StatGlyph :kind="line.id === 'avg' ? 'insp' : line.glyph" />
            <span class="nm">{{ line.name }}</span>
            <b v-if="line.exact && line.id !== 'avg'" class="num">{{ line.exact }}</b>
            <span v-if="line.rate || line.gap" class="tail">
              <span v-if="line.rate" class="rate">{{ line.rate }}</span>
              <span v-if="line.gap" class="chip" :class="line.tone">{{ line.gap }}</span>
            </span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>5 · Named columns</h3>
      <p>The first set. The header says Count, Rate, and vs file. Under 250px those words move onto the cells.</p>
      <div class="frame">
        <div class="board named">
          <div class="head"><span /><span>Count</span><span>Rate</span><span>vs file</span></div>
          <div v-for="line in lines" :key="line.id" class="row" :class="'hue-' + line.hue">
            <span class="nm"><StatGlyph :kind="line.id === 'avg' ? 'insp' : line.glyph" />{{ line.name }}</span>
            <span class="num" :title="line.countTitle"><i>Count</i>{{ line.id === 'avg' ? '—' : line.exact }}</span>
            <span class="rate" :title="line.rateTitle"><i>Rate</i>{{ line.rate || '—' }}</span>
            <span class="chip" :class="line.gap ? line.tone : 'none'" :title="line.gapTitle"><i>vs file</i>{{ line.gap || '—' }}</span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>6 · Pool bars</h3>
      <p>The bar is this company. The tick is the pool. A longer bar is a higher out-of-service share, or more crashes per 100 inspections.</p>
      <div class="frame">
        <div class="board bars">
          <div class="bar-row">
            <span>Vehicle</span><b>{{ at('vinsp').rate || '—' }}</b>
            <em class="chip" :class="at('vinsp').tone">{{ at('vinsp').gap || '—' }}</em>
            <div class="track" :title="`Company ${at('vinsp').rate || '—'}. Pool ${kit.poolVeh}.`"><i class="fill" :class="at('vinsp').tone" :style="{ width: kit.vehFill }" /><i class="tick" :style="{ left: kit.vehTick }" /></div>
          </div>
          <div class="bar-row">
            <span>Driver</span><b>{{ at('dinsp').rate || '—' }}</b>
            <em class="chip" :class="at('dinsp').tone">{{ at('dinsp').gap || '—' }}</em>
            <div class="track" :title="`Company ${at('dinsp').rate || '—'}. Pool ${kit.poolDrv}.`"><i class="fill" :class="at('dinsp').tone" :style="{ width: kit.drvFill }" /><i class="tick" :style="{ left: kit.drvTick }" /></div>
          </div>
          <div class="bar-row">
            <span>Crash</span><b>{{ at('crash').rate || '—' }}</b>
            <em class="chip" :class="at('crash').tone">{{ at('crash').gap || '—' }}</em>
            <div class="track" :title="`Company ${at('crash').rate || '—'}. Pool ${kit.poolCrash}.`"><i class="fill" :class="at('crash').tone" :style="{ width: kit.crashFill }" /><i class="tick" :style="{ left: kit.crashTick }" /></div>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>7 · Fraction tiles</h3>
      <p>The sample is the tile. Citation counts are not a subset of inspections, so that tile says counts on inspections.</p>
      <div class="frame">
        <div class="board tiles">
          <article><small>Vehicle OOS</small><b>{{ at('vinsp').count === '—' || at('vinsp').exact === '0' ? '—' : kit.vehOos }}</b><span>of {{ at('vinsp').exact }}</span><i>{{ at('vinsp').rate || '—' }}</i></article>
          <article><small>Driver OOS</small><b>{{ at('dinsp').exact === '0' ? '—' : kit.drvOos }}</b><span>of {{ at('dinsp').exact }}</span><i>{{ at('dinsp').rate || '—' }}</i></article>
          <article><small>Crash rows</small><b>{{ at('crash').exact }}</b><span>on {{ exact(carrier.insp_total) }} insp</span><i>{{ at('crash').rate || '—' }}</i></article>
          <article><small>Citation counts</small><b>{{ at('viol').exact }}</b><span>on {{ exact(carrier.insp_total) }} insp</span><i>{{ at('viol').rate || '—' }}</i></article>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>8 · Filed against seen</h3>
      <p>Two panels. Left is the filing. Right is what the road file recorded.</p>
      <div class="frame">
        <div class="board split">
          <div class="pane filed">
            <small>Filed</small>
            <p><StatGlyph kind="truck" /><b>{{ at('fleet').exact }}</b></p>
            <p><StatGlyph kind="driver" /><b>{{ at('drivers').exact }}</b></p>
            <p><StatGlyph kind="cdl" /><b>{{ at('cdl').exact }}</b></p>
          </div>
          <div class="pane seenpane">
            <small>Seen</small>
            <p :title="at('fleet').rateTitle"><StatGlyph kind="truck" /><b>{{ seen?.text || '…' }}</b><em :class="kit.seenTone">{{ at('fleet').rate }}</em></p>
            <p><StatGlyph kind="insp" /><b>{{ at('dinsp').exact }}</b><em>drv insp</em></p>
            <p :title="at('trl').countTitle"><StatGlyph kind="trailer" /><b>{{ at('trl').exact }}</b></p>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>9 · Category words</h3>
      <p>The seven gaps use words. A plus is fewer than the pool. Under 240px the words wrap.</p>
      <div class="frame">
        <div class="board cats">
          <div class="cat-row">
            <span v-for="(cell, i) in kit.categories" :key="cell.n" class="cat" :class="cell.tone" :title="cell.title"><small>{{ shortCat[i] }}</small><b>{{ cell.text }}</b></span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>10 · Hero AVG</h3>
      <p>AVG is large. The two gaps that make it sit under it. Counts stay small.</p>
      <div class="frame">
        <div class="board hero">
          <p class="big chip" :class="at('avg').tone" :title="at('avg').rateTitle">{{ at('avg').gap }}</p>
          <div class="hero-gaps">
            <span class="chip" :class="at('vinsp').tone"><StatGlyph kind="truck" />{{ at('vinsp').gap || '—' }}</span>
            <span class="chip" :class="at('dinsp').tone"><StatGlyph kind="driver" />{{ at('dinsp').gap || '—' }}</span>
          </div>
          <p class="quiet">{{ at('fleet').exact }} filed · {{ at('vinsp').exact }} vehicle insp · {{ at('dinsp').exact }} driver insp</p>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>11 · Icon meters</h3>
      <p>Each event is a glyph, a count, and a meter of its own rate. Filing rows have no meter.</p>
      <div class="frame">
        <div class="board meters">
          <div class="meter"><StatGlyph kind="insp" /><b>{{ at('vinsp').exact }}</b><span>{{ at('vinsp').rate || '—' }}</span><div class="track"><i class="fill" :class="at('vinsp').tone" :style="{ width: kit.vehFill }" /><i class="tick" :style="{ left: kit.vehTick }" /></div></div>
          <div class="meter"><StatGlyph kind="driver" /><b>{{ at('dinsp').exact }}</b><span>{{ at('dinsp').rate || '—' }}</span><div class="track"><i class="fill" :class="at('dinsp').tone" :style="{ width: kit.drvFill }" /><i class="tick" :style="{ left: kit.drvTick }" /></div></div>
          <div class="meter"><StatGlyph kind="crash" /><b>{{ at('crash').exact }}</b><span>{{ at('crash').rate || '—' }}</span><div class="track"><i class="fill" :class="at('crash').tone" :style="{ width: kit.crashFill }" /><i class="tick" :style="{ left: kit.crashTick }" /></div></div>
          <div class="meter"><StatGlyph kind="viol" /><b>{{ at('viol').exact }}</b><span>{{ at('viol').rate || '—' }}</span><div class="track" /></div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>12 · Seen badge</h3>
      <p>The seen percent is a badge of its own. It is not mixed into the out-of-service chips.</p>
      <div class="frame">
        <div class="board badgebox">
          <div class="badge" :class="kit.seenTone" :title="at('fleet').rateTitle">
            <small>VINs seen / filed</small>
            <b>{{ at('fleet').rate }}</b>
            <span>{{ seen?.text || '…' }} of {{ at('fleet').exact }}</span>
          </div>
          <div class="badge-side">
            <span class="chip" :class="at('vinsp').tone">Veh {{ at('vinsp').gap || '—' }}</span>
            <span class="chip" :class="at('dinsp').tone">Drv {{ at('dinsp').gap || '—' }}</span>
            <span class="chip" :class="at('avg').tone">AVG {{ at('avg').gap }}</span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>13 · Road chips</h3>
      <p>Inspections, crashes, and citation counts as separate chips, each with its own rate.</p>
      <div class="frame">
        <div class="board roadchips">
          <span class="rchip"><StatGlyph kind="insp" /><b>{{ exact(carrier.insp_total) }}</b><small>inspections</small></span>
          <span class="rchip crash"><StatGlyph kind="crash" /><b>{{ at('crash').exact }}</b><small>{{ at('crash').rate || '—' }}</small></span>
          <span class="rchip"><StatGlyph kind="viol" /><b>{{ at('viol').exact }}</b><small>{{ at('viol').rate || '—' }}</small></span>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>14 · Ledger</h3>
      <p>Alternating rows. Glyph, name, full count, rate, gap.</p>
      <div class="frame">
        <div class="board ledger">
          <div v-for="line in lines" :key="line.id" class="led" :class="'hue-' + line.hue">
            <StatGlyph :kind="line.id === 'avg' ? 'insp' : line.glyph" />
            <span>{{ line.name }}</span>
            <b>{{ line.id === 'avg' ? '—' : line.exact }}</b>
            <i>{{ line.rate || '—' }}</i>
            <em class="chip" :class="line.gap ? line.tone : 'none'">{{ line.gap || '—' }}</em>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>15 · Gap ladder</h3>
      <p>Only the comparisons, stacked. Filing counts stay off this ladder.</p>
      <div class="frame">
        <div class="board ladder">
          <div class="step" :class="at('vinsp').tone"><StatGlyph kind="truck" /><span>Vehicle OOS</span><b>{{ at('vinsp').gap || '—' }}</b></div>
          <div class="step" :class="at('dinsp').tone"><StatGlyph kind="driver" /><span>Driver OOS</span><b>{{ at('dinsp').gap || '—' }}</b></div>
          <div class="step" :class="at('crash').tone"><StatGlyph kind="crash" /><span>Crash /100</span><b>{{ at('crash').gap || '—' }}</b></div>
          <div class="step avg" :class="at('avg').tone"><b class="o">Ø</b><span>AVG</span><b>{{ at('avg').gap }}</b></div>
        </div>
      </div>
    </section>

    <p class="who" :title="headline.title">{{ headline.primaryFull }} · USDOT {{ carrier.dot.toLocaleString('en-US') }}<template v-if="carrier.email"> · {{ carrier.email }}</template><template v-if="carrier.city || carrier.st"> · {{ [carrier.city, carrier.st].filter(Boolean).join(', ') }}</template></p>
  </div>
</template>

<style scoped>
.boards { display: flex; flex-wrap: wrap; gap: 14px; align-items: start; }
.variant { flex: 1 1 300px; min-width: min(100%, 300px); max-width: 100%; }
.variant h3 { margin: 0 0 4px; font-size: 13px; letter-spacing: -0.02em; }
.variant > p { margin: 0 0 8px; font-size: 12px; line-height: 1.45; color: var(--omc-muted); }
.frame { width: min(100%, var(--w)); }
.board {
  width: 100%;
  box-sizing: border-box;
  padding: 6px;
  border: 1px solid var(--omc-line);
  border-radius: 8px;
  background: #fff;
  container-type: inline-size;
  container-name: board;
  font-variant-numeric: tabular-nums;
}
.board :deep(.stat-glyph) { width: 12px; height: 12px; flex: none; }
.seen { display: flex; justify-content: flex-end; align-items: center; gap: 3px; min-height: 16px; font-size: 11px; color: #5d7380; }
.seen b.plus { color: #3d7a56; }
.seen b.minus { color: #9a534e; }
.g3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2px 4px; align-items: center; }
.n, .chip, .row { display: flex; align-items: center; gap: 2px; min-width: 0; }
.n, .num { justify-content: flex-end; font-weight: 700; font-size: 12px; }
.shipped .n b, .rates .num, .gaps .num {
  --ch: 1;
  white-space: nowrap;
  font-size: clamp(8px, calc(((100cqi - 28px) / 3 - 16px) / var(--ch) / 0.72), 12px);
}
.hue-driver { color: var(--omc-num-drivers); }
.hue-crash { color: var(--omc-num-crash); }
.hue-fleet, .hue-plain { color: var(--omc-num); }
.faint { color: #3d5c73; font-size: 10px; }
.chip { justify-content: flex-end; min-height: 16px; padding: 0 3px; border-radius: 3px; font-size: 12px; font-weight: 750; }
.chip.clean, .step.clean, .big.clean { color: #14532d; background: #cfe6b8; }
.chip.marked, .step.marked, .big.marked { color: #9f1239; background: #f6e4e6; }
.chip.same, .step.same, .big.same { color: #334155; background: #e2e8f0; }
.chip.none, .chip.ghost, .step.none, .big.none { color: #94a3b8; background: transparent; }
.o { font-size: 10px; }
.rates .row, .gaps .row {
  display: grid;
  grid-template-columns: 14px minmax(0, auto) minmax(0, 1fr) auto minmax(3.1em, auto);
  gap: 2px 4px; align-items: center; min-height: 18px;
}
.gaps .row { grid-template-columns: 14px minmax(0, 1fr) auto; }
.nm { font-size: 10px; font-weight: 650; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rate { font-size: 11px; font-weight: 700; text-align: right; white-space: nowrap; }
.rate.blank { color: #cbd5e1; font-weight: 500; }
.stack .row { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: baseline; gap: 2px 8px; padding: 2px 0; border-top: 1px solid #eef3f6; }
.stack .row:first-child { border-top: 0; }
.stack .nm { margin-right: auto; }
.stack .num { font-size: 13px; }
.stack .tail { display: inline-flex; align-items: baseline; gap: 6px; }
.named .head, .named .row { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.9fr) minmax(0, 0.85fr) minmax(0, 0.7fr); gap: 2px 6px; align-items: baseline; }
.named .head { font-size: 9px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: #7b909b; }
.named .num, .named .rate, .named .chip { justify-content: flex-end; text-align: right; }
.named i { display: none; font-style: normal; }
.named .row { min-height: 18px; padding: 1px 0; }
.bar-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 2px 6px; align-items: center; margin: 0 0 8px; font-size: 11px; }
.bar-row span { color: #526777; }
.bar-row b { text-align: right; }
.bar-row em { font-style: normal; }
.bar-row .track { grid-column: 1 / -1; }
.track { position: relative; height: 8px; border-radius: 99px; background: #e8eef2; }
.fill { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 99px; background: #94a3b8; }
.fill.clean { background: #86b86a; }
.fill.marked { background: #d48a90; }
.tick { position: absolute; top: -2px; width: 2px; height: 12px; background: #172b3a; }
.tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.tiles article { padding: 6px; border-radius: 6px; background: #f4f7f8; }
.tiles small { display: block; font-size: 9px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: #64748b; }
.tiles b { display: block; font-size: 16px; letter-spacing: -0.03em; }
.tiles span, .tiles i { display: block; font-style: normal; font-size: 11px; color: #526777; }
.tiles i { font-weight: 750; color: #172b3a; }
.split { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.pane { padding: 6px; border-radius: 6px; }
.pane.filed { background: #f4f7f8; }
.pane.seenpane { background: #eef6f1; }
.pane small { display: block; margin-bottom: 4px; font-size: 9px; font-weight: 750; letter-spacing: 0.06em; text-transform: uppercase; color: #64748b; }
.pane p { display: flex; align-items: center; gap: 4px; margin: 0 0 3px; font-size: 12px; }
.pane em { margin-left: auto; font-style: normal; font-size: 11px; font-weight: 750; }
.pane em.plus { color: #3d7a56; }
.pane em.minus { color: #9a534e; }
.cat-row { display: flex; gap: 3px; }
.cat { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; padding: 3px 1px; border-radius: 4px; background: #eef3f6; }
.cat small { font-size: 8px; font-weight: 700; }
.cat b { font-size: 11px; }
.cat.clean { background: #cfe6b8; color: #14532d; }
.cat.marked { background: #f6e4e6; color: #9f1239; }
.hero .big { display: inline-flex; margin: 0; padding: 2px 8px; font-size: 28px; font-weight: 800; letter-spacing: -0.04em; line-height: 1.1; }
.hero-gaps { display: flex; gap: 6px; margin-top: 6px; }
.hero-gaps .chip { gap: 4px; }
.quiet { margin: 6px 0 0; font-size: 11px; color: #64748b; }
.meter { display: grid; grid-template-columns: 14px minmax(0, 1fr) auto; gap: 2px 6px; align-items: center; margin: 0 0 8px; font-size: 11px; }
.meter b, .meter span { text-align: right; font-weight: 750; }
.meter .track { grid-column: 1 / -1; }
.badgebox { display: flex; gap: 8px; align-items: stretch; }
.badge { flex: 1 1 auto; padding: 6px 8px; border-radius: 8px; background: #f4f7f8; }
.badge.minus { background: #f8eeee; }
.badge.plus { background: #eef6f1; }
.badge small, .badge span { display: block; font-size: 10px; color: #64748b; }
.badge b { display: block; font-size: 26px; letter-spacing: -0.04em; line-height: 1.1; }
.badge-side { display: flex; flex-direction: column; gap: 4px; justify-content: center; }
.roadchips { display: flex; flex-wrap: wrap; gap: 6px; }
.rchip { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; min-width: 72px; padding: 6px; border-radius: 8px; background: #f4f7f8; }
.rchip.crash { background: #f8f1ee; }
.rchip b { font-size: 14px; }
.rchip small { font-size: 10px; color: #64748b; }
.led { display: grid; grid-template-columns: 14px minmax(0, 1fr) auto auto; gap: 1px 6px; align-items: center; padding: 4px; font-size: 11px; }
.led:nth-child(odd) { background: #f6f8fa; border-radius: 4px; }
.led i, .led em { font-style: normal; text-align: right; }
.led b { grid-column: 3; grid-row: 1; text-align: right; }
.led i { grid-column: 2; grid-row: 2; color: #526777; }
.led em { grid-column: 4; grid-row: 1 / span 2; }
.step { display: grid; grid-template-columns: 14px minmax(0, 1fr) auto; gap: 6px; align-items: center; margin: 0 0 4px; padding: 4px 6px; border-radius: 6px; font-size: 12px; }
.step b { font-weight: 800; }
.who { flex: 1 1 100%; margin: 0; font-size: 11px; color: #64748b; overflow-wrap: anywhere; }
@container board (max-width: 248px) {
  .rates .nm { display: none; }
  .rates .row { grid-template-columns: 14px minmax(0, 1fr) auto auto; }
  .named .head { display: none; }
  .named .row { display: flex; flex-wrap: wrap; gap: 1px 8px; border-top: 1px solid #eef3f6; padding: 3px 0; }
  .named i { display: block; font-size: 9px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: #7b909b; }
  .named .num, .named .rate, .named .chip { display: flex; flex-direction: column; align-items: flex-end; }
}
@container board (max-width: 240px) {
  .tiles, .split, .badgebox { grid-template-columns: 1fr; display: grid; }
  .cat-row { flex-wrap: wrap; }
  .cat { flex: 1 1 22%; }
  .cat small { font-size: 9px; }
}
@container board (max-width: 180px) {
  .led { grid-template-columns: 14px minmax(0, 1fr) auto; }
  .led span { grid-column: 2 / -1; }
  .led b { grid-column: 2; grid-row: 2; text-align: left; }
  .led i { grid-column: 2; grid-row: 3; text-align: left; }
  .led em { grid-column: 3; grid-row: 2 / span 2; }
}
</style>
