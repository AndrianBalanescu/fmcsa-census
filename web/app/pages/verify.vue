<script setup lang="ts">
import { navigateTo } from '#imports'

await navigateTo('/settings', { replace: true })
</script>

<template>
  <p class="p-6 text-sm text-slate-600">
    <NuxtLink to="/settings" class="text-emerald-700 font-semibold hover:underline">Settings</NuxtLink>
  </p>
</template>
