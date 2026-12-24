<script setup lang="ts">
import '~/assets/css/shell.css'
import { useDeskSettings } from '~/composables/useDeskSettings'
// /embed/* renders bare (for third-party iframes) — no shell chrome.
const route = useRoute()
const isEmbed = computed(() => route.path.startsWith('/embed'))
useDeskSettings()
</script>

<template>
  <AppShell v-if="!isEmbed">
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </AppShell>
  <NuxtPage v-else />
</template>
