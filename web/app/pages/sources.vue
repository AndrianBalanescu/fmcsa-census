<script setup lang="ts">
import { navigateTo } from '#imports'

await navigateTo('/status', { replace: true })
</script>

<template>
  <p class="p-6 text-sm text-slate-600">
    <NuxtLink to="/status" class="text-emerald-700 font-semibold hover:underline">Status &amp; Sources</NuxtLink>
  </p>
</template>
