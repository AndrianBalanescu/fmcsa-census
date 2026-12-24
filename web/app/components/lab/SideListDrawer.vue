<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'

const props = defineProps<{
  open: boolean
  title: string
  note: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.open) emit('close')
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

watch(() => props.open, (open) => {
  if (!open) return
  requestAnimationFrame(() => {
    document.getElementById('side-list-drawer-close')?.focus()
  })
})
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="side-list-root">
      <button type="button" class="side-list-scrim" aria-label="Close the list" @click="emit('close')" />
      <aside class="side-list-drawer" role="dialog" aria-modal="false" :aria-label="title">
        <header class="side-list-head">
          <h2>{{ title }}</h2>
          <button id="side-list-drawer-close" type="button" class="side-list-close" @click="emit('close')">Close</button>
        </header>
        <p class="side-list-note">{{ note }}</p>
        <div class="side-list-body">
          <slot />
        </div>
      </aside>
    </div>
  </Teleport>
</template>

<style scoped>
.side-list-root { position: fixed; inset: 0; z-index: 70; pointer-events: none; }
.side-list-scrim {
  pointer-events: auto;
  position: absolute; inset: 0;
  width: 62vw;
  border: 0; padding: 0; margin: 0;
  background: transparent;
  cursor: default;
}
.side-list-drawer {
  pointer-events: auto;
  position: absolute; top: 0; right: 0;
  width: 38vw;
  min-width: 280px;
  max-width: 40vw;
  height: 100%;
  background: var(--omc-slate-50);
  border-left: 1px solid #d5e0e6;
  box-shadow: -10px 0 28px rgba(15, 23, 42, 0.12);
  display: flex;
  flex-direction: column;
}
.side-list-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 14px 16px 8px;
}
.side-list-head h2 { margin: 0; font-size: 15px; font-weight: 650; color: #1e293b; }
.side-list-close {
  border: 1px solid #d5e0e6; background: var(--omc-surface); border-radius: 6px;
  padding: 4px 8px; font-size: 12px; color: var(--omc-slate-700); cursor: pointer;
}
.side-list-note { margin: 0; padding: 0 16px 10px; font-size: 12px; line-height: 1.45; color: var(--omc-slate-500); }
.side-list-body { overflow: auto; padding: 0 16px 28px; min-height: 0; }
@media (max-width: 720px) {
  .side-list-scrim { width: 0; }
  .side-list-drawer { width: 100%; max-width: none; }
}
</style>
