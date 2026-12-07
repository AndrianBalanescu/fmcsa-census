<script setup lang="ts">
defineProps<{ text: string }>()
</script>

<template>
  <span class="swap">
    <Transition name="punch">
      <span :key="text" class="line">{{ text }}</span>
    </Transition>
  </span>
</template>

<style scoped>
.swap { display: grid; }
.line {
  grid-area: 1 / 1;
  display: block;
}
.punch-enter-active,
.punch-leave-active {
  transition: opacity 0.8s ease, transform 0.8s ease;
}
.punch-enter-from {
  opacity: 0;
  transform: translateY(4px);
}
.punch-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
@media (prefers-reduced-motion: reduce) {
  .punch-enter-active,
  .punch-leave-active { transition: none; }
}
</style>
