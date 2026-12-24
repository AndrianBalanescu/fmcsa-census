<script setup lang="ts">
import { computed } from 'vue'
import DriverFitnessMark from '~/components/DriverFitnessMark.vue'
import DrugsMark from '~/components/DrugsMark.vue'
import HazmatGapMark from '~/components/HazmatGapMark.vue'
import HoursOfServiceMark from '~/components/HoursOfServiceMark.vue'
import InspectionPulse from '~/components/InspectionPulse.vue'
import StatGlyph from '~/components/StatGlyph.vue'
import CarrierScoreBoard from '~/components/CarrierScoreBoard.vue'
import CarrierScoreCompact from '~/components/CarrierScoreCompact.vue'
import UnsafeDrivingMark from '~/components/UnsafeDrivingMark.vue'
import VehicleMaintenanceMark from '~/components/VehicleMaintenanceMark.vue'
import { carrierHeadline } from '~/composables/useCarrierPresentation'
import { splitRate, useCarrierScore } from '~/composables/useCarrierScore'
import type { CarrierSearchResult, SnapshotOosMarket } from '~/composables/useDuckDB'

const props = defineProps<{
  carrier: CarrierSearchResult
  market: SnapshotOosMarket | null
  width: number
}>()

type Tone = 'clean' | 'marked' | 'same' | 'none'
type Glyph = 'truck' | 'trailer' | 'driver' | 'cdl' | 'insp' | 'crash' | 'viol'

interface RankRow {
  id: string
  glyph: Glyph
  name: string
  count: string
  rate: string
  gap: string
  title: string
  tone: Tone
  hue: 'fleet' | 'driver' | 'crash' | 'plain'
}

const headline = computed(() => carrierHeadline(props.carrier.name, props.carrier.dba))
const frameStyle = computed(() => ({ '--w': `${props.width}px` }))
const fleetGaps = computed(() => groups.value.fleet.filter(row => row.gap))
const driverGaps = computed(() => groups.value.driver.filter(row => row.gap))
const shortCat = ['Unsafe', 'Crash', 'Hours', 'Maint', 'Drugs', 'Hazmat', 'Fitness']
const { groups, cats, shipped, fleetReceipts, driverReceipts, crashReceipt, trailerReceipt, violReceipt, avgReceipt } = useCarrierScore(
  () => props.carrier,
  () => props.market,
)
const fleetCats = computed(() => [4, 6, 2].map(n => cats.value.find(cell => cell.n === n)!))
const driverCats = computed(() => [1, 3, 5, 7].map(n => cats.value.find(cell => cell.n === n)!))
</script>

