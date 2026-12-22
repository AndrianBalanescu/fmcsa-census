<script setup lang="ts">
withDefaults(defineProps<{
  label?: string
  showNav?: boolean
  made?: boolean
  /** Top bar. Census counts stack, and the license sits at the right edge. */
  stackCensus?: boolean
}>(), {
  label: 'Footer',
  showNav: true,
  made: false,
  stackCensus: false
})
</script>

<template>
  <div class="tdot-road">
    <div class="tdot-road-lanes" aria-hidden="true">
      <span class="tdot-road-edge" />
      <span class="tdot-road-dash" />
      <span class="tdot-road-edge" />
    </div>
    <div class="tdot-road-bar">
      <slot name="lead" />
      <NuxtLink to="/" class="tdot-road-brand" aria-label="Oh! MyCarrier home">
        <BrandLockup mark="sign" tagline="Official files checked every 5 min" :made="made" />
      </NuxtLink>

      <nav v-if="showNav" class="tdot-road-nav" :aria-label="label">
        <NuxtLink to="/">Search</NuxtLink>
        <NuxtLink to="/violations">Violations</NuxtLink>
        <NuxtLink to="/stats">Stats</NuxtLink>
        <NuxtLink to="/status">Status</NuxtLink>
        <NuxtLink to="/settings">Settings</NuxtLink>
        <span class="tdot-road-gap" aria-hidden="true" />
        <NuxtLink to="/about">About</NuxtLink>
        <NuxtLink to="/practice">Practice</NuxtLink>
        <NuxtLink to="/faq">FAQ</NuxtLink>
        <NuxtLink to="/license">License</NuxtLink>
        <a
          href="https://github.com/AndrianBalanescu/fmcsa-census"
          target="_blank"
          rel="noopener noreferrer"
        >GitHub</a>
      </nav>

      <div class="tdot-road-meta">
        <span class="tdot-road-file">
          <SystemStatusWidget :stacked="stackCensus" />
          <span class="tdot-road-legal">AGPL-3.0</span>
        </span>
        <slot name="meters" />
      </div>
    </div>
  </div>
</template>
