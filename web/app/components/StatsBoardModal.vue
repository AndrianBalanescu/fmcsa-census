<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { Search, X } from 'lucide-vue-next'
import type { RouteLocationRaw } from 'vue-router'

const props = withDefaults(defineProps<{
  open: boolean
  title: string
  eyebrow?: string
  searchTo?: RouteLocationRaw | null
  searchHref?: string
  closeLabel?: string
}>(), {
  eyebrow: '',
  searchTo: null,
  searchHref: '',
  closeLabel: 'Close'
})

const emit = defineEmits<{ close: [] }>()

const dialog = ref<HTMLDialogElement | null>(null)

async function syncDialog(isOpen: boolean) {
  await nextTick()
  const el = dialog.value
  if (!el) return
  if (isOpen && !el.open) el.showModal()
  if (!isOpen && el.open) el.close()
}

function onBackdrop(event: MouseEvent) {
  if (event.target === dialog.value) emit('close')
}

function onNativeClose() {
  if (props.open) emit('close')
}

watch(() => props.open, (isOpen) => { void syncDialog(isOpen) })
onMounted(() => { void syncDialog(props.open) })
onUnmounted(() => { dialog.value?.close() })
</script>

<template>
  <dialog
    ref="dialog"
    class="stats-board-modal"
    :aria-label="title"
    @close="onNativeClose"
    @click="onBackdrop"
  >
    <header class="stats-board-modal-head">
      <div class="stats-board-modal-copy">
        <p v-if="eyebrow" class="stats-board-modal-eyebrow">{{ eyebrow }}</p>
        <h2>{{ title }}</h2>
        <slot name="tools" />
      </div>
      <div class="stats-board-modal-actions">
        <NuxtLink
          v-if="searchTo"
          class="stats-board-modal-search"
          :to="searchTo"
          @click="emit('close')"
        >
          <Search :size="14" />
          Full Search in Main
        </NuxtLink>
        <a
          v-else-if="searchHref"
          class="stats-board-modal-search"
          :href="searchHref"
          @click="emit('close')"
        >
          <Search :size="14" />
          Full Search in Main
        </a>
        <button type="button" class="stats-board-modal-close" :aria-label="closeLabel" @click="emit('close')">
          <X :size="16" />
        </button>
      </div>
    </header>
    <div class="stats-board-modal-body">
      <slot />
    </div>
    <footer v-if="$slots.footer" class="stats-board-modal-foot">
      <slot name="footer" />
    </footer>
  </dialog>
</template>

<style scoped>
.stats-board-modal {
  padding: 0;
  border: 1px solid var(--omc-line);
  border-radius: 16px;
  width: min(900px, 94vw);
  max-height: min(88dvh, 820px);
  background: var(--omc-surface);
  color: var(--omc-ink);
  box-shadow: 0 24px 80px #102c3644;
}
.stats-board-modal[open] {
  display: flex;
  flex-direction: column;
}
.stats-board-modal::backdrop {
  background: #102c3688;
  backdrop-filter: blur(4px);
}
.stats-board-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 16px 12px;
  border-bottom: 1px solid var(--omc-line);
}
.stats-board-modal-copy { min-width: 0; flex: 1; }
.stats-board-modal-eyebrow {
  margin: 0 0 4px;
  color: var(--omc-accent);
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.stats-board-modal-head h2 {
  margin: 0;
  font-size: clamp(15px, 3.6vw, 18px);
  letter-spacing: -0.3px;
  line-height: 1.25;
}
.stats-board-modal-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.stats-board-modal-search {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 6px 10px;
  border: 0;
  border-radius: 8px;
  background: #059669;
  color: var(--omc-surface);
  font-size: 11px;
  font-weight: 750;
  text-decoration: none;
  white-space: nowrap;
}
.stats-board-modal-search:hover { background: #047857; color: var(--omc-surface); }
.stats-board-modal-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 1px solid #d6e2e6;
  border-radius: 8px;
  background: var(--omc-surface);
  color: #365261;
  cursor: pointer;
}
.stats-board-modal-body {
  overflow: auto;
  flex: 1;
  min-height: 0;
  -webkit-overflow-scrolling: touch;
}
.stats-board-modal-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 14px;
  border-top: 1px solid #edf2f3;
  background: #f8fafb;
  color: var(--omc-muted);
  font-size: 11px;
}
.stats-board-modal-body :deep(ol) { list-style: none; margin: 0; padding: 0; }
.stats-board-modal-body :deep(li) {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  padding: 8px 14px;
  border-top: 1px solid var(--omc-bg);
}
.stats-board-modal-body :deep(.rank) {
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 750;
  color: #8aa0ad;
}
.stats-board-modal-body :deep(ol a) { min-width: 0; color: inherit; text-decoration: none; }
.stats-board-modal-body :deep(ol a strong) {
  display: block;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.stats-board-modal-body :deep(ol a small) { display: block; color: var(--omc-slate-500); font-size: 11px; }
.stats-board-modal-body :deep(ol a:hover strong) { color: var(--omc-accent); }
.stats-board-modal-body :deep(.step) {
  display: flex;
  align-items: center;
  gap: 5px;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  white-space: nowrap;
}
.stats-board-modal-body :deep(.step .was) { color: var(--omc-slate-500); text-decoration: line-through; }
.stats-board-modal-body :deep(.step .arrow) { color: var(--omc-slate-400); }
.stats-board-modal-body :deep(.step .now) { font-weight: 750; color: var(--omc-ink); }
.stats-board-modal-body :deep(.step b) {
  padding: 2px 6px;
  border-radius: 999px;
  background: #ecfdf5;
  color: #065f46;
  border: 1px solid #a7f3d0;
  font-size: 12px;
}
.stats-board-modal-body :deep(.step b.marked) { background: #f6e4e6; color: #9f1239; border-color: #f3c3ce; }
.stats-board-modal-body :deep(p) { margin: 8px 14px 12px; font-size: 12px; color: var(--omc-slate-500); }
.stats-board-modal-body :deep(p.is-error) { color: #9a3412; }
.stats-board-modal-body :deep(table) { width: max-content; min-width: 100%; border-collapse: collapse; }
.stats-board-modal-body :deep(th),
.stats-board-modal-body :deep(td) { padding: 7px 10px; border-bottom: 1px solid #edf2f3; }
.stats-board-modal-body :deep(th) {
  position: sticky;
  top: 0;
  background: #f2f6f7;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--omc-muted);
  text-align: left;
  white-space: nowrap;
}
@media (max-width: 720px) {
  .stats-board-modal {
    width: 100vw;
    max-width: 100vw;
    max-height: 100dvh;
    height: 100dvh;
    margin: 0;
    border-radius: 0;
    border: 0;
  }
  .stats-board-modal-head {
    padding: 10px 12px;
    align-items: center;
  }
  .stats-board-modal-search { font-size: 10.5px; padding: 6px 8px; }
  .stats-board-modal-foot { padding: 8px 12px; }
}
</style>
