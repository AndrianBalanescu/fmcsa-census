<script setup lang="ts">
/**
 * DashCard — the dense dashboard panel shell.
 *
 * Slimmer than the old CarrierSection: one hairline header row, optional badge
 * and action slot, content slot on a tight grid. Collapsible panels default to
 * open for primary data and closed for secondary (provenance, live checks).
 */
import { ref, computed } from 'vue'
import { ChevronDown, ChevronUp } from 'lucide-vue-next'

const props = withDefaults(defineProps<{
  title: string
  icon?: any
  badge?: string
  badgeTone?: 'default' | 'ok' | 'warn' | 'bad' | 'info'
  collapsible?: boolean
  defaultOpen?: boolean
  flush?: boolean
}>(), {
  icon: undefined,
  badge: '',
  badgeTone: 'default',
  collapsible: false,
  defaultOpen: true,
  flush: false
})

const isOpen = ref(props.defaultOpen)

const badgeClasses = computed(() => {
  switch (props.badgeTone) {
    case 'ok': return 'bg-emerald-50 text-emerald-700 border-emerald-200'
    case 'warn': return 'bg-amber-50 text-amber-700 border-amber-200'
    case 'bad': return 'bg-rose-50 text-rose-700 border-rose-200'
    case 'info': return 'bg-sky-50 text-sky-700 border-sky-200'
    default: return 'bg-slate-100 text-slate-500 border-slate-200'
  }
})
</script>

<template>
  <section class="bg-white rounded-lg border border-slate-200/90 shadow-2xs overflow-visible" :class="flush ? '' : 'p-2.5'">
    <header
      class="flex items-center justify-between gap-1.5"
      :class="[collapsible ? 'cursor-pointer select-none hover:opacity-90' : '', flush ? 'p-2.5 pb-1.5' : 'pb-2 border-b border-slate-100']"
      @click="collapsible && (isOpen = !isOpen)"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <component :is="icon" v-if="icon" class="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <h3 class="font-bold text-slate-800 text-[11px] tracking-tight truncate">{{ title }}</h3>
        <span v-if="badge" class="text-[8.5px] font-mono px-1.5 py-0.2 rounded border font-semibold" :class="badgeClasses">{{ badge }}</span>
      </div>
      <div class="flex items-center gap-1.5 shrink-0" @click.stop>
        <slot name="actions" />
        <button
          v-if="collapsible"
          type="button"
          class="p-0.5 text-slate-400 hover:text-slate-600 rounded transition cursor-pointer"
          :aria-expanded="isOpen"
          :title="isOpen ? 'Collapse panel' : 'Expand panel'"
          @click.stop="isOpen = !isOpen"
        >
          <ChevronUp v-if="isOpen" class="w-3.5 h-3.5" />
          <ChevronDown v-else class="w-3.5 h-3.5" />
        </button>
      </div>
    </header>

    <div v-if="isOpen" :class="flush ? 'px-2.5 pb-2.5' : 'pt-2'">
      <slot />
    </div>

    <footer v-if="$slots.footer && isOpen" class="mt-2 pt-1.5 border-t border-slate-100/80 text-[9.5px] text-slate-400">
      <slot name="footer" />
    </footer>
  </section>
</template>
