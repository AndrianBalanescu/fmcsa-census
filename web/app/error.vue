<script setup lang="ts">
import type { NuxtError } from '#app'
import { useRuntimeConfig } from '#imports'
import { siteUrl } from '~/composables/useSiteUrl'

const props = defineProps<{
  error: NuxtError
}>()

const isNotFound = computed(() => Number(props.error?.statusCode) === 404)
const heading = computed(() => (isNotFound.value ? 'Page not found' : 'Something went wrong'))
const detail = computed(() => {
  if (isNotFound.value) return 'The requested address does not exist on this site.'
  const msg = String(props.error?.statusMessage || props.error?.message || '').trim()
  return msg || 'The page failed to load. Published carrier data is still available from the home page.'
})

const basePath = computed(() => useRuntimeConfig().app.baseURL || '/')
const homeHref = computed(() => siteUrl(''))
const statusHref = computed(() => siteUrl('status'))

useHead(() => ({
  title: `${heading.value} — OhMyCarrier`,
  meta: [
    { name: 'robots', content: 'noindex' }
  ]
}))

function goHome() {
  clearError({ redirect: basePath.value })
}
</script>

<template>
  <main class="omc-error-page" role="alert">
    <section class="omc-error-card">
      <p class="omc-error-code">{{ error?.statusCode || 'Error' }}</p>
      <h1>{{ heading }}</h1>
      <p class="omc-error-detail">{{ detail }}</p>
      <div class="omc-error-actions">
        <a :href="homeHref" class="omc-error-btn omc-error-btn--primary" @click.prevent="goHome">
          Back to carrier search
        </a>
        <a :href="statusHref" class="omc-error-btn omc-error-btn--secondary">
          Dataset status
        </a>
      </div>
    </section>
  </main>
</template>

<style scoped>
.omc-error-page {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  overflow-x: clip;
  min-height: 70vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--omc-bg, #f6f8f9);
  color: var(--omc-slate-900, #102c36);
}
.omc-error-card {
  box-sizing: border-box;
  max-width: 480px;
  width: 100%;
  padding: 28px 24px;
  border: 1px solid var(--omc-line, #d7e0e4);
  border-radius: 12px;
  background: var(--omc-surface, #ffffff);
  overflow-wrap: anywhere;
}
.omc-error-code {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--omc-slate-600, #475569);
}
.omc-error-card h1 {
  margin: 0 0 10px;
  font-size: 22px;
  line-height: 1.25;
}
.omc-error-detail {
  margin: 0 0 20px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--omc-slate-600, #475569);
}
.omc-error-actions {
  display: flex;
  flex-wrap: wrap;
  min-width: 0;
  gap: 10px;
}
.omc-error-btn {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  min-height: 40px;
  padding: 0 16px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}
.omc-error-btn--primary {
  border: 1px solid var(--omc-accent, #008938);
  background: var(--omc-accent, #008938);
  color: #ffffff;
}
.omc-error-btn--secondary {
  border: 1px solid var(--omc-line, #cbd5e1);
  background: #ffffff;
  color: var(--omc-slate-900, #102c36);
}
</style>
