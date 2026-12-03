<template>
  <svg class="fish-gate" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 64" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <!-- inspect the hook before taking the bait -->
    <circle cx="88" cy="30" r="3.5"/>
    <circle cx="88" cy="30" r="8" opacity=".45"/>
    <circle cx="88" cy="30" r="13" opacity=".2"/>
    <!-- the hook (J) -->
    <path d="M88 6 v18 a5.5 5.5 0 0 1 -11 0 v-3"/>
    <!-- bait -->
    <circle cx="77" cy="27" r="2" fill="currentColor" stroke="none"/>
    <!-- fish swimming left, away -->
    <path d="M8 44 C15 34, 33 33, 42 42 C34 51, 15 52, 8 44 Z"/>
    <path d="M42 42 L52 35 L50 49 Z"/>
    <circle cx="14.5" cy="42" r="1.4" fill="currentColor" stroke="none"/>
  </svg>
</template>

<style scoped>
.fish-gate { color: var(--accent, #0f766e); }
</style>