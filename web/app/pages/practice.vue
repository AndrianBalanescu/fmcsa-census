<script setup lang="ts">
import { useHead } from '#imports'
import { practiceChecks } from '~/data/practiceChecks'

useHead({
  title: 'Practice — OhMyCarrier',
  meta: [
    {
      name: 'description',
      content: 'Five checks before a rate confirmation goes out or a truck rolls. The filing, the message, and a callback.'
    }
  ]
})
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-8">
    <header class="mb-8">
      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">Learn the desk</p>
      <h1 class="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">Five checks, five minutes</h1>
      <p class="mt-3 text-sm leading-relaxed text-slate-600">
        The public record shows who filed the company. These checks connect that filing to the person who just wrote or called. The same list works from either side of the rate confirmation.
      </p>
    </header>
    <ol class="m-0 list-none space-y-3 p-0">
      <li
        v-for="(check, index) in practiceChecks"
        :key="check.title"
        class="rounded-2xl border border-slate-200 bg-white p-5"
      >
        <p class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{{ index + 1 }} · {{ check.from }}</p>
        <h2 class="mt-1 text-lg font-bold text-slate-900">{{ check.title }}</h2>
        <ul class="mt-3 space-y-2 text-sm leading-relaxed text-slate-600">
          <li v-for="step in check.steps" :key="step">{{ step }}</li>
        </ul>
      </li>
    </ol>
  </div>
</template>
