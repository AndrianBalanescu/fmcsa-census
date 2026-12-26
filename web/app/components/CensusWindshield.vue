<script setup lang="ts">
defineProps<{
  label: string
  censusRows?: number | null
  inspectionRows?: number | null
}>()
</script>

<template>
  <div class="census-load" role="status">
    <div class="cluster" aria-hidden="true">
        <svg viewBox="0 0 120 72">
          <path d="M14 64 A 46 46 0 0 1 106 64" class="track" />
          <path d="M14 64 A 46 46 0 0 1 106 64" class="sweep" />
        </svg>
        <span class="needle" />
      </div>
    <p>{{ label }}</p>
    <p v-if="censusRows || inspectionRows" class="facts">
      <span v-if="censusRows">{{ censusRows.toLocaleString() }} census rows</span>
      <span v-if="inspectionRows">{{ inspectionRows.toLocaleString() }} inspection rows</span>
    </p>
    <SearchMeters />
  </div>
</template>

<style scoped>
.census-load { display: grid; justify-items: center; gap: 10px; padding: 48px 16px 40px; }
.cluster { position: relative; width: 120px; height: 72px; }
.cluster svg { width: 100%; height: 100%; }
.track { fill: none; stroke: #e2ebed; stroke-width: 8; stroke-linecap: round; }
.sweep { fill: none; stroke: #087365; stroke-width: 8; stroke-linecap: round; stroke-dasharray: 145; stroke-dashoffset: 145; animation: rise 8s linear forwards; }
.needle { position: absolute; left: 50%; bottom: 8px; width: 2px; height: 40px; margin-left: -1px; border-radius: 1px; background: #1c333c; transform-origin: 50% 100%; animation: needle 8s linear forwards; }
.census-load p { margin: 0; text-align: center; font-size: 13px; font-weight: 600; color: #34515c; }
.facts { display: flex; justify-content: center; gap: 18px; font-size: 12px; font-weight: 550; color: #5d7682; font-variant-numeric: tabular-nums; }
@keyframes rise {
  0% { stroke-dashoffset: 145; animation-timing-function: cubic-bezier(.25,.7,.35,1); }
  45% { stroke-dashoffset: 44; animation-timing-function: cubic-bezier(.33,.05,.4,1); }
  100% { stroke-dashoffset: 0; }
}
@keyframes needle {
  0% { transform: rotate(-90deg); animation-timing-function: cubic-bezier(.25,.7,.35,1); }
  45% { transform: rotate(33deg); animation-timing-function: cubic-bezier(.33,.05,.4,1); }
  100% { transform: rotate(86deg); }
}
</style>
