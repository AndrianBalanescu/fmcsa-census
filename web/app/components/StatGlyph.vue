<script setup lang="ts">
defineProps<{
  kind: 'truck' | 'trailer' | 'driver' | 'cdl' | 'insp' | 'crash' | 'mkt' | 'viol'
}>()
</script>

<template>
  <!-- Truck: Bootstrap Icons truck-front (MIT). Trailer: Vadivam trailer (Praveen Juge). Driver: Health Icons truck-driver. CDL: Hugeicons semi-truck.
       Inspections: Carbon inspection. Crash: UIX car-crash. Market: UIX sharp bull.
       Violations: Carbon warning, the column that arrived without a pasted mark. -->
  <svg v-if="kind === 'truck'" class="stat-glyph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" aria-hidden="true">
    <g fill="currentColor">
      <path d="M5 11a1 1 0 1 1-2 0a1 1 0 0 1 2 0m8 0a1 1 0 1 1-2 0a1 1 0 0 1 2 0m-6-1a1 1 0 1 0 0 2h2a1 1 0 1 0 0-2zM4 2a1 1 0 0 0-1 1v3.9c0 .625.562 1.092 1.17.994C5.075 7.747 6.792 7.5 8 7.5s2.925.247 3.83.394A1.008 1.008 0 0 0 13 6.9V3a1 1 0 0 0-1-1zm0 1h8v3.9q0 .002 0 0l-.002.004l-.005.002h-.004C11.088 6.761 9.299 6.5 8 6.5s-3.088.26-3.99.406h-.003l-.005-.002L4 6.9q0 .002 0 0z" />
      <path d="M1 2.5A2.5 2.5 0 0 1 3.5 0h9A2.5 2.5 0 0 1 15 2.5v9c0 .818-.393 1.544-1 2v2a.5.5 0 0 1-.5.5h-2a.5.5 0 0 1-.5-.5V14H5v1.5a.5.5 0 0 1-.5.5h-2a.5.5 0 0 1-.5-.5v-2a2.5 2.5 0 0 1-1-2zM3.5 1A1.5 1.5 0 0 0 2 2.5v9A1.5 1.5 0 0 0 3.5 13h9a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 12.5 1z" />
    </g>
  </svg>
  <svg v-else-if="kind === 'trailer'" class="stat-glyph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
      <path d="M6 17c-.93 0-1.395 0-1.777-.102a3 3 0 0 1-2.12-2.121C2 14.395 2 13.93 2 13V8.8c0-1.68 0-2.52.327-3.162a3 3 0 0 1 1.311-1.311C4.28 4 5.12 4 6.8 4h4.4c1.68 0 2.52 0 3.162.327a3 3 0 0 1 1.311 1.311C16 6.28 16 7.12 16 8.8V13c0 .93 0 1.395-.102 1.777a3 3 0 0 1-2.121 2.12C13.395 17 12.93 17 12 17m4-2h6" />
      <path d="M6 17a3 3 0 1 0 6 0a3 3 0 0 0-6 0" />
    </g>
  </svg>
  <svg v-else-if="kind === 'driver'" class="stat-glyph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="currentColor" fill-rule="evenodd" d="M15 9.5c0-.437 4.516-3.5 9-3.5s9 3.063 9 3.5c0 1.56-.166 2.484-.306 2.987c-.093.33-.402.513-.745.513H16.051c-.343 0-.652-.183-.745-.513C15.166 11.984 15 11.06 15 9.5m7.5-.5a1 1 0 1 0 0 2h3a1 1 0 0 0 0-2zm-6.462 10.218c-3.33-1.03-2.49-2.87-1.22-4.218H33.46c1.016 1.298 1.561 3.049-1.51 4.097q.05.445.05.903a8 8 0 1 1-15.962-.782m7.69.782c2.642 0 4.69-.14 6.26-.384q.012.19.012.384a6 6 0 1 1-11.992-.315c1.463.202 3.338.315 5.72.315m8.689 14.6A9.99 9.99 0 0 0 24 30a9.99 9.99 0 0 0-8.42 4.602a2.5 2.5 0 0 0-1.447-1.05l-1.932-.517a2.5 2.5 0 0 0-3.062 1.767L8.363 37.7a2.5 2.5 0 0 0 1.768 3.062l1.931.518A2.5 2.5 0 0 0 14 41.006A1 1 0 0 0 16 41v-1q0-.572.078-1.123l5.204 1.395a3 3 0 0 0 5.436 0l5.204-1.395q.077.551.078 1.123v1a1 1 0 0 0 2 .01c.56.336 1.252.453 1.933.27l1.932-.517a2.5 2.5 0 0 0 1.768-3.062l-.777-2.898a2.5 2.5 0 0 0-3.062-1.767l-1.932.517a2.5 2.5 0 0 0-1.445 1.046m-15.814 2.347A8.01 8.01 0 0 1 23 32.062v4.109a3 3 0 0 0-1.88 1.987zm14.794 0A8.01 8.01 0 0 0 25 32.062v4.109c.904.32 1.61 1.06 1.88 1.987zM24 40a1 1 0 1 0 0-2a1 1 0 0 0 0 2" clip-rule="evenodd" />
  </svg>
  <svg v-else-if="kind === 'cdl'" class="stat-glyph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5">
      <path d="M19 13.5h-1c-.943 0-1.414 0-1.707-.293S16 12.443 16 11.5v-3m3 5v-5m0 5c.932 0 1.398 0 1.765.152a2 2 0 0 1 1.083 1.083c.152.367.152.833.152 1.765c0 .943 0 1.414-.293 1.707s-.764.293-1.707.293h-.5M16 8.5h-3m3 0h3m-6 0v10h2.5M13 8.5v-3h3c.932 0 1.398 0 1.765.152a2 2 0 0 1 1.083 1.083C19 7.102 19 7.568 19 8.5m-6-3c0-.943 0-1.414-.293-1.707S11.943 3.5 11 3.5m-3 15h5v-5H4c-.943 0-1.414 0-1.707.293S2 14.557 2 15.5v1c0 .943 0 1.414.293 1.707S3.057 18.5 4 18.5" />
      <path d="M19.5 18.5a2 2 0 1 1-4 0a2 2 0 0 1 4 0M8 18.5a2 2 0 1 1-4 0a2 2 0 0 1 4 0" />
    </g>
  </svg>
  <svg v-else-if="kind === 'insp'" class="stat-glyph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="currentColor" d="m15 17.18l-2.59-2.59L11 16l4 4l7-7l-1.41-1.41z" />
    <path fill="currentColor" d="M30 15h-2.05A12.01 12.01 0 0 0 17 4.05V2h-2v2.05A12.01 12.01 0 0 0 4.05 15H2v2h2.05A12.01 12.01 0 0 0 15 27.95V30h2v-2.05A12.01 12.01 0 0 0 27.95 17H30ZM17 25.95V23h-2v2.95A10.02 10.02 0 0 1 6.05 17H9v-2H6.05A10.02 10.02 0 0 1 15 6.05V9h2V6.05A10.02 10.02 0 0 1 25.95 15H23v2h2.949A10.02 10.02 0 0 1 17 25.95" />
  </svg>
  <svg v-else-if="kind === 'crash'" class="stat-glyph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="3.5" stroke-width="1.5" d="M2.5 17.5V14l2-3.5H8l2 3h1a1 1 0 0 1 1 1v3h-1a1.75 1.75 0 0 1-3.5 0h-1a1.75 1.75 0 0 1-3.5 0zm19 0V14l-2-3.5H16l-2 3h-1a1 1 0 0 0-1 1v3h1a1.75 1.75 0 0 0 3.5 0h1a1.75 1.75 0 0 0 3.5 0zM12 3v5M7.5 4.75l1.75 3m7.25-3l-1.75 3" />
  </svg>
  <svg v-else-if="kind === 'mkt'" class="stat-glyph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="none" stroke="currentColor" stroke-linecap="square" stroke-miterlimit="3.5" stroke-width="1.5" d="M8.5 14.5L7 7h10l-1.5 7.5M7 7C4.5 7 2.5 5.5 2.5 3M17 7c2.5 0 4.5-1.5 4.5-4m-14 11.5h9a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-4.5a1 1 0 0 1 1-1Zm2.5 3.25h.01m3.99 0h.01" />
  </svg>
  <svg v-else class="stat-glyph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true">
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
