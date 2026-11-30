<script setup lang="ts">
/**
 * MakeIcon — tiny truck silhouette per make family, icon-ish at 16-20px.
 *
 * Custom stylized silhouettes, NOT manufacturer logos: brand logos are
 * trademarks and copying them into an AGPL repo is a licensing trap. These
 * read as "a truck of that family" at small sizes (distinct hood/nose
 * shapes + brand-tinted color). If properly licensed SVGs land later
 * (e.g. from the icon hunt), swap the source here — the component API
 * (`<MakeIcon :make="…">`) stays.
 *
 * Icon hunt verdict (iBrowse job_ce2583d0-52c, 2026-11-25): the usable
 * make logos found live on worldvectorlogo.com carry "unclear/trademark"
 * licenses — vendoring those SVGs into this AGPL repo is a licensing trap,
 * so these silhouettes stay. Wikimedia's Freightliner wordmark is
 * PD-textlogo (safe) but a wordmark does not read at 18px like a truck
 * silhouette. Openclipart CC0 generic trucks (semi 333403, box 333390,
 * bus 327619) are safe if body-type icons are ever needed.
 */
import { computed } from 'vue'

const props = withDefaults(defineProps<{ make: string; size?: number }>(), { size: 18 })

type Variant = 'aero' | 'longnose' | 'shortnose' | 'box'
const FAMILY: Record<string, { variant: Variant; color: string }> = {
  Freightliner: { variant: 'aero', color: '#DC2626' },
  Kenworth: { variant: 'longnose', color: '#2563EB' },
  Peterbilt: { variant: 'longnose', color: '#B91C1C' },
  International: { variant: 'aero', color: '#EA580C' },
  Volvo: { variant: 'aero', color: '#1E3A8A' },
  Mack: { variant: 'shortnose', color: '#7C2D12' },
  'Western Star': { variant: 'longnose', color: '#475569' },
  Ford: { variant: 'box', color: '#003478' },
  'Dodge / Ram': { variant: 'box', color: '#64748B' }
}

const fam = computed(() => FAMILY[props.make] ?? { variant: 'box' as Variant, color: '#94A3B8' })
</script>

<template>
  <svg
    :width="size"
    :height="size * 0.5"
    viewBox="0 0 28 14"
    class="inline-block align-middle shrink-0"
    role="img"
  >
    <title>{{ make }}</title>
    <!-- wheels -->
    <circle cx="8" cy="11" r="2.1" fill="#334155" />
    <circle cx="21" cy="11" r="2.1" fill="#334155" />
    <!-- aero: sleeper + sloped integrated nose (Freightliner Cascadia / Volvo VNL / International LT) -->
    <template v-if="fam.variant === 'aero'">
      <path d="M2 3 h12 v8 H2 Z" :fill="fam.color" />
      <path d="M14 4 l7 1.6 4 0.9 1 0.9 v2.6 H14 Z" :fill="fam.color" />
      <path d="M18.5 5.4 l3.6 0.8 1.6 0.7 v1.6 h-5.2 Z" fill="#0f172a" opacity="0.55" />
    </template>
    <!-- longnose: sleeper + long flat hood + tall grille (Kenworth / Peterbilt / Western Star) -->
    <template v-else-if="fam.variant === 'longnose'">
      <path d="M2 2 h9 v9 H2 Z" :fill="fam.color" />
      <path d="M11 5.5 h11.5 l3 1.2 1.5 1 v2.3 H11 Z" :fill="fam.color" />
      <rect x="24.4" y="6.6" width="1.6" height="3.4" fill="#0f172a" opacity="0.55" />
      <path d="M12.4 6.4 h3.6 v2.2 h-3.6 Z" fill="#0f172a" opacity="0.55" />
    </template>
    <!-- shortnose: short hood + bulldog stance (Mack) -->
    <template v-else-if="fam.variant === 'shortnose'">
      <path d="M2 2.5 h10 v8.5 H2 Z" :fill="fam.color" />
      <path d="M12 5 h9 l3.2 1.8 1.8 1.4 v1.8 H12 Z" :fill="fam.color" />
      <path d="M17.6 5.9 l4 1.5 v2.2 h-4 Z" fill="#0f172a" opacity="0.55" />
    </template>
    <!-- box: straight/box truck (Ford L-series / Dodge / Other) -->
    <template v-else>
      <path d="M2 2 h12 v9 H2 Z" :fill="fam.color" />
      <path d="M14 5 h7 l2.6 1.6 1.4 1.2 v2.2 H14 Z" :fill="fam.color" />
      <path d="M18 5.9 l3.4 1.3 v2.4 H18 Z" fill="#0f172a" opacity="0.55" />
    </template>
  </svg>
</template>
