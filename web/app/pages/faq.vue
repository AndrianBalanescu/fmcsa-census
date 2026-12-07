<script setup lang="ts">
import { useHead } from '#imports'
import { commonFaq } from '~/data/commonFaq'

useHead({
  title: 'Common questions — OhMyCarrier',
  meta: [
    {
      name: 'description',
      content: 'When a message, a call, a green screen, or an accusation shows up, what to do next.'
    }
  ]
})
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-8">
    <header class="mb-8">
      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">Common questions</p>
      <h1 class="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">When this happens</h1>
      <p class="mt-3 text-sm leading-relaxed text-slate-600">
        The filing is the company. The message is a person. Match them, then call the number you looked up.
        The same steps, as a list, are on <NuxtLink to="/practice" class="font-semibold text-slate-800 underline">Practice</NuxtLink>.
      </p>
    </header>
    <div class="space-y-3">
      <details
        v-for="item in commonFaq"
        :key="item.question"
        class="rounded-2xl border border-slate-200 bg-white px-5 py-4"
      >
        <summary class="cursor-pointer text-sm font-bold text-slate-900">{{ item.question }}</summary>
        <p class="mt-3 text-sm leading-relaxed text-slate-600">{{ item.answer }}</p>
      </details>
    </div>
  </div>
</template>
