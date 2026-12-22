<script setup lang="ts">
defineProps<{
  kind: 'truck' | 'trailer' | 'driver' | 'cdl' | 'insp' | 'crash' | 'viol' | 'vin'
}>()
</script>

<template>
  <!-- Truck: Bootstrap Icons truck-front (MIT). Trailer: side-view box trailer, body centered on the row. Driver: Health Icons truck-driver. CDL: license card.
       Inspections: Carbon inspection. Crash: UIX car-crash.
       Violations: Carbon warning, the column that arrived without a pasted mark.
       VIN: a plate stamped VIN, distinct from the inspection mark. -->
  <svg v-if="kind === 'truck'" class="stat-glyph stat-glyph-truck" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" aria-hidden="true">
    <g fill="currentColor">
      <path d="M5 11a1 1 0 1 1-2 0a1 1 0 0 1 2 0m8 0a1 1 0 1 1-2 0a1 1 0 0 1 2 0m-6-1a1 1 0 1 0 0 2h2a1 1 0 1 0 0-2zM4 2a1 1 0 0 0-1 1v3.9c0 .625.562 1.092 1.17.994C5.075 7.747 6.792 7.5 8 7.5s2.925.247 3.83.394A1.008 1.008 0 0 0 13 6.9V3a1 1 0 0 0-1-1zm0 1h8v3.9q0 .002 0 0l-.002.004l-.005.002h-.004C11.088 6.761 9.299 6.5 8 6.5s-3.088.26-3.99.406h-.003l-.005-.002L4 6.9q0 .002 0 0z" />
      <path d="M1 2.5A2.5 2.5 0 0 1 3.5 0h9A2.5 2.5 0 0 1 15 2.5v9c0 .818-.393 1.544-1 2v2a.5.5 0 0 1-.5.5h-2a.5.5 0 0 1-.5-.5V14H5v1.5a.5.5 0 0 1-.5.5h-2a.5.5 0 0 1-.5-.5v-2a2.5 2.5 0 0 1-1-2zM3.5 1A1.5 1.5 0 0 0 2 2.5v9A1.5 1.5 0 0 0 3.5 13h9a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 12.5 1z" />
    </g>
  </svg>
  <svg v-else-if="kind === 'trailer'" class="stat-glyph stat-glyph-trailer" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" aria-hidden="true">
    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.35">
      <path d="M1.55 5.15h9.05c.72 0 1.22.5 1.22 1.22v4.55H1.55V5.15Z" />
      <path d="M11.82 8.05h2.45" />
      <circle cx="5.25" cy="12.05" r="1.32" />
    </g>
  </svg>
  <svg v-else-if="kind === 'driver'" class="stat-glyph stat-glyph-driver" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="currentColor" fill-rule="evenodd" d="M15 9.5c0-.437 4.516-3.5 9-3.5s9 3.063 9 3.5c0 1.56-.166 2.484-.306 2.987c-.093.33-.402.513-.745.513H16.051c-.343 0-.652-.183-.745-.513C15.166 11.984 15 11.06 15 9.5m7.5-.5a1 1 0 1 0 0 2h3a1 1 0 0 0 0-2zm-6.462 10.218c-3.33-1.03-2.49-2.87-1.22-4.218H33.46c1.016 1.298 1.561 3.049-1.51 4.097q.05.445.05.903a8 8 0 1 1-15.962-.782m7.69.782c2.642 0 4.69-.14 6.26-.384q.012.19.012.384a6 6 0 1 1-11.992-.315c1.463.202 3.338.315 5.72.315m8.689 14.6A9.99 9.99 0 0 0 24 30a9.99 9.99 0 0 0-8.42 4.602a2.5 2.5 0 0 0-1.447-1.05l-1.932-.517a2.5 2.5 0 0 0-3.062 1.767L8.363 37.7a2.5 2.5 0 0 0 1.768 3.062l1.931.518A2.5 2.5 0 0 0 14 41.006A1 1 0 0 0 16 41v-1q0-.572.078-1.123l5.204 1.395a3 3 0 0 0 5.436 0l5.204-1.395q.077.551.078 1.123v1a1 1 0 0 0 2 .01c.56.336 1.252.453 1.933.27l1.932-.517a2.5 2.5 0 0 0 1.768-3.062l-.777-2.898a2.5 2.5 0 0 0-3.062-1.767l-1.932.517a2.5 2.5 0 0 0-1.445 1.046m-15.814 2.347A8.01 8.01 0 0 1 23 32.062v4.109a3 3 0 0 0-1.88 1.987zm14.794 0A8.01 8.01 0 0 0 25 32.062v4.109c.904.32 1.61 1.06 1.88 1.987zM24 40a1 1 0 1 0 0-2a1 1 0 0 0 0 2" clip-rule="evenodd" />
  </svg>
  <svg v-else-if="kind === 'cdl'" class="stat-glyph stat-glyph-cdl" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" aria-hidden="true">
    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.35">
      <rect x="1.4" y="3.1" width="13.2" height="9.8" rx="1.4" />
      <rect x="2.7" y="4.6" width="3.5" height="4.2" rx="0.5" />
      <path d="M7.5 5.3h5.2M7.5 7.4h5.2M7.5 9.5h3.4" />
    </g>
  </svg>
  <svg v-else-if="kind === 'insp'" class="stat-glyph stat-glyph-insp" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="currentColor" d="m15 17.18l-2.59-2.59L11 16l4 4l7-7l-1.41-1.41z" />
    <path fill="currentColor" d="M30 15h-2.05A12.01 12.01 0 0 0 17 4.05V2h-2v2.05A12.01 12.01 0 0 0 4.05 15H2v2h2.05A12.01 12.01 0 0 0 15 27.95V30h2v-2.05A12.01 12.01 0 0 0 27.95 17H30ZM17 25.95V23h-2v2.95A10.02 10.02 0 0 1 6.05 17H9v-2H6.05A10.02 10.02 0 0 1 15 6.05V9h2V6.05A10.02 10.02 0 0 1 25.95 15H23v2h2.949A10.02 10.02 0 0 1 17 25.95" />
  </svg>
  <svg v-else-if="kind === 'crash'" class="stat-glyph stat-glyph-crash" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="3.5" stroke-width="1.5" d="M2.5 17.5V14l2-3.5H8l2 3h1a1 1 0 0 1 1 1v3h-1a1.75 1.75 0 0 1-3.5 0h-1a1.75 1.75 0 0 1-3.5 0zm19 0V14l-2-3.5H16l-2 3h-1a1 1 0 0 0-1 1v3h1a1.75 1.75 0 0 0 3.5 0h1a1.75 1.75 0 0 0 3.5 0zM12 3v5M7.5 4.75l1.75 3m7.25-3l-1.75 3" />
  </svg>
  <svg v-else-if="kind === 'vin'" class="stat-glyph stat-glyph-vin" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 14" aria-hidden="true">
    <rect x="0.7" y="1.1" width="20.6" height="11.8" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.25" />
    <text x="11" y="9.55" text-anchor="middle" fill="currentColor" font-size="7.1" font-weight="800" font-family="ui-sans-serif, system-ui, sans-serif" letter-spacing="0.04em">VIN</text>
  </svg>
  <svg v-else class="stat-glyph stat-glyph-viol" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="currentColor" d="M16 2 1.5 28h29Zm1.5 22.5h-3v-3h3Zm0-5h-3v-9h3Z" />
  </svg>
</template>

<style scoped>
.stat-glyph {
  display: block;
  width: 1em;
  height: 1em;
  flex: none;
}
</style>