<template>
  <div class="ranks" :style="frameStyle">
    <section class="variant">
      <h3>16 · Wrap, fleet and driver ranks</h3>
      <p>Count, rate, and vs file stay in separate columns. The rate uses a different face and color from the count. Fleet holds filed power units, inspection VINs, vehicle inspections, Maint, Hazmat, and Crash. Driver holds driver inspections, Unsafe, Hours, Drugs, and Fitness.</p>
      <div class="frame cols">
        <div class="board wrap">
          <div class="colhead"><span /><span /><span>Count</span><span>Rate</span><span>vs file</span></div>
          <h4>Fleet</h4>
          <div v-for="row in groups.fleet" :key="row.id" class="line" :class="'hue-' + row.hue" :title="row.title">
            <StatGlyph :kind="row.glyph" />
            <span class="nm">{{ row.name }}</span>
            <b class="count">{{ row.count }}</b>
            <span class="rate" :class="{ blank: !row.rate }"><template v-if="row.rate"><b>{{ splitRate(row.rate).num }}</b><small>{{ splitRate(row.rate).unit }}</small></template></span>
            <span class="chip" :class="row.gap ? row.tone : 'none'">{{ row.gap }}</span>
          </div>
          <h4>Driver</h4>
          <div v-for="row in groups.driver" :key="row.id" class="line" :class="'hue-' + row.hue" :title="row.title">
            <StatGlyph :kind="row.glyph" />
            <span class="nm">{{ row.name }}</span>
            <b class="count">{{ row.count }}</b>
            <span class="rate" :class="{ blank: !row.rate }"><template v-if="row.rate"><b>{{ splitRate(row.rate).num }}</b><small>{{ splitRate(row.rate).unit }}</small></template></span>
            <span class="chip" :class="row.gap ? row.tone : 'none'">{{ row.gap }}</span>
          </div>
          <div v-for="row in groups.rest" :key="row.id" class="line" :class="'hue-' + row.hue" :title="row.title">
            <b v-if="row.id === 'avg'" class="o">Ø</b>
            <StatGlyph v-else :kind="row.glyph" />
            <span class="nm">{{ row.name }}</span>
            <b class="count">{{ row.count }}</b>
            <span class="rate" :class="{ blank: !row.rate }"><template v-if="row.rate"><b>{{ splitRate(row.rate).num }}</b><small>{{ splitRate(row.rate).unit }}</small></template></span>
            <span class="chip" :class="row.gap && row.gap !== '—' ? row.tone : 'none'">{{ row.gap }}</span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>17 · Gap ledger, fleet and driver</h3>
      <p>Based on the gap ladder. Only the comparisons, now split into a fleet ledger and a driver ledger. Filing counts stay off.</p>
      <div class="frame">
        <div class="board gledger">
          <h4>Fleet</h4>
          <div v-for="row in fleetGaps" :key="row.id" class="step" :class="row.tone" :title="row.title">
            <StatGlyph :kind="row.glyph" />
            <span>{{ row.name }}</span>
            <b>{{ row.gap }}</b>
          </div>
          <h4>Driver</h4>
          <div v-for="row in driverGaps" :key="row.id" class="step" :class="row.tone" :title="row.title">
            <StatGlyph :kind="row.glyph" />
            <span>{{ row.name }}</span>
            <b>{{ row.gap }}</b>
          </div>
          <div class="step avg" :class="groups.rest[1].tone" :title="groups.rest[1].title">
            <b class="o">Ø</b>
            <span>AVG</span>
            <b>{{ groups.rest[1].gap }}</b>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>18 · Named columns, fleet and driver</h3>
      <p>Count, Rate, and vs file stay in separate columns. The rate uses a different face and color from the count. Category counts are roadside stops with that mark. Under 180px the labels move onto the cells.</p>
      <div class="frame cols">
        <div class="board named">
          <div class="head"><span /><span>Count</span><span>Rate</span><span>vs file</span></div>
          <h4>Fleet</h4>
          <div v-for="row in groups.fleet" :key="row.id" class="nrow" :class="'hue-' + row.hue">
            <span class="nm"><StatGlyph :kind="row.glyph" />{{ row.name }}</span>
            <span class="num" :title="row.title"><i>Count</i>{{ row.count }}</span>
            <span class="rate" :class="{ blank: !row.rate }" :title="row.title"><i>Rate</i><template v-if="row.rate"><b>{{ splitRate(row.rate).num }}</b><small>{{ splitRate(row.rate).unit }}</small></template><template v-else>—</template></span>
            <span class="chip" :class="row.gap ? row.tone : 'none'" :title="row.title"><i>vs file</i>{{ row.gap || '—' }}</span>
          </div>
          <h4>Driver</h4>
          <div v-for="row in groups.driver" :key="row.id" class="nrow" :class="'hue-' + row.hue">
            <span class="nm"><StatGlyph :kind="row.glyph" />{{ row.name }}</span>
            <span class="num" :title="row.title"><i>Count</i>{{ row.count }}</span>
            <span class="rate" :class="{ blank: !row.rate }" :title="row.title"><i>Rate</i><template v-if="row.rate"><b>{{ splitRate(row.rate).num }}</b><small>{{ splitRate(row.rate).unit }}</small></template><template v-else>—</template></span>
            <span class="chip" :class="row.gap ? row.tone : 'none'" :title="row.title"><i>vs file</i>{{ row.gap || '—' }}</span>
          </div>
          <div v-for="row in groups.rest" :key="row.id" class="nrow" :class="'hue-' + row.hue">
            <span class="nm"><b v-if="row.id === 'avg'" class="o">Ø</b><StatGlyph v-else :kind="row.glyph" />{{ row.name }}</span>
            <span class="num" :title="row.title"><i>Count</i>{{ row.count || '—' }}</span>
            <span class="rate" :class="{ blank: !row.rate }" :title="row.title"><i>Rate</i><template v-if="row.rate"><b>{{ splitRate(row.rate).num }}</b><small>{{ splitRate(row.rate).unit }}</small></template><template v-else>—</template></span>
            <span class="chip" :class="row.gap && row.gap !== '—' ? row.tone : 'none'" :title="row.title"><i>vs file</i>{{ row.gap || '—' }}</span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant wide">
      <h3>24 · Named columns, fleet beside driver</h3>
      <p>Same named columns as 18. Fleet and Driver sit side by side. Insp. VINs is its own row: the count is distinct VINs on inspections, and the Rate column is that count divided by filed power units. On a narrow screen those two panes stack. Viol and AVG stay under both.</p>
      <div class="frame pair">
        <CarrierScoreBoard :carrier="carrier" :market="market" />
      </div>
    </section>

    <section class="variant">
      <h3>24.b · Icons above the pulse</h3>
      <p>List-row height. The pulse column on the Most inspections list measured 273 by 99, and the row measured 172. This block uses icons in place of Fleet, Driver, and the seven rank words. It sits above the pulse.</p>
      <div class="frame pulsefit">
        <div class="board icon24 listfit">
          <div class="i24">
            <div class="i24-grid">
              <span class="i24-cell hue-fleet" :title="fleetReceipts[0].title"><span class="i24-marks"><StatGlyph kind="truck" /></span><b>{{ fleetReceipts[0].count }}</b></span>
              <span class="i24-cell hue-driver" :title="driverReceipts[0].title"><span class="i24-marks"><StatGlyph kind="driver" /></span><b>{{ driverReceipts[0].count }}</b></span>
              <span class="i24-cell hue-fleet" :title="fleetReceipts[1].title"><span class="i24-marks"><StatGlyph kind="truck" /><StatGlyph kind="insp" /></span><b>{{ fleetReceipts[1].count }}</b><small>{{ fleetReceipts[1].rate }}</small></span>
              <span class="i24-cell hue-driver" :title="driverReceipts[1].title"><span class="i24-marks"><StatGlyph kind="cdl" /></span><b>{{ driverReceipts[1].count }}</b></span>
              <span class="i24-cell hue-fleet" :title="fleetReceipts[2].title"><span class="i24-marks"><StatGlyph kind="insp" /></span><b>{{ fleetReceipts[2].count }}</b><small>{{ fleetReceipts[2].rate }}</small><i class="chip" :class="fleetReceipts[2].gap ? fleetReceipts[2].tone : 'none'">{{ fleetReceipts[2].gap }}</i></span>
              <span class="i24-cell hue-driver" :title="driverReceipts[2].title"><span class="i24-marks"><StatGlyph kind="insp" /></span><b>{{ driverReceipts[2].count }}</b><small>{{ driverReceipts[2].rate }}</small><i class="chip" :class="driverReceipts[2].gap ? driverReceipts[2].tone : 'none'">{{ driverReceipts[2].gap }}</i></span>
            </div>
            <div class="i24-ranks">
              <span v-for="cell in cats" :key="cell.n" class="rankchip" :class="cell.tone" :title="cell.title">
                <UnsafeDrivingMark v-if="cell.n === 1" />
                <StatGlyph v-else-if="cell.n === 2" kind="crash" />
                <HoursOfServiceMark v-else-if="cell.n === 3" />
                <VehicleMaintenanceMark v-else-if="cell.n === 4" />
                <DrugsMark v-else-if="cell.n === 5" />
                <HazmatGapMark v-else-if="cell.n === 6" />
                <DriverFitnessMark v-else /><b>{{ cell.text }}</b>
              </span>
            </div>
            <div class="i24-foot">
              <span :title="crashReceipt.title"><StatGlyph kind="crash" /><b>{{ crashReceipt.count }}</b></span>
              <span :title="trailerReceipt.title"><StatGlyph kind="trailer" /><b>{{ trailerReceipt.count }}</b></span>
              <span :title="violReceipt.title"><StatGlyph kind="viol" /><b>{{ violReceipt.count }}</b></span>
              <span class="chip" :class="avgReceipt.tone" :title="avgReceipt.title"><b class="o">Ø</b>{{ avgReceipt.gap }}</span>
            </div>
          </div>
          <InspectionPulse compact :dot="carrier.dot" :last-insp="carrier.last_insp_date" :last-crash="carrier.last_crash_date" />
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>24.c · Icons below the pulse</h3>
      <p>The same icon block, under the pulse. Height stays on the list row: icons and counts, with the rank words left on hover.</p>
      <div class="frame pulsefit">
        <div class="board icon24 listfit">
          <InspectionPulse compact :dot="carrier.dot" :last-insp="carrier.last_insp_date" :last-crash="carrier.last_crash_date" />
          <div class="i24">
            <div class="i24-grid">
              <span class="i24-cell hue-fleet" :title="fleetReceipts[0].title"><span class="i24-marks"><StatGlyph kind="truck" /></span><b>{{ fleetReceipts[0].count }}</b></span>
              <span class="i24-cell hue-driver" :title="driverReceipts[0].title"><span class="i24-marks"><StatGlyph kind="driver" /></span><b>{{ driverReceipts[0].count }}</b></span>
              <span class="i24-cell hue-fleet" :title="fleetReceipts[1].title"><span class="i24-marks"><StatGlyph kind="truck" /><StatGlyph kind="insp" /></span><b>{{ fleetReceipts[1].count }}</b><small>{{ fleetReceipts[1].rate }}</small></span>
              <span class="i24-cell hue-driver" :title="driverReceipts[1].title"><span class="i24-marks"><StatGlyph kind="cdl" /></span><b>{{ driverReceipts[1].count }}</b></span>
              <span class="i24-cell hue-fleet" :title="fleetReceipts[2].title"><span class="i24-marks"><StatGlyph kind="insp" /></span><b>{{ fleetReceipts[2].count }}</b><small>{{ fleetReceipts[2].rate }}</small><i class="chip" :class="fleetReceipts[2].gap ? fleetReceipts[2].tone : 'none'">{{ fleetReceipts[2].gap }}</i></span>
              <span class="i24-cell hue-driver" :title="driverReceipts[2].title"><span class="i24-marks"><StatGlyph kind="insp" /></span><b>{{ driverReceipts[2].count }}</b><small>{{ driverReceipts[2].rate }}</small><i class="chip" :class="driverReceipts[2].gap ? driverReceipts[2].tone : 'none'">{{ driverReceipts[2].gap }}</i></span>
            </div>
            <div class="i24-ranks">
              <span v-for="cell in cats" :key="'c' + cell.n" class="rankchip" :class="cell.tone" :title="cell.title">
                <UnsafeDrivingMark v-if="cell.n === 1" />
                <StatGlyph v-else-if="cell.n === 2" kind="crash" />
                <HoursOfServiceMark v-else-if="cell.n === 3" />
                <VehicleMaintenanceMark v-else-if="cell.n === 4" />
                <DrugsMark v-else-if="cell.n === 5" />
                <HazmatGapMark v-else-if="cell.n === 6" />
                <DriverFitnessMark v-else /><b>{{ cell.text }}</b>
              </span>
            </div>
            <div class="i24-foot">
              <span :title="crashReceipt.title"><StatGlyph kind="crash" /><b>{{ crashReceipt.count }}</b></span>
              <span :title="trailerReceipt.title"><StatGlyph kind="trailer" /><b>{{ trailerReceipt.count }}</b></span>
              <span :title="violReceipt.title"><StatGlyph kind="viol" /><b>{{ violReceipt.count }}</b></span>
              <span class="chip" :class="avgReceipt.tone" :title="avgReceipt.title"><b class="o">Ø</b>{{ avgReceipt.gap }}</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>24.d · Full rows, AVG beside citations</h3>
      <p>Trailers, CDL, and inspection VINs sit under the fleet row and above the driver row. Crash, citations, and AVG share the last counts row. The seven ranks use short labels under the counts.</p>
      <div class="frame countsfit">
        <div class="board live24">
          <span class="cell hue-fleet" :title="fleetReceipts[0].title"><b>{{ shipped.fleet }}</b><StatGlyph kind="truck" /></span>
          <span class="cell hue-fleet" :title="fleetReceipts[2].title"><b>{{ shipped.vinsp }}</b><StatGlyph kind="insp" /></span>
          <span class="cell gap" :class="shipped.vehTone" :title="fleetReceipts[2].title"><b>{{ shipped.vehGap }}</b><StatGlyph kind="truck" /></span>
          <span class="cell faint" :title="trailerReceipt.title"><b>{{ shipped.trailers }}</b><StatGlyph kind="trailer" /></span>
          <span class="cell hue-driver" :title="driverReceipts[1].title"><b>{{ shipped.cdl }}</b><StatGlyph kind="cdl" /></span>
          <span class="cell seen" :title="shipped.seenTitle" :style="fitCh(shipped.seenText)"><span class="seen-top"><b>{{ shipped.seenText }}</b><StatGlyph kind="insp" /></span><em :class="shipped.seenTone">{{ shipped.seenPct }}</em></span>
          <span class="cell hue-driver band" :title="driverReceipts[0].title"><b>{{ shipped.drivers }}</b><StatGlyph kind="driver" /></span>
          <span class="cell hue-driver band" :title="driverReceipts[2].title"><b>{{ shipped.dinsp }}</b><StatGlyph kind="insp" /></span>
          <span class="cell gap" :class="shipped.drvTone" :title="driverReceipts[2].title"><b>{{ shipped.drvGap }}</b><StatGlyph kind="driver" /></span>
          <span class="cell hue-crash" :title="crashReceipt.title"><b>{{ shipped.crash }}</b><StatGlyph kind="crash" /></span>
          <span class="cell" :title="violReceipt.title"><b>{{ shipped.viol }}</b><StatGlyph kind="viol" /></span>
          <span class="cell gap" :class="shipped.avgTone" :title="avgReceipt.title"><b class="o">Ø</b><b>{{ shipped.avg }}</b></span>
          <div class="rankline">
            <span v-for="cell in cats" :key="'d' + cell.n" class="rankchip" :class="cell.tone" :title="cell.title">
              <small>{{ shortCat[cell.n - 1] }}</small><b>{{ cell.text }}</b>
            </span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>24.h · Driver row above the ranks</h3>
      <p>The same counts width and full rows as 24.d. The driver row sits on top. The seven ranks sit under that row, above the fleet counts. Detected VINs sit on the fleet row. The vehicle gap sits on the trailers row.</p>
      <div class="frame countsfit">
        <CarrierScoreCompact :carrier="carrier" :market="market" />
      </div>
    </section>

    <section class="variant">
      <h3>24.e · Fleet ranks and driver ranks split</h3>
      <p>Same full rows as 24.d. Trailers, CDL, and inspection VINs sit under fleet and above driver. Maint, Hazmat, and Crash sit under the fleet counts. Unsafe, Hours, Drugs, and Fitness sit under the driver counts. The ranks use short labels.</p>
      <div class="frame countsfit">
        <div class="board live24">
          <span class="cell hue-fleet" :title="fleetReceipts[0].title"><b>{{ shipped.fleet }}</b><StatGlyph kind="truck" /></span>
          <span class="cell hue-fleet" :title="fleetReceipts[2].title"><b>{{ shipped.vinsp }}</b><StatGlyph kind="insp" /></span>
          <span class="cell gap" :class="shipped.vehTone" :title="fleetReceipts[2].title"><b>{{ shipped.vehGap }}</b><StatGlyph kind="truck" /></span>
          <span class="cell faint" :title="trailerReceipt.title"><b>{{ shipped.trailers }}</b><StatGlyph kind="trailer" /></span>
          <span class="cell hue-driver" :title="driverReceipts[1].title"><b>{{ shipped.cdl }}</b><StatGlyph kind="cdl" /></span>
          <span class="cell seen" :title="shipped.seenTitle" :style="fitCh(shipped.seenText)"><span class="seen-top"><b>{{ shipped.seenText }}</b><StatGlyph kind="insp" /></span><em :class="shipped.seenTone">{{ shipped.seenPct }}</em></span>
          <span class="cell hue-driver band" :title="driverReceipts[0].title"><b>{{ shipped.drivers }}</b><StatGlyph kind="driver" /></span>
          <span class="cell hue-driver band" :title="driverReceipts[2].title"><b>{{ shipped.dinsp }}</b><StatGlyph kind="insp" /></span>
          <span class="cell gap" :class="shipped.drvTone" :title="driverReceipts[2].title"><b>{{ shipped.drvGap }}</b><StatGlyph kind="driver" /></span>
          <span class="cell hue-crash" :title="crashReceipt.title"><b>{{ shipped.crash }}</b><StatGlyph kind="crash" /></span>
          <span class="cell" :title="violReceipt.title"><b>{{ shipped.viol }}</b><StatGlyph kind="viol" /></span>
          <span class="cell gap" :class="shipped.avgTone" :title="avgReceipt.title"><b class="o">Ø</b><b>{{ shipped.avg }}</b></span>
          <div class="ranksplit">
            <div class="rankline fleetline">
              <span v-for="cell in fleetCats" :key="'e' + cell.n" class="rankchip" :class="cell.tone" :title="cell.title">
                <small>{{ shortCat[cell.n - 1] }}</small><b>{{ cell.text }}</b>
              </span>
            </div>
            <div class="rankline driverline">
              <span v-for="cell in driverCats" :key="'e' + cell.n" class="rankchip" :class="cell.tone" :title="cell.title">
                <small>{{ shortCat[cell.n - 1] }}</small><b>{{ cell.text }}</b>
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>24.f · Ranks under fleet and driver rows</h3>
      <p>Fleet ranks sit directly under the fleet row. Trailers, CDL, and inspection VINs sit under those ranks and above the driver row. Driver ranks sit directly under the driver row. Crash, citations, and AVG share the last counts row. The ranks use short labels.</p>
      <div class="frame countsfit">
        <div class="board live24">
          <span class="cell hue-fleet" :title="fleetReceipts[0].title"><b>{{ shipped.fleet }}</b><StatGlyph kind="truck" /></span>
          <span class="cell hue-fleet" :title="fleetReceipts[2].title"><b>{{ shipped.vinsp }}</b><StatGlyph kind="insp" /></span>
          <span class="cell gap" :class="shipped.vehTone" :title="fleetReceipts[2].title"><b>{{ shipped.vehGap }}</b><StatGlyph kind="truck" /></span>
          <div class="rankline fleetline wide">
            <span v-for="cell in fleetCats" :key="'f' + cell.n" class="rankchip" :class="cell.tone" :title="cell.title">
              <small>{{ shortCat[cell.n - 1] }}</small><b>{{ cell.text }}</b>
            </span>
          </div>
          <span class="cell faint" :title="trailerReceipt.title"><b>{{ shipped.trailers }}</b><StatGlyph kind="trailer" /></span>
          <span class="cell hue-driver" :title="driverReceipts[1].title"><b>{{ shipped.cdl }}</b><StatGlyph kind="cdl" /></span>
          <span class="cell seen" :title="shipped.seenTitle" :style="fitCh(shipped.seenText)"><span class="seen-top"><b>{{ shipped.seenText }}</b><StatGlyph kind="insp" /></span><em :class="shipped.seenTone">{{ shipped.seenPct }}</em></span>
          <span class="cell hue-driver band" :title="driverReceipts[0].title"><b>{{ shipped.drivers }}</b><StatGlyph kind="driver" /></span>
          <span class="cell hue-driver band" :title="driverReceipts[2].title"><b>{{ shipped.dinsp }}</b><StatGlyph kind="insp" /></span>
          <span class="cell gap" :class="shipped.drvTone" :title="driverReceipts[2].title"><b>{{ shipped.drvGap }}</b><StatGlyph kind="driver" /></span>
          <div class="rankline driverline wide">
            <span v-for="cell in driverCats" :key="'f' + cell.n" class="rankchip" :class="cell.tone" :title="cell.title">
              <small>{{ shortCat[cell.n - 1] }}</small><b>{{ cell.text }}</b>
            </span>
          </div>
          <span class="cell hue-crash" :title="crashReceipt.title"><b>{{ shipped.crash }}</b><StatGlyph kind="crash" /></span>
          <span class="cell" :title="violReceipt.title"><b>{{ shipped.viol }}</b><StatGlyph kind="viol" /></span>
          <span class="cell gap" :class="shipped.avgTone" :title="avgReceipt.title"><b class="o">Ø</b><b>{{ shipped.avg }}</b></span>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>24.g · Pulse width, ranks under each side</h3>
      <p>The same full rows at the pulse-column width. Trailers, CDL, and inspection VINs sit under the fleet ranks and above the driver row. Inspection VINs show the count and the seen percent. Fleet ranks stay under fleet. Driver ranks stay under driver.</p>
      <div class="frame pulsefit">
        <div class="board live24 widepulse">
          <span class="cell hue-fleet" :title="fleetReceipts[0].title"><b>{{ shipped.fleet }}</b><StatGlyph kind="truck" /></span>
          <span class="cell hue-fleet" :title="fleetReceipts[2].title"><b>{{ shipped.vinsp }}</b><StatGlyph kind="insp" /></span>
          <span class="cell gap" :class="shipped.vehTone" :title="fleetReceipts[2].title"><b>{{ shipped.vehGap }}</b><StatGlyph kind="truck" /></span>
          <div class="rankline fleetline wide">
            <span v-for="cell in fleetCats" :key="'g' + cell.n" class="rankchip" :class="cell.tone" :title="cell.title">
              <small>{{ shortCat[cell.n - 1] }}</small><b>{{ cell.text }}</b>
            </span>
          </div>
          <span class="cell faint" :title="trailerReceipt.title"><b>{{ shipped.trailers }}</b><StatGlyph kind="trailer" /></span>
          <span class="cell hue-driver" :title="driverReceipts[1].title"><b>{{ shipped.cdl }}</b><StatGlyph kind="cdl" /></span>
          <span class="cell seen" :title="shipped.seenTitle" :style="fitCh(shipped.seenText)"><span class="seen-top"><b>{{ shipped.seenText }}</b><StatGlyph kind="insp" /></span><em :class="shipped.seenTone">{{ shipped.seenPct }}</em></span>
          <span class="cell hue-driver band" :title="driverReceipts[0].title"><b>{{ shipped.drivers }}</b><StatGlyph kind="driver" /></span>
          <span class="cell hue-driver band" :title="driverReceipts[2].title"><b>{{ shipped.dinsp }}</b><StatGlyph kind="insp" /></span>
          <span class="cell gap" :class="shipped.drvTone" :title="driverReceipts[2].title"><b>{{ shipped.drvGap }}</b><StatGlyph kind="driver" /></span>
          <div class="rankline driverline wide">
            <span v-for="cell in driverCats" :key="'g' + cell.n" class="rankchip" :class="cell.tone" :title="cell.title">
              <small>{{ shortCat[cell.n - 1] }}</small><b>{{ cell.text }}</b>
            </span>
          </div>
          <span class="cell hue-crash" :title="crashReceipt.title"><b>{{ shipped.crash }}</b><StatGlyph kind="crash" /></span>
          <span class="cell" :title="violReceipt.title"><b>{{ shipped.viol }}</b><StatGlyph kind="viol" /></span>
          <span class="cell gap" :class="shipped.avgTone" :title="avgReceipt.title"><b class="o">Ø</b><b>{{ shipped.avg }}</b></span>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>19 · AVG, seven labels in one row</h3>
      <p>AVG stays the main score. The seven ranks sit beside it as labels only: short name and the gap. The raw receipt stays off this strip.</p>
      <div class="frame try">
        <div class="board beside">
          <p class="avgchip chip" :class="shipped.avgTone" :title="groups.rest[1].title"><b class="o">Ø</b>{{ shipped.avg }}</p>
          <div class="rankstrip onerow">
            <span v-for="(cell, i) in cats" :key="cell.n" class="rankchip" :class="cell.tone" :title="cell.title"><small>{{ shortCat[i] }}</small><b>{{ cell.text }}</b></span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>20 · AVG, seven labels in two rows</h3>
      <p>Same labels. Four sit on the first row, three on the second, so a narrow column does not crush the names.</p>
      <div class="frame try">
        <div class="board beside">
          <p class="avgchip chip" :class="shipped.avgTone" :title="groups.rest[1].title"><b class="o">Ø</b>{{ shipped.avg }}</p>
          <div class="rankstrip tworow">
            <span v-for="(cell, i) in cats" :key="cell.n" class="rankchip" :class="cell.tone" :title="cell.title"><small>{{ shortCat[i] }}</small><b>{{ cell.text }}</b></span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>21 · AVG, seven labels in two columns</h3>
      <p>AVG on the left. The seven labels stack in two columns beside it.</p>
      <div class="frame try">
        <div class="board beside">
          <p class="avgchip chip" :class="shipped.avgTone" :title="groups.rest[1].title"><b class="o">Ø</b>{{ shipped.avg }}</p>
          <div class="rankstrip twocol">
            <span v-for="(cell, i) in cats" :key="cell.n" class="rankchip" :class="cell.tone" :title="cell.title"><small>{{ shortCat[i] }}</small><b>{{ cell.text }}</b></span>
          </div>
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>22 · AVG in the middle</h3>
      <p>AVG sits in the center cell. The seven labels fill the other cells around it.</p>
      <div class="frame try">
        <div class="board cross">
          <span class="rankchip" :class="cats[0].tone" :title="cats[0].title"><small>{{ shortCat[0] }}</small><b>{{ cats[0].text }}</b></span>
          <span class="rankchip" :class="cats[1].tone" :title="cats[1].title"><small>{{ shortCat[1] }}</small><b>{{ cats[1].text }}</b></span>
          <span class="rankchip" :class="cats[2].tone" :title="cats[2].title"><small>{{ shortCat[2] }}</small><b>{{ cats[2].text }}</b></span>
          <span class="rankchip" :class="cats[3].tone" :title="cats[3].title"><small>{{ shortCat[3] }}</small><b>{{ cats[3].text }}</b></span>
          <p class="avgchip chip" :class="shipped.avgTone" :title="groups.rest[1].title"><b class="o">Ø</b>{{ shipped.avg }}</p>
          <span class="rankchip" :class="cats[4].tone" :title="cats[4].title"><small>{{ shortCat[4] }}</small><b>{{ cats[4].text }}</b></span>
          <span class="rankchip" :class="cats[5].tone" :title="cats[5].title"><small>{{ shortCat[5] }}</small><b>{{ cats[5].text }}</b></span>
          <span class="rankchip" :class="cats[6].tone" :title="cats[6].title"><small>{{ shortCat[6] }}</small><b>{{ cats[6].text }}</b></span>
          <span class="rankchip ghost" />
        </div>
      </div>
    </section>

    <section class="variant">
      <h3>23 · As shipped, ranks beside fleet and driver</h3>
      <p>The original shipped card. Fleet holds Maint, Hazmat, and Crash. Driver holds Unsafe, Hours, Drugs, and Fitness. The labels sit on those two rows.</p>
      <div class="frame try shipped-try">
        <div class="board shipped">
          <div class="seen" :title="shipped.seenTitle">
            <span class="seen-n">{{ shipped.seenText }}</span>
            <StatGlyph kind="truck" />
            <StatGlyph kind="insp" />
            <b :class="shipped.seenTone">{{ shipped.seenPct }}</b>
          </div>
          <div class="shipranks">
            <div class="g3">
              <span class="n hue-fleet"><StatGlyph kind="truck" /><b>{{ shipped.fleet }}</b></span>
              <span class="n hue-fleet"><StatGlyph kind="insp" /><b>{{ shipped.vinsp }}</b></span>
              <span class="chip" :class="shipped.vehTone"><StatGlyph kind="truck" /><b>{{ shipped.vehGap }}</b></span>
              <span class="n hue-driver"><StatGlyph kind="driver" /><b>{{ shipped.drivers }}</b></span>
              <span class="n hue-driver"><StatGlyph kind="insp" /><b>{{ shipped.dinsp }}</b></span>
              <span class="chip" :class="shipped.drvTone"><StatGlyph kind="driver" /><b>{{ shipped.drvGap }}</b></span>
              <span class="n hue-driver"><StatGlyph kind="cdl" /><b>{{ shipped.cdl }}</b></span>
              <span class="n hue-crash"><StatGlyph kind="crash" /><b>{{ shipped.crash }}</b></span>
              <span class="n"><StatGlyph kind="viol" /><b>{{ shipped.viol }}</b></span>
              <span class="n faint"><StatGlyph kind="trailer" /><b>{{ shipped.trailers }}</b></span>
              <span />
              <span class="chip" :class="shipped.avgTone"><b class="o">Ø</b><b>{{ shipped.avg }}</b></span>
            </div>
            <div class="side-ranks">
              <div class="rankstrip fleet-ranks">
                <span v-for="cell in fleetCats" :key="cell.n" class="rankchip" :class="cell.tone" :title="cell.title"><small>{{ shortCat[cell.n - 1] }}</small><b>{{ cell.text }}</b></span>
              </div>
              <div class="rankstrip driver-ranks">
                <span v-for="cell in driverCats" :key="cell.n" class="rankchip" :class="cell.tone" :title="cell.title"><small>{{ shortCat[cell.n - 1] }}</small><b>{{ cell.text }}</b></span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <p class="who" :title="headline.title">{{ headline.primaryFull }} · USDOT {{ carrier.dot.toLocaleString('en-US') }}</p>
  </div>
