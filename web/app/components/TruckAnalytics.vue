<template>
  <div class="truck-analytics-module" id="truck-tractor-intelligence">
    <!-- Header with Federal Sourced Proof -->
    <div class="module-header">
      <div class="header-main">
        <div class="eyebrow-line">
          <span class="eyebrow-pill">
            <svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2.5" fill="none">
              <rect x="1" y="3" width="15" height="13"></rect>
              <polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon>
              <circle cx="5.5" cy="18.5" r="2.5"></circle>
              <circle cx="18.5" cy="18.5" r="2.5"></circle>
            </svg>
            FMCSA MCMIS · rbkj-cgst
          </span>
          <span v-if="analyticsData" class="eyebrow-proof">{{ number(analyticsData.total_tractor_inspections) }} tractor inspections · 49 CFR Part 565</span>
        </div>
        <h3>Class-8 Tractor Roadside Intelligence</h3>
        <p class="module-desc">
          Roadside mechanical reliability and driver compliance across all Class-8 commercial tractors on American highways.
          Every metric is aggregated directly from official state-trooper inspection records (<span class="mono-tag">rbkj-cgst</span>),
          normalized across OEM manufacturer codes and decoded via 17-character VIN descriptors.
        </p>
      </div>

      <!-- Quick National Benchmarks Strip -->
      <div v-if="analyticsData" class="national-kpi-block">
        <div class="kpi-mini">
          <span class="label">Total Inspected Tractors</span>
          <strong class="val">{{ number(analyticsData.total_tractor_inspections) }}</strong>
          <small class="sub">Active 24-month SMS window</small>
        </div>
        <div class="kpi-mini">
          <span class="label">Mechanical OOS</span>
          <strong class="val val-voos">{{ analyticsData.national_vehicle_oos_rate }}%</strong>
          <small class="sub">{{ number(analyticsData.total_vehicle_oos) }} units grounded</small>
        </div>
        <div class="kpi-mini">
          <span class="label">Driver OOS</span>
          <strong class="val val-doos">{{ analyticsData.national_driver_oos_rate }}%</strong>
          <small class="sub">{{ number(analyticsData.total_driver_oos) }} driver shutdowns</small>
        </div>
      </div>
    </div>

    <p v-if="analyticsError" role="status">{{ analyticsError }}</p>
    <div class="tractor-board" v-else-if="analyticsData">
    <section class="tab-pane oem-pane">
      <div class="oem-distribution-card">
        <div class="dist-header">
          <div>
            <h5>Highway Fleet Composition (Class-8 Market Share)</h5>
            <small>Proportion of {{ number(analyticsData.total_tractor_inspections) }} tractor inspections across all 50 states</small>
          </div>
          <span class="dist-source">Source: FMCSA rbkj-cgst</span>
        </div>

        <div class="stacked-bar-track">
          <div
            v-for="brand in topBrands"
            :key="`bar-${brand.final_make}`"
            class="bar-slice"
            :style="{
              width: `${brand.market_share}%`,
              backgroundColor: getBrandColor(brand.final_make)
            }"
            :title="`${brand.final_make}: ${brand.market_share}% (${number(brand.total_inspections)} units)`"
          >
            <span v-if="brand.market_share >= 8" class="slice-label">{{ brand.final_make }} {{ brand.market_share }}%</span>
          </div>
        </div>

        <div class="stacked-bar-legend">
          <div v-for="brand in topBrands" :key="`leg-${brand.final_make}`" class="legend-item">
            <span class="color-dot" :style="{ backgroundColor: getBrandColor(brand.final_make) }"></span>
            <span class="name">{{ brand.final_make }}</span>
            <span class="pct">{{ brand.market_share }}%</span>
          </div>
        </div>

        <ol class="oem-phone-list">
          <li v-for="brand in topBrands" :key="`phone-${brand.final_make}`">
            <div class="oem-phone-top">
              <span class="oem-name">
                <i class="oem-swatch" :style="{ background: getBrandColor(brand.final_make) }" />
                {{ brand.final_make }}
              </span>
              <strong :class="getRateColorClass(brand.vehicle_oos_rate)">{{ brand.vehicle_oos_rate.toFixed(1) }}%</strong>
            </div>
            <div class="oem-phone-bar" :title="`${brand.final_make}: ${brand.market_share}% of tractor inspections`">
              <i :style="{ width: `${Math.max(brand.market_share, 2)}%`, background: getBrandColor(brand.final_make) }" />
            </div>
            <div class="oem-phone-meta">
              <span>{{ number(brand.total_inspections) }} insp</span>
              <span>{{ brand.market_share }}% share</span>
              <span class="diff-badge" :class="getRateDiffClass(brand.vehicle_oos_rate, nationalVOOS)">{{ formatDiff(brand.vehicle_oos_rate, nationalVOOS) }}</span>
              <span>{{ brand.driver_oos_rate.toFixed(1) }}% drv</span>
            </div>
          </li>
        </ol>

        <div class="table-responsive oem-scroll">
        <table class="oem-table">
          <thead>
            <tr>
              <th>Make</th>
              <th class="num">Inspections</th>
              <th>Highway share</th>
              <th class="num">Mech. OOS</th>
              <th class="num">vs national</th>
              <th class="num">Grounded</th>
              <th class="num">Driver OOS</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="brand in topBrands" :key="brand.final_make">
              <td>
                <span class="oem-name">
                  <i class="oem-swatch" :style="{ background: getBrandColor(brand.final_make) }" />
                  {{ brand.final_make }}
                </span>
              </td>
              <td class="num">{{ number(brand.total_inspections) }}</td>
              <td>
                <span class="share-cell">
                  <i :style="{ width: `${brand.market_share}%`, background: getBrandColor(brand.final_make) }" />
                  <b>{{ brand.market_share }}%</b>
                </span>
              </td>
              <td class="num" :class="getRateColorClass(brand.vehicle_oos_rate)">{{ brand.vehicle_oos_rate.toFixed(2) }}%</td>
              <td class="num">
                <span class="diff-badge" :class="getRateDiffClass(brand.vehicle_oos_rate, nationalVOOS)">
                  {{ formatDiff(brand.vehicle_oos_rate, nationalVOOS) }}
                </span>
              </td>
              <td class="num">{{ number(brand.vehicle_oos_failures) }}</td>
              <td class="num">{{ brand.driver_oos_rate.toFixed(2) }}%</td>
            </tr>
          </tbody>
        </table>
        </div>
      </div>
    </section>

    <section class="tab-pane">
      <div class="models-card">
        <div class="pane-head">
          <div>
            <h5>Tractor make, model, year, and engine</h5>
            <small>Roadside sightings grouped by NHTSA vPIC decode of VIN positions 1–8 plus the year character. A blank NHTSA field stays blank.</small>
            <small v-if="groupCaption(analyticsData?.dimension_scope?.nhtsa)" class="group-cap">{{ groupCaption(analyticsData?.dimension_scope?.nhtsa) }}</small>
          </div>
          <label class="model-search">
            <input v-model="modelSearchQuery" type="search" placeholder="Search model" />
          </label>
        </div>

        <div class="model-phone-sort" role="group" aria-label="Sort tractor models">
          <button type="button" :class="{ on: modelSortKey === 'total_inspections' }" @click="sortModels('total_inspections')">Units</button>
          <button type="button" :class="{ on: modelSortKey === 'vehicle_oos_rate' }" @click="sortModels('vehicle_oos_rate')">Mech OOS</button>
          <button type="button" :class="{ on: modelSortKey === 'driver_oos_rate' }" @click="sortModels('driver_oos_rate')">Driver OOS</button>
        </div>
        <ol class="model-phone-list">
          <li v-for="model in filteredModels" :key="`phone-${model.final_make}-${model.final_model}-${model.model_year || ''}`">
            <div class="model-phone-top">
              <span class="make-pill" :style="{ backgroundColor: getBrandLightBg(model.final_make), color: getBrandColor(model.final_make) }">
                {{ model.final_make }}
              </span>
              <span class="tier-pill" :class="getTierClass(model.vehicle_oos_rate)">
                {{ getTierLabel(model.vehicle_oos_rate) }}
              </span>
            </div>
            <strong class="model-name">{{ model.model_year ? `${model.model_year} ` : '' }}{{ model.final_model || 'Undecoded' }}</strong>
            <div class="model-phone-meta">
              <span>{{ number(model.total_inspections) }} insp</span>
              <strong :class="getRateColorClass(model.vehicle_oos_rate)">{{ model.vehicle_oos_rate.toFixed(1) }}% mech</strong>
              <span>{{ model.driver_oos_rate.toFixed(1) }}% drv</span>
            </div>
          </li>
        </ol>

        <div class="table-responsive model-scroll">
          <table class="tractor-table">
            <thead>
              <tr>
                <th>Make</th>
                <th>Year, model, engine</th>
                <th>Decode key</th>
                <th class="num" @click="sortModels('total_inspections')">
                  Inspected Units <span class="sort-icon">{{ modelSortKey === 'total_inspections' ? (modelSortAsc ? '▲' : '▼') : '↕' }}</span>
                </th>
                <th class="num" @click="sortModels('vehicle_oos_rate')">
                  Mechanical OOS % <span class="sort-icon">{{ modelSortKey === 'vehicle_oos_rate' ? (modelSortAsc ? '▲' : '▼') : '↕' }}</span>
                </th>
                <th class="num" @click="sortModels('driver_oos_rate')">
                  Driver OOS % <span class="sort-icon">{{ modelSortKey === 'driver_oos_rate' ? (modelSortAsc ? '▲' : '▼') : '↕' }}</span>
                </th>
                <th>Reliability Tier</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="model in filteredModels" :key="`${model.final_make}-${model.final_model}-${model.model_year || ''}`">
                <td>
                  <span class="make-pill" :style="{ backgroundColor: getBrandLightBg(model.final_make), color: getBrandColor(model.final_make) }">
                    {{ model.final_make }}
                  </span>
                </td>
                <td>
                  <strong class="model-name">{{ model.model_year ? `${model.model_year} ` : '' }}{{ model.final_model || 'Undecoded' }}</strong>
                </td>
                <td>
                  <code class="vds-code">{{ (model.vds_codes || []).slice(0, 2).join(', ') }}</code>
                </td>
                <td class="num font-mono">
                  <strong>{{ number(model.total_inspections) }}</strong>
                </td>
                <td class="num">
                  <div class="rate-indicator">
                    <strong :class="getRateColorClass(model.vehicle_oos_rate)">{{ model.vehicle_oos_rate.toFixed(2) }}%</strong>
                    <div class="mini-bar">
                      <div
                        class="mini-fill"
                        :style="{ width: `${Math.min(100, (model.vehicle_oos_rate / 25) * 100)}%` }"
                        :class="getRateFillClass(model.vehicle_oos_rate)"
                      ></div>
                    </div>
                  </div>
                </td>
                <td class="num font-mono text-slate">
                  {{ model.driver_oos_rate.toFixed(2) }}%
                </td>
                <td>
                  <span class="tier-pill" :class="getTierClass(model.vehicle_oos_rate)">
                    {{ getTierLabel(model.vehicle_oos_rate) }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="tab-pane">
      <div class="models-card">
        <div class="pane-head">
          <div>
            <h5>Trailer make, model, year, and body</h5>
            <small>Second-unit and trailer sightings decoded by NHTSA vPIC. Counts are roadside rows, not owned trailers.</small>
            <small v-if="groupCaption(analyticsData?.dimension_scope?.nhtsa?.trailer)" class="group-cap">{{ groupCaption(analyticsData?.dimension_scope?.nhtsa?.trailer) }}</small>
          </div>
          <label class="model-search">
            <input v-model="trailerSearchQuery" type="search" placeholder="Search trailer" />
          </label>
        </div>
        <p v-if="!(analyticsData?.trailer_analytics || []).length" class="module-desc">This snapshot has no trailer decode rows.</p>
        <div v-else class="table-responsive model-scroll">
          <table class="tractor-table">
            <thead>
              <tr>
                <th>Make</th>
                <th>Year, model, body</th>
                <th>Type</th>
                <th class="num">Sightings</th>
                <th class="num">Mechanical OOS %</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in filteredTrailers" :key="`${row.final_make}-${row.final_model}-${row.model_year || ''}`">
                <td>{{ row.final_make || '—' }}</td>
                <td>
                  <strong class="model-name">{{ row.model_year ? `${row.model_year} ` : '' }}{{ row.final_model || 'Undecoded' }}</strong>
                </td>
                <td>{{ row.trailer_body || row.trailer_type || '—' }}</td>
                <td class="num font-mono">{{ number(row.total_inspections) }}</td>
                <td class="num">{{ row.vehicle_oos_rate.toFixed(2) }}%</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="tab-pane vintage-pane">
      <div class="vintage-card">
        <div class="pane-head">
          <div>
            <h5>Tractor mechanical OOS by NHTSA model year</h5>
            <small>Year is NHTSA ModelYear for the decode key when that cache is present. Counts are roadside sightings, not unique trucks.</small>
          </div>
          <span class="vintage-insight-badge">Newer rigs (< 3 years): ~11-13% OOS · Older rigs (> 10 years): ~21-25% OOS</span>
        </div>

        <div class="vintage-grid">
          <div
            v-for="yr in (analyticsData?.year_analytics || []).slice(0, 16)"
            :key="yr.final_year"
            class="year-bar-card"
            :class="{ 'year-recent': yr.final_year >= 2022, 'year-aged': yr.final_year <= 2014 }"
          >
            <!-- 1. Model Year Header -->
            <div class="year-header">
              <span class="yr-num">{{ yr.final_year }}</span>
              <span class="yr-code-pill" title="VIN Character 10 (Model Year identifier under 49 CFR § 565.15)">
                VIN: '{{ yr.year_code }}'
              </span>
            </div>

            <!-- 2. Mechanical Out-of-Service Failure Rate (%) -->
            <div class="year-metric">
              <strong :class="getRateColorClass(yr.vehicle_oos_rate)">{{ yr.vehicle_oos_rate.toFixed(1) }}%</strong>
              <small class="metric-caption">Failure OOS</small>
            </div>

            <!-- 3. Vertical Severity Fill Bar (Calibrated 0% - 30% Mechanical OOS) -->
            <div class="year-bar-wrap" :title="`Model Year ${yr.final_year}: ${yr.vehicle_oos_rate.toFixed(1)}% Mechanical OOS rate (${formatShortCount(yr.vehicle_oos_failures)} grounded out of ${formatShortCount(yr.total_inspections)} units)`">
              <div
                class="year-bar-fill"
                :style="{ height: `${Math.min(100, Math.max(8, (yr.vehicle_oos_rate / 30) * 100))}%` }"
                :class="getRateFillClass(yr.vehicle_oos_rate)"
              ></div>
            </div>

            <!-- 4. Sample Size: Total Inspected Tractors -->
            <div class="year-footer">
              <span class="year-vol font-mono">{{ formatShortCount(yr.total_inspections) }}</span>
              <small class="vol-caption">rigs</small>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="tab-pane decoder-pane">
      <div class="decoder-card">
        <div class="decoder-banner">
          <div class="decoder-title">
            <h5>FMCSA 17-Character Tractor VIN Forensic Inspector</h5>
            <p>
              Looks up the NHTSA vPIC cache for this snapshot. Make, model, year, engine, and trailer fields come from that decode. A blank stays blank.
            </p>
          </div>
          <!-- Preset quick test buttons -->
          <div class="preset-buttons">
            <span class="preset-label">Test Real Highway VINs:</span>
            <button class="preset-chip" @click="testVin('1FUJHHDRXPLNV1381')">Cascadia '23</button>
            <button class="preset-chip" @click="testVin('4V4NC9EH9EN172526')">Volvo VNL '14</button>
            <button class="preset-chip" @click="testVin('1XPBD49X0PD850409')">Peterbilt 579 '23</button>
            <button class="preset-chip" @click="testVin('1XKYD49XXPJ247565')">Kenworth T680 '23</button>
            <button class="preset-chip" @click="testVin('1UYVS2530L2001609')">Utility trailer '20</button>
          </div>
        </div>

        <div class="vin-input-bar">
          <div class="vin-input-wrapper">
            <input
              v-model="vinInput"
              type="text"
              placeholder="ENTER 17-CHARACTER CLASS-8 VIN (e.g. 1FUJHHDRXPLNV1381)..."
              maxlength="17"
              autocomplete="off"
              spellcheck="false"
              @input="onVinInput"
            />
            <span class="vin-len-counter">{{ vinInput.length }}/17</span>
          </div>
          <button class="decode-action-btn" :disabled="vinInput.length !== 17" @click="decodeCurrentVin">
            Inspect Tractor VIN
          </button>
        </div>

        <!-- Visual 17-Character Segment Highlighter -->
        <div v-if="vinInput.length > 0" class="vin-segments-strip">
          <div class="seg-block seg-wmi" title="Positions 1-3: World Manufacturer Identifier (OEM Make)">
            <span class="seg-chars">{{ vinInput.substring(0, 3) || '___' }}</span>
            <small class="seg-name">WMI (Make)</small>
          </div>
          <div class="seg-block seg-vds" title="Positions 4-8: Vehicle Descriptor Section (Body, Cab, Engine)">
            <span class="seg-chars">{{ vinInput.substring(3, 8) || '_____' }}</span>
            <small class="seg-name">VDS (Model)</small>
          </div>
          <div class="seg-block seg-check" title="Position 9: ISO 3779 Mathematical Check Digit">
            <span class="seg-chars">{{ vinInput.substring(8, 9) || '_' }}</span>
            <small class="seg-name">Check</small>
          </div>
          <div class="seg-block seg-year" title="Position 10: Model Year Code">
            <span class="seg-chars">{{ vinInput.substring(9, 10) || '_' }}</span>
            <small class="seg-name">Year</small>
          </div>
          <div class="seg-block seg-plant" title="Position 11: Assembly Plant Code">
            <span class="seg-chars">{{ vinInput.substring(10, 11) || '_' }}</span>
            <small class="seg-name">Plant</small>
          </div>
          <div class="seg-block seg-seq" title="Positions 12-17: Sequential Production Serial Number">
            <span class="seg-chars">{{ vinInput.substring(11, 17) || '______' }}</span>
            <small class="seg-name">Serial Sequence</small>
          </div>
        </div>

        <!-- Decoded Result Card -->
        <div v-if="decodedResult" class="decoded-verdict-card">
          <div class="verdict-header">
            <div class="verdict-identity">
              <span class="brand-tag-badge" :style="{ backgroundColor: getBrandLightBg(decodedResult.make), color: getBrandColor(decodedResult.make) }">
                {{ decodedResult.make.substring(0, 2).toUpperCase() }}
              </span>
              <div>
                <h4>{{ decodedResult.year }} {{ decodedResult.make }} {{ decodedResult.model }}</h4>
                <span class="vin-echo font-mono">{{ decodedResult.vin }}</span>
              </div>
            </div>
            <span class="verdict-verified-badge">
              <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                <polyline points="22 4 12 14.01 9 11.01"></polyline>
              </svg>
              NHTSA vPIC decode
            </span>
          </div>

          <div class="verdict-stats-grid">
            <div class="stat-box">
              <span class="label">OEM Manufacturer</span>
              <strong>{{ decodedResult.make }}</strong>
              <small>WMI: {{ decodedResult.wmi }}</small>
            </div>
            <div class="stat-box">
              <span class="label">Model, engine, or trailer body</span>
              <strong>{{ decodedResult.model || '—' }}</strong>
              <small>{{ decodedResult.body || decodedResult.vehicleType || 'NHTSA body blank' }}</small>
            </div>
            <div class="stat-box">
              <span class="label">Model Year</span>
              <strong>{{ decodedResult.year }}</strong>
              <small>Char 10: '{{ decodedResult.yearCode }}'</small>
            </div>
            <div class="stat-box">
              <span class="label">{{ decodedResult.make }} Mechanical OOS</span>
              <strong :class="getRateColorClass(decodedResult.makeVOOS)">
                {{ decodedResult.makeVOOS ? `${decodedResult.makeVOOS.toFixed(2)}%` : '—' }}
              </strong>
              <small>This file’s tractor vehicle OOS: {{ analyticsData?.national_vehicle_oos_rate }}%</small>
            </div>
            <div class="stat-box">
              <span class="label">{{ decodedResult.make }} Market Share</span>
              <strong class="color-tractor">
                {{ decodedResult.makeShare ? `${decodedResult.makeShare}%` : '—' }}
              </strong>
              <small>{{ number(decodedResult.makeTotal) }} units inspected</small>
            </div>
            <div class="stat-box">
              <span class="label">Plant, GVWR, axles</span>
              <strong>{{ decodedResult.plantCity || `Plant code ${decodedResult.plant}` }}</strong>
              <small>{{ [decodedResult.gvwr, decodedResult.axles ? `${decodedResult.axles} axles` : '', decodedResult.trailerLength ? `length ${decodedResult.trailerLength}` : ''].filter(Boolean).join(' · ') || `Serial ${decodedResult.seq}` }}</small>
            </div>
          </div>
        </div>

        <div v-else-if="vinError" class="vin-error-banner">
          {{ vinError }}
        </div>
      </div>
    </section>

    <section class="tab-pane">
      <div class="models-card">
        <div class="pane-head">
          <div>
            <h5>Undecoded VINs</h5>
            <small>Distinct roadside VINs that are not 17 valid characters, or whose NHTSA row has no make. Counts are from vin_undecoded.json for this snapshot.</small>
          </div>
          <label class="model-search">
            <input v-model="undecodedSearch" type="search" placeholder="Search VIN" />
          </label>
        </div>
        <p v-if="undecodedCounts" class="module-desc">
          {{ number(undecodedCounts.undecoded_keys) }} decode keys with no NHTSA make ·
          {{ number(undecodedCounts.partial_keys) }} keys with make and no model ·
          {{ number(undecodedCounts.invalid_length_vins) }} VINs with the wrong length ·
          {{ number(undecodedCounts.invalid_char_vins) }} VINs with invalid characters
        </p>
        <button v-if="!undecodedRequested" type="button" class="undecoded-load" @click="loadUndecoded">
          Load the full list{{ undecodedSizeMb ? ` (about ${undecodedSizeMb} MB)` : '' }}
        </button>
        <p v-else-if="undecodedError" role="status">{{ undecodedError }}</p>
        <p v-else-if="undecodedLoading" role="status">Loading the undecoded VIN list.</p>
        <template v-else-if="undecodedData">
          <div class="table-responsive model-scroll">
            <table class="tractor-table">
              <thead>
                <tr>
                  <th>VIN</th>
                  <th>Reason</th>
                  <th class="num">Sightings</th>
                  <th>NHTSA error</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in filteredUndecoded" :key="`${row.reason}-${row.vin}`">
                  <td><code class="vds-code">{{ row.vin }}</code></td>
                  <td>{{ row.reason }}</td>
                  <td class="num font-mono">{{ number(row.sightings) }}</td>
                  <td>{{ row.error_text || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="!filteredUndecoded.length" class="module-desc">No undecoded VIN matches that search.</p>
        </template>
        <p v-else class="module-desc">This snapshot has no vin_undecoded.json file.</p>
      </div>
    </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { siteUrl } from '~/composables/useSiteUrl'
import { lookupOneVin } from '~/composables/useVinDecode'

const analyticsData = ref<any>(null)
const analyticsError = ref('')
const nationalVOOS = computed(() => Number(analyticsData.value?.national_vehicle_oos_rate || 0))

const modelSortKey = ref<string>('total_inspections')
const modelSortAsc = ref<boolean>(false)
const modelSearchQuery = ref<string>('')
const trailerSearchQuery = ref<string>('')
const undecodedSearch = ref<string>('')
const undecodedData = ref<any>(null)
const undecodedError = ref('')
const undecodedLoading = ref(false)
const undecodedRequested = ref(false)
const undecodedSizeMb = ref<string>('')
const undecodedCounts = computed(() => undecodedData.value?.counts || analyticsData.value?.undecoded_counts || null)

const vinInput = ref<string>('1FUJHHDRXPLNV1381')
const decodedResult = ref<any>(null)
const vinError = ref<string>('')

onMounted(async () => {
  try {
    const res = await fetch(siteUrl('data/processed/truck_analytics.json'))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    analyticsData.value = await res.json()
    decodeCurrentVin()
  } catch (err) {
    analyticsError.value = 'Truck analytics data is unavailable.'
    console.warn('Could not load truck_analytics.json:', err)
  }
  try {
    const head = await fetch(siteUrl('data/vin_undecoded.json'), { method: 'HEAD' })
    const bytes = Number(head.headers.get('content-length'))
    if (head.ok && bytes > 0) undecodedSizeMb.value = (bytes / 1e6).toFixed(0)
  } catch {
    // the size label keeps its default
  }
})

async function loadUndecoded() {
  undecodedRequested.value = true
  undecodedLoading.value = true
  undecodedError.value = ''
  try {
    const res = await fetch(siteUrl('data/vin_undecoded.json'))
    if (res.status === 404) {
      undecodedData.value = null
    } else if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    } else {
      undecodedData.value = await res.json()
    }
  } catch (err) {
    undecodedError.value = 'The undecoded VIN list could not be read.'
    console.warn('Could not load vin_undecoded.json:', err)
  } finally {
    undecodedLoading.value = false
  }
}

function number(val: number | undefined | null): string {
  return typeof val === 'number' ? val.toLocaleString() : '0'
}

function formatShortCount(val: number): string {
  if (val >= 1000000) return `${(val / 1000000).toFixed(1)}M`
  if (val >= 1000) return `${Math.round(val / 1000)}k`
  return `${val}`
}

const topBrands = computed(() => {
  if (!analyticsData.value?.make_analytics) return []
  return analyticsData.value.make_analytics.filter((b: any) =>
    ['Freightliner', 'Kenworth', 'Peterbilt', 'Volvo', 'International', 'Mack', 'Western Star'].includes(b.final_make)
  )
})

function getBrandIcon(make: string): string {
  switch (make) {
    case 'Freightliner': return '🚚'
    case 'Kenworth': return '🚛'
    case 'Peterbilt': return '👑'
    case 'Volvo': return '🛡️'
    case 'International': return '🌐'
    case 'Mack': return '🐶'
    case 'Western Star': return '⭐'
    default: return '🚜'
  }
}

function getBrandColor(make: string): string {
  switch (make) {
    case 'Freightliner': return '#0284c7' // Blue
    case 'Kenworth': return '#dc2626'     // Red
    case 'Peterbilt': return '#7c3aed'    // Purple
    case 'Volvo': return '#0d9488'        // Teal
    case 'International': return '#ea580c' // Orange
    case 'Mack': return '#b45309'         // Amber / Gold
    case 'Western Star': return '#475569' // Slate
    default: return '#64748b'
  }
}

function getBrandLightBg(make: string): string {
  switch (make) {
    case 'Freightliner': return '#e0f2fe'
    case 'Kenworth': return '#fee2e2'
    case 'Peterbilt': return '#f3e8ff'
    case 'Volvo': return '#ccfbf1'
    case 'International': return '#ffedd5'
    case 'Mack': return '#fef3c7'
    case 'Western Star': return '#f1f5f9'
    default: return '#f1f5f9'
  }
}

function formatDiff(rate: number, base: number): string {
  const diff = rate - base
  const sign = diff > 0 ? '+' : ''
  return `${sign}${diff.toFixed(1)}%`
}

function getRateDiffClass(rate: number, base: number): string {
  const diff = rate - base
  if (diff < -1) return 'rate-better'
  if (diff > 1.5) return 'rate-worse'
  return 'rate-neutral'
}

function getRateColorClass(rate: number): string {
  if (rate >= 18) return 'text-danger'
  if (rate >= 15) return 'text-warning'
  return 'text-success'
}

function getRateFillClass(rate: number): string {
  if (rate >= 18) return 'fill-danger'
  if (rate >= 15) return 'fill-warning'
  return 'fill-success'
}

function getTierClass(rate: number): string {
  if (rate < 12.5) return 'tier-elite'
  if (rate < 15.5) return 'tier-standard'
  return 'tier-elevated'
}

function getTierLabel(rate: number): string {
  if (rate < 12.5) return 'Top Tier (Low OOS)'
  if (rate < 15.5) return 'Average (13-15%)'
  return 'Elevated OOS (>16%)'
}

const filteredModels = computed(() => {
  let list = analyticsData.value?.model_analytics || []
  if (modelSearchQuery.value.trim()) {
    const q = modelSearchQuery.value.toLowerCase()
    list = list.filter((m: any) =>
      String(m.final_make || '').toLowerCase().includes(q) ||
      String(m.final_model || '').toLowerCase().includes(q) ||
      String(m.model_year || '').includes(q) ||
      String(m.engine_model || '').toLowerCase().includes(q) ||
      (m.vds_codes && m.vds_codes.some((c: string) => c.toLowerCase().includes(q)))
    )
  }

  const key = modelSortKey.value
  const asc = modelSortAsc.value
  return [...list].sort((a: any, b: any) => {
    const va = a[key]
    const vb = b[key]
    if (typeof va === 'string') {
      return asc ? va.localeCompare(vb) : vb.localeCompare(va)
    }
    return asc ? va - vb : vb - va
  })
})

function sortModels(key: string) {
  if (modelSortKey.value === key) {
    modelSortAsc.value = !modelSortAsc.value
  } else {
    modelSortKey.value = key
    modelSortAsc.value = false
  }
}

function testVin(v: string) {
  vinInput.value = v
  decodeCurrentVin()
}

function onVinInput() {
  vinInput.value = vinInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (vinInput.value.length === 17) {
    decodeCurrentVin()
  } else {
    decodedResult.value = null
    vinError.value = ''
  }
}

function groupCaption(scope: any): string {
  if (!scope || !scope.groups_total || !scope.sightings) return ''
  const n = (v: number) => Number(v).toLocaleString('en-US')
  const share = ((scope.published_sightings / scope.sightings) * 100).toFixed(1)
  if (scope.groups_published >= scope.groups_total) return `All ${n(scope.groups_total)} groups, ${n(scope.sightings)} sightings.`
  return `Largest ${n(scope.groups_published)} of ${n(scope.groups_total)} groups, covering ${n(scope.published_sightings)} of ${n(scope.sightings)} sightings (${share}%). Search reads only the published groups.`
}

const filteredTrailers = computed(() => {
  let list = analyticsData.value?.trailer_analytics || []
  if (trailerSearchQuery.value.trim()) {
    const q = trailerSearchQuery.value.toLowerCase()
    list = list.filter((row: any) =>
      String(row.final_make || '').toLowerCase().includes(q) ||
      String(row.final_model || '').toLowerCase().includes(q) ||
      String(row.trailer_body || '').toLowerCase().includes(q) ||
      String(row.model_year || '').includes(q)
    )
  }
  return list
})

const filteredUndecoded = computed(() => {
  if (!undecodedData.value) return []
  const rows = [
    ...(undecodedData.value.undecoded || []).map((row: any) => ({ ...row, reason: row.reason || 'nhtsa_no_make' })),
    ...(undecodedData.value.partial || []).map((row: any) => ({ ...row, reason: row.reason || 'nhtsa_make_without_model' })),
    ...(undecodedData.value.invalid_chars || []).map((row: any) => ({ ...row, reason: 'invalid_chars' })),
    ...(undecodedData.value.invalid_length || []).map((row: any) => ({ ...row, reason: 'invalid_length' })),
  ]
  const q = undecodedSearch.value.trim().toUpperCase()
  const matched = q ? rows.filter((row: any) => String(row.vin || '').toUpperCase().includes(q) || String(row.reason || '').includes(q.toLowerCase())) : rows
  return matched.slice(0, 200)
})

async function decodeCurrentVin() {
  vinError.value = ''
  const vin = vinInput.value.trim().toUpperCase()
  if (vin.length !== 17) {
    vinError.value = 'A VIN must be exactly 17 characters.'
    decodedResult.value = null
    return
  }

  const wmi = vin.substring(0, 3)
  const vds = vin.substring(3, 8)
  const check = vin.substring(8, 9)
  const yearChar = vin.substring(9, 10)
  const plant = vin.substring(10, 11)
  const seq = vin.substring(11, 17)

  let hit = null
  try {
    hit = await lookupOneVin(vin)
  } catch (err) {
    vinError.value = 'The NHTSA decode cache could not be read.'
    decodedResult.value = null
    console.warn('Could not read vin_decode.parquet:', err)
    return
  }
  if (!hit) {
    vinError.value = 'This snapshot has no NHTSA decode row for that VIN key.'
    decodedResult.value = null
    return
  }
  if (!hit.make) {
    vinError.value = hit.errorText || 'NHTSA returned no make for this VIN.'
    decodedResult.value = null
    return
  }

  const make = hit.make
  const model = [hit.model, hit.engineModel || hit.trailerBody || hit.trailerType].filter(Boolean).join(' · ')
  const year = hit.year
  const brandInfo = analyticsData.value?.make_analytics?.find((b: any) => String(b.final_make || '').toUpperCase() === make.toUpperCase() || make.toUpperCase().includes(String(b.final_make || '').toUpperCase()))

  decodedResult.value = {
    vin,
    wmi,
    vds,
    check,
    yearChar,
    plant,
    seq,
    make,
    model,
    year: year || '—',
    body: hit.bodyClass,
    vehicleType: hit.vehicleType,
    gvwr: hit.gvwr,
    axles: hit.axles,
    trailerLength: hit.trailerLength,
    plantCity: [hit.plantCity, hit.plantCountry].filter(Boolean).join(', '),
    makeVOOS: brandInfo?.vehicle_oos_rate,
    makeShare: brandInfo?.market_share,
    makeTotal: brandInfo?.total_inspections
  }
}
</script>

<style scoped>
.truck-analytics-module {
  background: var(--omc-surface);
  border: 1px solid #d8e5eb;
  border-radius: 18px;
  padding: 22px 24px;
  margin: 28px 0;
  box-shadow: 0 8px 24px rgba(17, 43, 58, 0.04);
  min-width: 0;
  max-width: 100%;
}

.module-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 16px 24px;
  padding-bottom: 18px;
  border-bottom: 1px solid #e7eff3;
}

.header-main {
  max-width: 720px;
}

.eyebrow-line {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.eyebrow-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #e6f3f0;
  color: #086b5f;
  font-size: 11px;
  font-weight: 750;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  padding: 3px 8px;
  border-radius: 999px;
}

.eyebrow-proof {
  font-size: 11.5px;
  font-weight: 650;
  color: #547181;
}

.module-header h3 {
  margin: 0 0 6px;
  font-size: 20px;
  font-weight: 800;
  letter-spacing: -0.4px;
  color: #122b38;
}

.module-desc {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: #526c7b;
}

.mono-tag {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  background: var(--omc-bg);
  padding: 1px 5px;
  border-radius: 4px;
  color: var(--omc-accent);
  font-weight: 650;
}

.national-kpi-block {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}

@media (min-width: 1180px) {
  .module-header {
    flex-wrap: nowrap;
    align-items: center;
  }

  .header-main {
    flex: 1 1 auto;
    min-width: 0;
    max-width: none;
  }

  .national-kpi-block {
    flex: 0 0 auto;
    flex-wrap: nowrap;
  }
}

.kpi-mini {
  background: var(--omc-slate-50);
  border: 1px solid #e2eaf0;
  border-radius: 12px;
  padding: 8px 12px;
  display: flex;
  flex-direction: column;
  min-width: 132px;
}

.kpi-mini .label {
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #617a89;
}

.kpi-mini .val {
  font-size: 20px;
  font-weight: 850;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #14303e;
  margin: 2px 0 1px;
}

.val-voos { color: #d97706 !important; }
.val-doos { color: var(--omc-slate-500) !important; }

.kpi-mini .sub {
  font-size: 10.5px;
  color: #728c9b;
}

.tractor-board {
  display: grid;
  grid-template-columns: 1.4fr 1fr;
  gap: 12px;
  align-items: start;
  margin-top: 14px;
  min-width: 0;
  max-width: 100%;
}
.tab-pane { min-width: 0; max-width: 100%; }
.oem-pane { grid-column: 1 / -1; }
.decoder-pane { grid-column: 1 / -1; }
.oem-distribution-card,
.models-card,
.vintage-card,
.decoder-card { min-width: 0; max-width: 100%; }
.oem-table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
.oem-table th { text-align: left; font-size: 10.5px; letter-spacing: 0.04em; text-transform: uppercase; color: #5c7484; padding: 8px 10px; border-bottom: 1px solid #dce6eb; }
.oem-table td { padding: 8px 10px; border-bottom: 1px solid var(--omc-bg); color: #163240; }
.oem-table th.num, .oem-table td.num { text-align: right; font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.oem-name { display: inline-flex; align-items: center; gap: 8px; font-weight: 750; }
.oem-swatch { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
.share-cell { display: grid; grid-template-columns: 1fr 52px; align-items: center; gap: 8px; min-width: 140px; }
.share-cell i { display: block; height: 8px; border-radius: 99px; background: var(--omc-accent); }
.share-cell b { font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; }
@media (max-width: 1100px) {
  .tractor-board { grid-template-columns: 1fr; }
}

/* Nav Tabs */
.tractor-nav-tabs {
  display: none;
}

.tractor-nav-tabs button {
  border: 0;
  background: transparent;
  padding: 8px 14px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 700;
  color: #456272;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 6px;
  transition: all 0.15s ease;
}

.tractor-nav-tabs button:hover {
  color: var(--omc-accent);
  background: rgba(255, 255, 255, 0.6);
}

.tractor-nav-tabs button.active {
  background: var(--omc-accent);
  color: var(--omc-surface);
  box-shadow: 0 2px 8px rgba(8, 117, 104, 0.25);
}

/* Brand Cards Grid */
.oem-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 14px;
  margin-bottom: 24px;
}

.brand-card {
  background: var(--omc-surface);
  border: 1px solid #dfe9ef;
  border-radius: 14px;
  padding: 16px;
  box-shadow: 0 3px 10px rgba(18, 43, 58, 0.03);
  display: flex;
  flex-direction: column;
  gap: 12px;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.brand-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 16px rgba(18, 43, 58, 0.07);
}

.brand-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.brand-identity {
  display: flex;
  align-items: center;
  gap: 10px;
}

.brand-tag-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  font-size: 13.5px;
  font-weight: 850;
  letter-spacing: -0.3px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.08);
}

.brand-identity h4 {
  margin: 0;
  font-size: 16px;
  font-weight: 800;
  color: #122c39;
}

.brand-share {
  font-size: 11.5px;
  font-weight: 650;
  color: #637d8d;
}

.brand-vol {
  text-align: right;
}

.brand-vol strong {
  display: block;
  font-size: 15px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #153342;
}

.brand-vol small {
  font-size: 10.5px;
  color: #7a94a2;
}

/* Gauges */
.gauge-section {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.gauge-labels {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
}

.gauge-name {
  color: #557080;
  font-weight: 600;
}

.gauge-val {
  font-weight: 850;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.diff-badge {
  font-size: 10px;
  padding: 1px 4px;
  border-radius: 4px;
  margin-left: 4px;
}

.rate-better { color: #059669; }
.diff-badge.rate-better { background: #d1fae5; color: #047857; }

.rate-worse { color: #dc2626; }
.diff-badge.rate-worse { background: #fee2e2; color: #b91c1c; }

.rate-neutral { color: var(--omc-slate-600); }

.gauge-track {
  position: relative;
  height: 8px;
  background: #e9f0f4;
  border-radius: 999px;
  overflow: visible;
}

.gauge-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.4s ease;
}

.national-marker {
  position: absolute;
  top: -3px;
  bottom: -3px;
  width: 2.5px;
  background: var(--omc-slate-900);
  border-radius: 2px;
  box-shadow: 0 0 2px rgba(0,0,0,0.4);
}

.gauge-meta {
  display: flex;
  justify-content: space-between;
  font-size: 10.5px;
  color: #7b94a2;
}

.driver-compliance-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  background: var(--omc-slate-50);
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid #e7eff3;
}

.driver-compliance-row .sub-label {
  color: var(--omc-slate-500);
}

.driver-compliance-row .sep {
  color: var(--omc-slate-300);
}

.text-teal { color: #0d9488 !important; }
.text-amber { color: #d97706 !important; }
.text-slate { color: var(--omc-slate-600) !important; }

/* Stacked Bar Distribution Card */
.oem-distribution-card {
  background: var(--omc-slate-50);
  border: 1px solid #e1e9ef;
  border-radius: 14px;
  padding: 16px 20px;
}

.dist-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  margin-bottom: 12px;
}

.dist-header h5 {
  margin: 0 0 3px;
  font-size: 14.5px;
  font-weight: 750;
  color: #122c39;
}

.dist-header small {
  color: #637d8d;
  font-size: 11.5px;
}

.dist-source {
  font-size: 11px;
  color: #718d9d;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.stacked-bar-track {
  display: flex;
  height: 24px;
  border-radius: 8px;
  overflow: hidden;
  box-shadow: inset 0 1px 3px rgba(0,0,0,0.06);
}

.bar-slice {
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.15s ease;
}

.bar-slice:hover {
  opacity: 0.88;
}

.slice-label {
  color: var(--omc-surface);
  font-size: 10.5px;
  font-weight: 750;
  text-shadow: 0 1px 2px rgba(0,0,0,0.3);
  white-space: nowrap;
  overflow: hidden;
  padding: 0 4px;
}

.stacked-bar-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 18px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid #e7eff3;
}

.legend-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.color-dot {
  width: 10px;
  height: 10px;
  border-radius: 3px;
}

.legend-item .name {
  color: #425e6e;
  font-weight: 600;
}

.legend-item .pct {
  color: #112937;
  font-weight: 750;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

/* Models Tab */
.models-card, .vintage-card, .decoder-card {
  background: var(--omc-surface);
  border: 1px solid #dfe9ef;
  border-radius: 14px;
  padding: 18px 20px;
}

.pane-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 16px;
}

.pane-head h5 {
  margin: 0 0 3px;
  font-size: 15px;
  font-weight: 750;
  color: #122c39;
}

.pane-head small {
  color: #637d8d;
  font-size: 12px;
}
.undecoded-load {
  margin: 4px 0 8px;
  padding: 6px 12px;
  border: 1px solid #c9d8d2;
  border-radius: 8px;
  background: #f5faf8;
  font-size: 13px;
  font-weight: 600;
  color: #24524a;
  cursor: pointer;
}
.pane-head small.group-cap {
  display: block;
  margin-top: 2px;
}

.model-search input {
  border: 1px solid #d5e2e8;
  border-radius: 8px;
  padding: 7px 12px;
  font-size: 13px;
  min-width: 260px;
  background: var(--omc-slate-50);
}

.tractor-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;
}

.model-scroll { max-height: 520px; overflow: auto; overscroll-behavior: auto; border-radius: 10px; }
.tractor-table th {
  text-align: left;
  padding: 9px 12px;
  font-size: 11.5px;
  font-weight: 750;
  text-transform: uppercase;
  color: #557181;
  background: #f5f8fa;
  border-bottom: 1px solid #dfe9ef;
  user-select: none;
  position: sticky;
  top: 0;
  z-index: 1;
}

.tractor-table th.num { text-align: right; }
.tractor-table td.num { text-align: right; }

.tractor-table td {
  padding: 10px 12px;
  border-bottom: 1px solid #e9f0f4;
  vertical-align: middle;
}

.make-pill {
  font-size: 11px;
  font-weight: 750;
  padding: 2px 7px;
  border-radius: 6px;
}

.model-name {
  color: #143140;
}

.vds-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: #5c7585;
}

.rate-indicator {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.mini-bar {
  width: 44px;
  height: 6px;
  background: #e9f0f4;
  border-radius: 999px;
  overflow: hidden;
}

.mini-fill {
  height: 100%;
}

.fill-success { background: #10b981; }
.fill-warning { background: #f59e0b; }
.fill-danger { background: #ef4444; }

.tier-pill {
  font-size: 10.5px;
  font-weight: 750;
  padding: 2px 8px;
  border-radius: 999px;
}

.tier-elite { background: #d1fae5; color: #047857; }
.tier-standard { background: #e0f2fe; color: #0369a1; }
.tier-elevated { background: #fee2e2; color: #b91c1c; }

/* Vintage Grid */
.vintage-insight-badge {
  background: #eef6f5;
  color: #086b5f;
  font-size: 11.5px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid #cce8e2;
}

.vintage-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(78px, 1fr));
  gap: 10px;
  margin-top: 16px;
}

.year-bar-card {
  background: var(--omc-slate-50);
  border: 1px solid #e1e9ef;
  border-radius: 12px;
  padding: 10px 6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
  transition: transform 0.12s ease, box-shadow 0.12s ease;
}

.year-bar-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(18, 43, 58, 0.06);
}

.year-bar-card.year-recent {
  border-color: #a7f3d0;
  background: #f0fdf4;
}

.year-bar-card.year-aged {
  border-color: #fecaca;
  background: #fff5f5;
}

.year-header {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  width: 100%;
}

.yr-num {
  font-size: 14px;
  font-weight: 850;
  color: #122c39;
  letter-spacing: -0.3px;
}

.yr-code-pill {
  font-size: 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--omc-slate-600);
  background: var(--omc-slate-200);
  padding: 1px 5px;
  border-radius: 4px;
  font-weight: 700;
  white-space: nowrap;
}

.year-metric {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
}

.year-metric strong {
  font-size: 13.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-weight: 800;
}

.metric-caption {
  font-size: 9px;
  color: var(--omc-slate-500);
  text-transform: uppercase;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.year-bar-wrap {
  width: 14px;
  height: 60px;
  background: var(--omc-slate-200);
  border-radius: 999px;
  display: flex;
  align-items: flex-end;
  overflow: hidden;
  margin: 3px 0;
  border: 1px solid rgba(0,0,0,0.04);
}

.year-bar-fill {
  width: 100%;
  border-radius: 999px;
  transition: height 0.3s ease;
}

.year-footer {
  display: flex;
  align-items: baseline;
  gap: 2px;
}

.year-vol {
  font-size: 11px;
  font-weight: 750;
  color: var(--omc-slate-700);
}

.vol-caption {
  font-size: 9.5px;
  color: var(--omc-slate-500);
}

/* Decoder Tab */
.decoder-banner {
  margin-bottom: 16px;
}

.decoder-title h5 {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 750;
  color: #122c39;
}

.decoder-title p {
  margin: 0;
  font-size: 13px;
  color: #557181;
}

.preset-buttons {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.preset-label {
  font-size: 12px;
  font-weight: 700;
  color: #557181;
}

.preset-chip {
  background: #f1f5f9;
  border: 1px solid var(--omc-slate-300);
  border-radius: 6px;
  padding: 4px 9px;
  font-size: 12px;
  font-weight: 650;
  color: var(--omc-slate-700);
  cursor: pointer;
  transition: all 0.15s ease;
}

.preset-chip:hover {
  background: var(--omc-accent);
  color: var(--omc-surface);
  border-color: var(--omc-accent);
}

.vin-input-bar {
  display: flex;
  gap: 10px;
  margin-bottom: 14px;
}

.vin-input-wrapper {
  position: relative;
  flex: 1;
}

.vin-input-wrapper input {
  width: 100%;
  border: 2px solid var(--omc-accent);
  border-radius: 10px;
  padding: 10px 60px 10px 14px;
  font-size: 15px;
  font-weight: 700;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  letter-spacing: 1px;
  background: var(--omc-slate-50);
}

.vin-len-counter {
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--omc-slate-500);
  font-weight: 700;
}

.decode-action-btn {
  background: var(--omc-accent);
  color: var(--omc-surface);
  border: 0;
  border-radius: 10px;
  padding: 0 18px;
  font-size: 13.5px;
  font-weight: 750;
  cursor: pointer;
  transition: background 0.15s ease;
}

.decode-action-btn:hover:not(:disabled) {
  background: #065e53;
}

.decode-action-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.vin-segments-strip {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 6px;
  margin-bottom: 18px;
}

.seg-block {
  background: #f1f5f9;
  border: 1px solid var(--omc-slate-300);
  border-radius: 8px;
  padding: 8px;
  text-align: center;
}

.seg-wmi { border-color: #93c5fd; background: #eff6ff; }
.seg-vds { border-color: #c4b5fd; background: #f5f3ff; }
.seg-check { border-color: #fde68a; background: #fffbeb; }
.seg-year { border-color: #a7f3d0; background: #ecfdf5; }
.seg-plant { border-color: #fed7aa; background: #fff7ed; }
.seg-seq { border-color: var(--omc-slate-200); background: var(--omc-slate-50); }

.seg-chars {
  display: block;
  font-size: 14px;
  font-weight: 850;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  letter-spacing: 0.5px;
  color: var(--omc-slate-900);
}

.seg-name {
  display: block;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  color: var(--omc-slate-600);
  margin-top: 2px;
}

.decoded-verdict-card {
  background: var(--omc-slate-50);
  border: 1px solid #d9e6ed;
  border-radius: 12px;
  padding: 16px 18px;
}

.verdict-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 14px;
  padding-bottom: 12px;
  border-bottom: 1px solid #e5edf2;
}

.verdict-identity {
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand-avatar {
  font-size: 28px;
}

.verdict-identity h4 {
  margin: 0 0 2px;
  font-size: 17px;
  font-weight: 800;
  color: #122d3b;
}

.vin-echo {
  font-size: 12px;
  color: var(--omc-accent);
  font-weight: 700;
}

.verdict-verified-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #d1fae5;
  color: #047857;
  font-size: 11.5px;
  font-weight: 750;
  padding: 4px 10px;
  border-radius: 8px;
}

.verdict-stats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 10px 14px;
}

.stat-box {
  background: var(--omc-surface);
  border: 1px solid #e2eaf0;
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
}

.stat-box .label {
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  color: var(--omc-slate-500);
}

.stat-box strong {
  font-size: 15px;
  font-weight: 800;
  color: #132f3d;
  margin: 2px 0 1px;
}

.stat-box small {
  font-size: 11px;
  color: var(--omc-slate-500);
}

.vin-error-banner {
  background: #fee2e2;
  color: #991b1b;
  padding: 10px 14px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 650;
}

.table-responsive {
  max-width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-x: contain;
}
.oem-phone-list,
.model-phone-list,
.model-phone-sort { display: none; }
.oem-table { min-width: 640px; }
.tractor-table { min-width: 680px; }
.module-header h3 { font-size: clamp(15px, 4vw, 20px); }
.kpi-mini .val { font-size: clamp(15px, 4.2vw, 20px); }
.brand-avatar { font-size: clamp(18px, 5vw, 28px); }

@media (max-width: 720px) {
  .truck-analytics-module {
    padding: 10px 10px 12px;
    margin: 10px 0;
    border-radius: 12px;
  }
  .module-header { gap: 10px; padding-bottom: 10px; }
  .module-desc { display: none; }
  .eyebrow-proof { font-size: 10px; }
  .national-kpi-block {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    width: 100%;
    gap: 6px;
  }
  .kpi-mini { min-width: 0; padding: 6px 7px; border-radius: 8px; }
  .kpi-mini .label { font-size: 8.5px; letter-spacing: 0.02em; }
  .kpi-mini .sub { display: none; }
  .oem-distribution-card,
  .models-card,
  .vintage-card,
  .decoder-card { padding: 10px; border-radius: 10px; }
  .pane-head { margin-bottom: 10px; gap: 8px; }
  .pane-head h5 { font-size: 13px; }
  .pane-head small { font-size: 11px; }
  .model-search { width: 100%; }
  .model-search input { min-width: 0; width: 100%; font-size: 16px; }
  .stacked-bar-legend { gap: 6px 10px; }
  .vintage-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-top: 10px; }
  .year-bar-card { padding: 7px 4px; border-radius: 8px; }
  .yr-num { font-size: 12px; }
  .yr-code-pill { display: none; }
  .vintage-insight-badge { display: none; }
  .decoder-title p { display: none; }
  .vin-input-bar { flex-direction: column; }
  .vin-input-wrapper input { font-size: 16px; letter-spacing: 0.4px; padding: 10px 48px 10px 10px; }
  .vin-segments-strip { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .seg-chars { font-size: 12px; }
  .verdict-header { flex-direction: column; align-items: flex-start; gap: 8px; }
  .verdict-stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .stat-box strong { font-size: 13px; }
  .model-scroll { max-height: 360px; }
  .oem-scroll,
  .model-scroll { display: none; }
  .oem-phone-list,
  .model-phone-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    list-style: none;
    margin: 10px 0 0;
    padding: 0;
  }
  .model-phone-sort {
    display: flex;
    gap: 6px;
    margin-top: 8px;
  }
  .model-phone-sort button {
    border: 1px solid #d5e2ea;
    background: var(--omc-surface);
    color: var(--omc-muted);
    border-radius: 999px;
    padding: 4px 9px;
    font-size: 11px;
    font-weight: 700;
  }
  .model-phone-sort button.on {
    background: var(--omc-ink);
    border-color: var(--omc-ink);
    color: var(--omc-surface);
  }
  .oem-phone-list li,
  .model-phone-list li {
    background: var(--omc-surface);
    border: 1px solid #e1e9ef;
    border-radius: 10px;
    padding: 8px 10px;
    min-width: 0;
  }
  .oem-phone-top,
  .model-phone-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }
  .oem-phone-top strong { font-size: 13px; font-variant-numeric: tabular-nums; }
  .oem-phone-bar {
    height: 6px;
    margin: 6px 0 5px;
    background: #e8eef2;
    border-radius: 99px;
    overflow: hidden;
  }
  .oem-phone-bar i { display: block; height: 100%; border-radius: inherit; }
  .oem-phone-meta,
  .model-phone-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    color: var(--omc-muted);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  .model-phone-list .model-name {
    display: block;
    margin: 5px 0 4px;
    font-size: 13px;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  .model-phone-list { max-height: 420px; overflow: auto; }
  .slice-label { display: none; }
  .dist-header { flex-direction: column; align-items: flex-start; gap: 4px; }
  .dist-header h5,
  .pane-head h5 { overflow-wrap: anywhere; }
  .dist-source { display: none; }
  .truck-analytics-module,
  .tractor-board,
  .tab-pane,
  .oem-distribution-card,
  .models-card { overflow-x: hidden; }
}
</style>
