<script setup lang="ts">
const maskId = `unsafe-speed-${useId().replace(/\W/g, '')}`
</script>

<template>
  <!-- Speed gauge from Material Line Icons — https://github.com/cyberalien/line-md/blob/main/license.txt -->
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
    <defs>
      <mask :id="maskId">
        <path fill="none" stroke="#fff" stroke-dasharray="56" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 19v0c-.3 0-.59-.15-.74-.41c-.8-1.34-1.26-2.91-1.26-4.59c0-4.97 4.03-9 9-9c4.97 0 9 4.03 9 9c0 1.68-.46 3.25-1.26 4.59c-.15.26-.44.41-.74.41Z">
          <animate fill="freeze" attributeName="stroke-dashoffset" dur="0.6s" values="56;0" />
        </path>
        <path d="M12 14c0 0 0 0 0 0c0 0 0 0 0 0c0 0 0 0 0 0c0 0 0 0 0 0Z" transform="rotate(-100 12 14)">
          <animate fill="freeze" attributeName="d" begin="0.6s" dur="0.2s" to="M16 14c0 2.21-1.79 4-4 4c-2.21 0-4-1.79-4-4c0-2.21 4-14 4-14c0 0 4 11.79 4 14Z" />
          <animateTransform fill="freeze" attributeName="transform" begin="0.8s" dur="0.3s" type="rotate" values="-100 12 14;45 12 14" />
        </path>
      </mask>
    </defs>
    <g fill="currentColor">
      <path d="M0 0h24v24H0z" :mask="`url(#${maskId})`" />
      <path d="M14 14c0 1.1-.9 2-2 2c-1.1 0-2-.9-2-2c0-1.1 2-10 2-10c0 0 2 8.9 2 10Z" opacity="0" transform="rotate(-100 12 14)">
        <set fill="freeze" attributeName="opacity" begin="0.6s" to="1" />
        <animate fill="freeze" attributeName="d" begin="0.6s" dur="0.2s" values="M12 14c0 0 0 0 0 0c0 0 0 0 0 0c0 0 0 0 0 0c0 0 0 0 0 0Z;M14 14c0 1.1-.9 2-2 2c-1.1 0-2-.9-2-2c0-1.1 2-10 2-10c0 0 2 8.9 2 10Z" />
        <animateTransform fill="freeze" attributeName="transform" begin="0.8s" dur="0.3s" type="rotate" values="-100 12 14;45 12 14" />
      </path>
    </g>
  </svg>
</template>