</template>

<style scoped>
.ranks { display: flex; flex-wrap: wrap; gap: 14px; align-items: start; margin-top: 14px; }
.variant { flex: 1 1 300px; min-width: min(100%, 300px); max-width: 100%; }
.variant:has(.pulsefit) { flex: 0 1 300px; min-width: min(100%, 273px); }
.variant.wide { flex: 1 1 100%; min-width: min(100%, 560px); }
.variant h3 { margin: 0 0 4px; font-size: 13px; letter-spacing: -0.02em; }
.variant > p { margin: 0 0 8px; font-size: 12px; line-height: 1.45; color: var(--omc-muted); }
.frame { width: min(100%, var(--w)); }
.board {
  width: 100%;
  box-sizing: border-box;
  padding: 6px;
  border: 1px solid var(--omc-line);
  border-radius: 8px;
  background: var(--omc-surface);
  container-type: inline-size;
  container-name: ranks;
  font-variant-numeric: tabular-nums;
}
.board :deep(.stat-glyph) { width: 12px; height: 12px; flex: none; }
h4 { margin: 6px 0 2px; font-size: 10px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #527065; }
h4:first-child { margin-top: 0; }
.frame.cols { width: min(100%, max(var(--w), 280px)); }
.frame.pair { width: min(100%, max(calc(var(--w) * 2), 560px)); }
.frame.pulsefit { width: min(100%, 273px); }
.frame.countsfit { width: min(100%, var(--w), 228px); }
.live24.topranks .rankline { margin-top: 3px; margin-bottom: 3px; }
.live24 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px 4px; padding: 4px; }
.live24 .cell.seen { flex-direction: column; align-items: flex-end; justify-content: center; gap: 0; min-height: 22px; padding: 1px 2px; border-radius: 3px; background: #f3f6f8; color: #3d5564; }
.live24 .seen-top { display: flex; align-items: center; justify-content: flex-end; gap: 2px; max-width: 100%; }
.live24 .cell.seen b { font-size: clamp(7px, calc((100cqi - 18px) / 3 / (var(--ch) + 1.6) / 0.58), 10px); font-weight: 750; letter-spacing: -0.03em; color: #3d5564; }
.live24 .cell.seen .stat-glyph { width: 10px; height: 10px; color: #5d7380; }
.live24 .cell.seen em { font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; font-style: italic; font-size: 9px; font-weight: 700; line-height: 1; letter-spacing: -0.02em; }
.live24 .cell.seen em.plus { color: #2f7a4d; }
.live24 .cell.seen em.minus { color: #9a534e; }
.live24 .cell.seen em.even { color: #5d7380; }
.live24 .cell { display: flex; justify-content: flex-end; align-items: center; gap: 2px; min-width: 0; min-height: 16px; font-size: 12px; font-weight: 650; white-space: nowrap; }
.live24 .cell b { font-size: clamp(8px, calc((100cqi - 16px) / 3 / 7.2 / 0.62), 12px); font-variant-numeric: tabular-nums; }
.live24 .cell .stat-glyph { width: 10px; height: 10px; }
.live24 .cell.faint { font-size: 12px; color: #3d5c73; background: var(--omc-bg); border-radius: 3px; padding: 0 3px; }
.live24 .cell.band { background: #e7f0fa; border-radius: 3px; }
.live24 .cell.gap { border-radius: 3px; padding: 0 3px; }
.live24 .cell.gap.clean { color: #14532d; background: #cfe6b8; }
.live24 .cell.gap.marked { color: #9f1239; background: #f6e4e6; }
.live24 .cell.gap.same { color: var(--omc-slate-700); background: var(--omc-slate-200); }
.live24 .cell.gap.none { color: var(--omc-slate-500); }
.live24 .rankline, .live24 .ranksplit { grid-column: 1 / -1; }
.live24 .rankline { display: flex; gap: 2px; margin-top: 2px; }
.live24 .rankline .rankchip { flex: 1 1 0; min-width: 0; padding: 2px 0; }
.live24 .rankline .rankchip small { font-size: 7px; }
.live24 .rankline .rankchip b { font-size: 9px; }
@container ranks (max-width: 180px) {
  .live24 .cell:not(.seen) > .stat-glyph { display: none; }
  .live24 .rankline { flex-wrap: wrap; }
  .live24 .rankline .rankchip { flex: 1 1 22%; }
}
.live24 .ranksplit { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; }
.live24 .wide { grid-column: 1 / -1; }
.icon24 { padding: 3px; }
.listfit { display: flex; flex-direction: column; gap: 3px; }
.listfit :deep(.inspection-pulse) { padding: 0; border: 0; background: transparent; }
.i24 { display: flex; flex-direction: column; gap: 2px; }
.i24-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1px 8px; }
.i24-cell { display: inline-flex; align-items: center; justify-content: flex-end; gap: 2px; min-width: 0; font-size: 11px; font-weight: 750; white-space: nowrap; }
.i24-marks { display: inline-flex; align-items: center; gap: 1px; margin-right: auto; }
.i24-cell small { font-size: 9px; font-weight: 650; color: #0b6f84; font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
.i24-cell .chip { min-height: 13px; padding: 0 2px; font-size: 10px; font-style: normal; }
.i24-cell .chip.none { padding: 0; }
.i24-ranks { display: flex; gap: 2px; }
.i24-ranks .rankchip { flex: 1 1 0; min-width: 0; flex-direction: column; gap: 0; padding: 1px 0; }
.i24-ranks .rankchip :deep(svg), .i24-ranks .rankchip :deep(.stat-glyph) { width: 11px; height: 11px; }
.i24-ranks .rankchip :deep(svg.drugs-pair) { width: 15px; }
.i24-ranks .rankchip b { font-size: 9px; }
.i24-foot { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; }
.i24-foot span { display: inline-flex; align-items: center; gap: 2px; }
.i24-foot .chip { margin-left: auto; min-height: 14px; }
.splitnamed { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; }
.splitnamed .pane { min-width: 0; }
.splitnamed .rest { grid-column: 1 / -1; }
.splitnamed h4 { margin-top: 0; }
.wrap { display: grid; grid-template-columns: 14px minmax(0, 1fr) minmax(3.8em, max-content) minmax(3.6em, max-content) minmax(2.8em, max-content); column-gap: 6px; row-gap: 2px; align-items: baseline; }
.wrap .colhead, .wrap .line { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; }
.wrap h4 { grid-column: 1 / -1; }
.colhead { font-size: 9px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-faint); }
.colhead span:nth-child(3), .colhead span:nth-child(5) { text-align: right; }
.colhead span:nth-child(4) { text-align: right; color: #0b6f84; }
.line { padding: 3px 0; border-top: 1px solid var(--omc-bg); }
.nm { font-size: 11px; font-weight: 650; color: var(--omc-slate-500); min-width: 0; }
.count, .named .num { font-size: 13px; font-weight: 750; text-align: right; white-space: nowrap; }
.rate { display: inline-flex; justify-content: flex-end; align-items: baseline; gap: 1px; min-width: 3.4em; padding-left: 6px; border-left: 1px solid #d5e0e6; color: #0b6f84; font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 11px; font-weight: 600; white-space: nowrap; }
.rate b { font: inherit; font-weight: 650; color: inherit; }
.rate small { font-size: 9px; font-weight: 750; color: #3d8ea0; letter-spacing: 0.02em; }
.rate.blank { color: var(--omc-slate-300); border-left-color: var(--omc-bg); }
.chip { display: inline-flex; justify-content: flex-end; min-height: 16px; padding: 0 4px; border-radius: 3px; font-size: 12px; font-weight: 750; }
.chip.clean, .step.clean { color: #14532d; background: #cfe6b8; }
.chip.marked, .step.marked { color: #9f1239; background: #f6e4e6; }
.chip.same, .step.same { color: var(--omc-slate-700); background: var(--omc-slate-200); }
.chip.none, .step.none { color: var(--omc-slate-400); background: transparent; }
.hue-driver { color: var(--omc-num-drivers); }
.hue-crash { color: var(--omc-num-crash); }
.hue-fleet, .hue-plain { color: var(--omc-num); }
.o { font-size: 10px; }
.step { display: grid; grid-template-columns: 14px minmax(0, 1fr) auto; gap: 6px; align-items: center; margin: 0 0 4px; padding: 4px 6px; border-radius: 6px; font-size: 12px; }
.step b { font-weight: 800; }
.named { display: grid; grid-template-columns: minmax(0, 1fr) minmax(3.8em, max-content) minmax(3.8em, max-content) minmax(2.8em, max-content); column-gap: 0; row-gap: 2px; align-items: baseline; }
.named .head, .nrow { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; }
.named h4 { grid-column: 1 / -1; }
.named .head { font-size: 9px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-faint); }
.named .head span:nth-child(3) { color: #0b6f84; }
.named .nm { display: flex; align-items: center; gap: 3px; margin: 0; min-width: 0; }
.named .num, .named .rate, .named .chip, .named .head span:nth-child(n+2) { justify-content: flex-end; text-align: right; white-space: nowrap; }
.named .num, .named .head span:nth-child(2) { font-size: 12px; padding-right: 6px; border-right: 1px solid #d5e0e6; }
.named .head span:nth-child(2) { font-size: 9px; }
.named .rate, .named .head span:nth-child(3) { padding: 0 6px; border-left: 0; border-right: 1px solid #d5e0e6; }
.named .chip, .named .head span:nth-child(4) { margin-left: 6px; }
.named i { display: none; font-style: normal; }
.nrow { min-height: 18px; padding: 2px 0; }
.who { flex: 1 1 100%; margin: 0; font-size: 11px; color: var(--omc-slate-500); }
.frame.try { width: min(100%, max(var(--w), 320px)); }
.frame.shipped-try { width: min(100%, max(var(--w), 420px)); }
.beside { display: flex; gap: 8px; align-items: stretch; }
.avgchip { display: inline-flex; align-items: center; justify-content: center; gap: 3px; margin: 0; min-width: 58px; padding: 4px 8px; font-size: 22px; font-weight: 800; letter-spacing: -0.04em; line-height: 1; }
.avgchip.clean { color: #14532d; background: #cfe6b8; }
.avgchip.marked { color: #9f1239; background: #f6e4e6; }
.avgchip.same { color: var(--omc-slate-700); background: var(--omc-slate-200); }
.avgchip.none { color: var(--omc-slate-400); background: #f4f7f8; }
.rankstrip { display: flex; flex: 1 1 auto; flex-wrap: wrap; gap: 3px; align-content: center; min-width: 0; }
.rankstrip.onerow { flex-wrap: nowrap; }
.rankchip { flex: 1 1 0; min-width: 42px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 3px 2px; border-radius: 4px; background: var(--omc-bg); }
.onerow .rankchip { min-width: 0; padding: 3px 1px; }
.onerow .rankchip small { font-size: 7px; }
.rankchip small { font-size: 8px; font-weight: 700; line-height: 1.1; }
.rankchip b { font-size: 11px; font-weight: 750; }
.rankchip.clean { background: #cfe6b8; color: #14532d; }
.rankchip.marked { background: #f6e4e6; color: #9f1239; }
.rankchip.same { background: var(--omc-slate-200); color: var(--omc-slate-700); }
.rankchip.none { color: var(--omc-slate-400); }
.rankchip.ghost { background: transparent; }
.tworow .rankchip { flex: 1 1 22%; }
.twocol { display: grid; grid-template-columns: 1fr 1fr; }
.twocol .rankchip { flex: none; }
.cross { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3px; }
.cross .avgchip { min-height: 42px; }
.shipped .seen { display: flex; justify-content: flex-end; align-items: center; gap: 3px; min-height: 16px; font-size: 11px; color: #5d7380; }
.shipped .seen b.plus { color: #3d7a56; }
.shipped .seen b.minus { color: #9a534e; }
.shipranks { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(92px, 0.85fr); gap: 6px; align-items: start; }
.g3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2px 4px; align-items: center; }
.n, .chip { display: flex; align-items: center; gap: 2px; min-width: 0; }
.n { justify-content: flex-end; font-weight: 700; font-size: 12px; }
.shipped .n b {
  white-space: nowrap;
  font-size: clamp(8px, calc(((100cqi - 28px) / 3 - 16px) / 7 / 0.72), 12px);
}
.faint { color: #3d5c73; font-size: 10px; }
.side-ranks { display: grid; grid-template-rows: repeat(4, minmax(16px, auto)); gap: 2px; }
.fleet-ranks { grid-row: 1; }
.driver-ranks { grid-row: 2; }
.fleet-ranks, .driver-ranks { flex-wrap: nowrap; }
.fleet-ranks .rankchip, .driver-ranks .rankchip { flex: 1 1 0; min-width: 0; }
@container ranks (max-width: 280px) {
  .beside { flex-direction: column; }
  .avgchip { align-self: flex-start; }
  .shipranks { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .splitnamed { grid-template-columns: 1fr; }
}
@container ranks (max-width: 180px) {
  .wrap, .named { display: block; }
  .colhead, .named .head { display: none; }
  .wrap .line, .nrow { display: flex; flex-wrap: wrap; grid-column: auto; gap: 1px 8px; border-top: 1px solid var(--omc-bg); padding: 3px 0; }
  .named i { display: block; font-size: 9px; font-weight: 750; letter-spacing: 0.04em; text-transform: uppercase; color: var(--omc-faint); }
  .named .num, .named .rate, .named .chip, .wrap .count, .wrap .rate, .wrap .chip { display: flex; flex-direction: column; align-items: flex-end; }
  .named .num, .named .rate, .rate { border: 0; padding-left: 0; padding-right: 0; }
}
</style>
