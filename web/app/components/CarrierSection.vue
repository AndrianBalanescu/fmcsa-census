<script setup lang="ts">
import { ref, computed } from 'vue'
import { ChevronDown, ChevronUp } from 'lucide-vue-next'

const props = withDefaults(defineProps<{
  title: string
  icon?: any
  badge?: string
  badgeVariant?: 'default' | 'emerald' | 'amber' | 'rose' | 'blue' | 'indigo' | 'purple'
  subtitle?: string
  columns?: 1 | 2 | 3 | 4
  dense?: boolean
  collapsible?: boolean
  defaultOpen?: boolean
  card?: boolean
}>(), {
  badge: '',
  badgeVariant: 'default',
  subtitle: '',
  columns: 2,
  dense: false,
  collapsible: false,
  defaultOpen: true,
  card: true
})

const isOpen = ref(props.defaultOpen)

function toggle() {
  if (props.collapsible) {
    isOpen.value = !isOpen.value
  }
}

const badgeClasses = computed(() => {
  switch (props.badgeVariant) {
    case 'emerald':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200'
    case 'amber':
      return 'bg-amber-50 text-amber-700 border-amber-200'
    case 'rose':
      return 'bg-rose-50 text-rose-700 border-rose-200'
    case 'blue':
      return 'bg-blue-50 text-blue-700 border-blue-200'
    case 'indigo':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200'
    case 'purple':
      return 'bg-purple-50 text-purple-700 border-purple-200'
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200'
  }
})

const gridColClass = computed(() => {
  if (props.columns === 1) return 'grid-cols-1'
  if (props.columns === 3) return 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3'
  if (props.columns === 4) return 'grid-cols-2 sm:grid-cols-4'
  return 'grid-cols-1 sm:grid-cols-2'
})
</script>

<template>
  <section
    class="carrier-section text-xs transition-colors"
    :class="[
      card ? 'bg-white rounded-lg border border-slate-200/90 shadow-2xs' : '',
      dense ? 'p-2' : 'p-2.5 sm:p-3'
    ]"
  >
    <!-- Section Header -->
    <header
      class="flex items-center justify-between gap-1.5 pb-1 border-b border-slate-100"
      :class="collapsible ? 'cursor-pointer select-none hover:opacity-90' : ''"
      @click="toggle"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <component
          :is="icon"
          v-if="icon"
          class="w-3.5 h-3.5 text-slate-400 shrink-0"
        />
        <h3 class="font-bold text-slate-800 text-[11.5px] tracking-tight truncate">
          {{ title }}
        </h3>
        <span
          v-if="badge"
          class="text-[9px] font-mono px-1.5 py-0.2 rounded border font-semibold tracking-normal"
          :class="badgeClasses"
        >
          {{ badge }}
        </span>
      </div>

      <!-- Actions Slot / Collapse Toggle -->
      <div class="flex items-center gap-1.5 shrink-0" @click.stop>
        <slot name="actions" />

        <button
          v-if="collapsible"
          type="button"
          class="p-0.5 text-slate-400 hover:text-slate-600 rounded transition cursor-pointer"
          :title="isOpen ? 'Collapse section' : 'Expand section'"
          :aria-expanded="isOpen"
          @click.stop="toggle"
        >
          <ChevronUp v-if="isOpen" class="w-3.5 h-3.5" />
          <ChevronDown v-else class="w-3.5 h-3.5" />
        </button>
      </div>
    </header>

    <!-- Subtitle if present -->
    <p v-if="subtitle" class="text-[10px] text-slate-400 mt-1 mb-1.5">
      {{ subtitle }}
    </p>

    <!-- Main Section Body (Grid Layout) -->
    <div
      v-if="isOpen"
      class="grid gap-2 sm:gap-2.5 pt-2"
      :class="[gridColClass, dense ? 'pt-1.5 gap-1.5' : '']"
    >
      <slot />
    </div>

    <!-- Optional Footer -->
    <footer v-if="$slots.footer && isOpen" class="mt-2 pt-1.5 border-t border-slate-100/80 text-[10px] text-slate-400">
      <slot name="footer" />
    </footer>
  </section>
</template>
