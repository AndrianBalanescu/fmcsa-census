<script setup lang="ts">
withDefaults(defineProps<{
  title: string
  eyebrow?: string
  note?: string
  compact?: boolean
  bare?: boolean
  fill?: boolean
  height?: number
}>(), {
  compact: false,
  bare: false,
  fill: false,
  height: 200,
})
</script>

<template>
  <article class="scs" :class="{ compact, bare, fill }">
    <header v-if="!bare" class="scs-head">
      <div class="scs-titles">
        <span v-if="$slots.mark" class="scs-mark"><slot name="mark" /></span>
        <p v-if="eyebrow" class="scs-eye">{{ eyebrow }}</p>
        <h2>{{ title }}</h2>
      </div>
      <div v-if="$slots.controls" class="scs-controls">
        <slot name="controls" />
      </div>
    </header>
    <div
      class="scs-frame"
      :class="{ fill }"
      :style="fill || compact ? undefined : { height: `${height}px` }"
      role="img"
      :aria-label="title"
    >
      <slot />
    </div>
    <p v-if="note && !bare" class="scs-note">{{ note }}</p>
    <div v-if="$slots.footer" class="scs-foot">
      <slot name="footer" />
    </div>
  </article>
</template>

<style scoped>
.scs {
  background: var(--omc-surface);
  border: 1px solid #d5e2ea;
  border-radius: 14px;
  padding: 12px 12px 10px;
  box-shadow: 0 3px 12px rgba(16, 44, 54, 0.04);
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.scs.compact {
  padding: 4px 4px 2px;
  border-radius: 8px;
  gap: 2px;
  box-shadow: none;
}
.scs.bare, .scs.fill {
  height: 100%;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  background: transparent;
  padding: 0;
  gap: 0;
}
.scs-head {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
  justify-content: space-between;
}
.scs-titles { display: flex; align-items: center; gap: 6px; min-width: 0; }
.scs-mark { display: inline-flex; align-items: center; gap: 3px; flex: none; }
.scs-mark :deep(svg) { width: 14px; height: 14px; }
.scs-eye {
  margin: 0 0 1px;
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #0c5d56;
}
h2 {
  margin: 0;
  font-size: 14px;
  letter-spacing: -0.02em;
  color: var(--omc-ink);
}
.scs.compact h2 { font-size: 13px; }
.scs.compact .scs-eye { display: none; }
.scs-controls { display: flex; flex-wrap: wrap; gap: 4px; }
.scs-frame { position: relative; width: 100%; }
.scs.compact .scs-frame { height: 188px; }
.scs-frame.fill, .scs.fill .scs-frame { flex: 1; height: auto; min-height: 0; }
@media (max-width: 700px) {
  .scs.compact .scs-frame { height: 188px; }
  .scs.compact.fill .scs-frame { height: auto; }
}
.scs-note { margin: 0; font-size: 11px; line-height: 1.4; color: var(--omc-muted); }
.scs-foot { margin-top: 2px; }
</style>
