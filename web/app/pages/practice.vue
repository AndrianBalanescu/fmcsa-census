<script setup lang="ts">
import { navigateTo } from '#imports'

await navigateTo('/faq', { replace: true })
</script>

<template>
  <p class="p-6 text-sm text-slate-600">
    <NuxtLink to="/faq" class="text-emerald-700 font-semibold hover:underline">Common questions</NuxtLink>
  </p>
</template>
