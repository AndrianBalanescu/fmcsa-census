<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'

defineProps<{
  title: string
  searchHref?: string
}>()

const emit = defineEmits<{ close: [] }>()

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="board-modal" @click.self="emit('close')">
    <div class="board-modal-card" role="dialog" aria-modal="true" :aria-label="title">
      <header>
        <h3>{{ title }}</h3>
        <div>
          <a v-if="searchHref" :href="searchHref" @click="emit('close')">Open all in search</a>
          <button type="button" @click="emit('close')">Close</button>
        </div>
      </header>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.board-modal {
  position: fixed;
  inset: 0;
  z-index: 210;
  background: rgba(15, 23, 42, .45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.board-modal-card {
  width: min(760px, 100%);
  max-height: min(80vh, 720px);
  overflow: auto;
  background: #fff;
  border-radius: 14px;
  padding: 12px 14px 8px;
  color: #172b3a;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  position: sticky;
  top: 0;
  background: #fff;
  padding-bottom: 8px;
}
h3 { margin: 0; font-size: 16px; }
header div { display: flex; gap: 6px; }
header a, header button {
  border: 1px solid #d6e2e6;
  background: #fff;
  color: #008938;
  border-radius: 999px;
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  text-decoration: none;
}
.board-modal-card :deep(ol) { list-style: none; margin: 0; padding: 0; }
.board-modal-card :deep(li) {
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  padding: 7px 0;
  border-top: 1px solid #eef3f6;
}
.board-modal-card :deep(.rank) { font-variant-numeric: tabular-nums; font-size: 12px; font-weight: 750; color: #8aa0ad; }
.board-modal-card :deep(ol a) { min-width: 0; color: inherit; text-decoration: none; }
.board-modal-card :deep(ol a strong) { display: block; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.board-modal-card :deep(ol a small) { display: block; color: #64748b; font-size: 11px; }
.board-modal-card :deep(ol a:hover strong) { color: #008938; }
.board-modal-card :deep(.step) { display: flex; align-items: center; gap: 5px; font-variant-numeric: tabular-nums; font-size: 12px; white-space: nowrap; }
.board-modal-card :deep(.step .was) { color: #64748b; text-decoration: line-through; }
.board-modal-card :deep(.step .arrow) { color: #94a3b8; }
.board-modal-card :deep(.step .now) { font-weight: 750; color: #172b3a; }
.board-modal-card :deep(.step b) { padding: 2px 6px; border-radius: 999px; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; font-size: 12px; }
.board-modal-card :deep(.step b.marked) { background: #f6e4e6; color: #9f1239; border-color: #f3c3ce; }
.board-modal-card :deep(p) { margin: 8px 0 12px; font-size: 12px; color: #64748b; }
.board-modal-card :deep(p.is-error) { color: #9a3412; }
</style>
