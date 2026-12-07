<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

const props = withDefaults(defineProps<{
  /** Diamond sign on the road bar. The sidebar uses the flat mark. */
  mark?: 'sign' | 'flat' | 'none'
  tagline?: string
  word?: boolean
  /** Footer sign. The heart is the o in Moldova. */
  made?: boolean
}>(), {
  mark: 'sign',
  tagline: '',
  word: true,
  made: false
})


const MADE_LINES: { text: string; heart?: boolean }[] = [
  { text: 'Made with Moldova', heart: true },
  { text: 'Coffee first. Then the record.'  },
  { text: 'The truck does not care about your app.' },
  { text: 'Paperwork never hauled a load.' },
  { text: 'Call the number. Then call it again.' },
  { text: 'A blank field is still blank.' },
  { text: 'The driver is in the cab. You are not?' },
  { text: 'If the DOT details do not match, hang up.' },
  { text: 'Miles are real. The story might not be.' },
  { text: 'Read the file. The file is the file.' },
  { text: 'Dispatch is a phone call, not a vibe.' },
  { text: 'A logo never moved a load.' },
]

const madeLine = ref(MADE_LINES[0])
let madeTimer = 0

onMounted(() => {
  if (!props.made || typeof window === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  let index = 0
  madeTimer = window.setInterval(() => {
    index = (index + 1) % MADE_LINES.length
    madeLine.value = MADE_LINES[index]
  }, 4000)
})

onUnmounted(() => {
  if (madeTimer) window.clearInterval(madeTimer)
})
</script>

<template>
  <span class="omc-lockup" :class="`is-${mark}`">
    <span v-if="mark === 'sign'" class="tdot-road-sign" aria-hidden="true">
      <BrandMark />
    </span>
    <BrandMark v-else-if="mark === 'flat'" class="tdot-brand-icon" aria-hidden="true" />
    <span v-if="word" class="tdot-road-name">
      <span class="omc-word">
        <span class="omc-oh">Oh!</span>
        <span class="omc-gold">MyCarrier</span>
      </span>
      <em v-if="tagline">{{ tagline }}</em>
      <span v-if="made" class="omc-made" :title="madeLine.heart ? 'Me and an AI, from a living room.' : undefined"><template v-if="madeLine.heart">Made with Mold<svg class="omc-heart" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 13.6S2.4 10 1.2 7.2C.3 5.2 1.3 2.8 3.6 2.5c1.4-.2 2.6.4 3.4 1.6.8-1.2 2-1.8 3.4-1.6 2.3.3 3.3 2.7 2.4 4.7C13.6 10 8 13.6 8 13.6z"/></svg>va</template><template v-else>{{ madeLine.text }}</template></span>
      <slot />
    </span>
  </span>
</template>
