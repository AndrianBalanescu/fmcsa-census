<script setup lang="ts">
function hold(event: Event) {
  event.preventDefault()
}
</script>

<template>
  <button
    type="button"
    class="coffee-ask"
    aria-disabled="true"
    title="The coffee link is not wired yet."
    @click="hold"
  >
    <FlatUiCup />
    <span>Buy us a coffee</span>
  </button>
</template>

<style scoped>
.coffee-ask {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 3px 10px 3px 7px;
  border: 1px solid #d5e0e6;
  border-radius: 999px;
  background: #fff;
  color: #172b3a;
  font: inherit;
  font-size: 12.5px;
  font-weight: 750;
  line-height: 1.2;
  cursor: pointer;
}

.coffee-ask svg {
  width: 22px;
  height: 20px;
  padding: 1px 2px 0;
  background: #d5dee4;
  border-radius: 4px;
  flex-shrink: 0;
}

.coffee-ask:hover {
  border-color: #008938;
  color: #008938;
}

.coffee-ask:focus-visible {
  outline: 2px solid #008938;
  outline-offset: 2px;
}
</style>
