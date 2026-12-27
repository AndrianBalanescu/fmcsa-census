<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useHead, useRoute, useRouter } from '#imports'
import { Search, X } from 'lucide-vue-next'
import { commonFaq, FAQ_GROUPS, type FaqGroup } from '~/data/commonFaq'

useHead({
  title: 'Common questions — OhMyCarrier',
  meta: [
    {
      name: 'description',
      content: 'How to read the dated FMCSA snapshot: search, blank fields, Unrated, out of service, and the 24-month file.'
    }
  ],
  script: [
    {
      type: 'application/ld+json',
      innerHTML: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: commonFaq.map(item => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: { '@type': 'Answer', text: item.answer }
        }))
      })
    }
  ]
})

const route = useRoute()
const router = useRouter()
const query = ref('')
const group = ref<FaqGroup | 'all'>('all')
const openId = ref('')

const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return commonFaq.filter((item) => {
    if (group.value !== 'all' && item.group !== group.value) return false
    if (!needle) return true
    return item.question.toLowerCase().includes(needle) || item.answer.toLowerCase().includes(needle)
  })
})

const grouped = computed(() => {
  const order: FaqGroup[] = group.value === 'all' ? ['site', 'record'] : [group.value]
  return order
    .map(id => ({
      id,
      label: FAQ_GROUPS.find(entry => entry.id === id)?.label || id,
      items: filtered.value.filter(item => item.group === id)
    }))
    .filter(section => section.items.length)
})

function setGroup(next: FaqGroup | 'all') {
  group.value = next
}

function toggle(id: string) {
  openId.value = openId.value === id ? '' : id
  const hash = openId.value ? `#${openId.value}` : route.path
  void router.replace(hash)
}

async function openFromHash() {
  const id = String(route.hash || '').replace(/^#/, '')
  if (!id) return
  const item = commonFaq.find(entry => entry.id === id)
  if (!item) return
  group.value = 'all'
  query.value = ''
  openId.value = id
  await nextTick()
  document.getElementById(id)?.scrollIntoView({ block: 'start' })
}

onMounted(() => { void openFromHash() })
watch(() => route.hash, () => { void openFromHash() })
watch(query, async () => {
  await nextTick()
  document.querySelector('.faq-tools')?.scrollIntoView({ block: 'start' })
})
</script>

<template>
  <div class="faq-page">
    <header class="faq-hero">
      <p class="faq-kicker">Common questions</p>
      <h1>How to read the snapshot</h1>
      <p class="faq-lead">
        Search opens one dated public FMCSA copy. A blank field stays blank. A missing safety rating is Unrated.
      </p>
    </header>

    <div class="faq-tools">
      <label class="faq-search">
        <Search :size="16" aria-hidden="true" />
        <input
          v-model="query"
          type="search"
          placeholder="Search questions"
          aria-label="Search questions"
        >
        <button v-if="query" type="button" class="faq-clear" aria-label="Clear search" @click="query = ''">
          <X :size="14" />
        </button>
      </label>
      <div class="faq-chips" role="group" aria-label="Question groups">
        <button
          v-for="entry in FAQ_GROUPS"
          :key="entry.id"
          type="button"
          :class="{ on: group === entry.id }"
          :aria-pressed="group === entry.id"
          @click="setGroup(entry.id)"
        >
          {{ entry.label }}
        </button>
      </div>
    </div>

    <p v-if="!filtered.length" class="faq-empty" role="status">No question matches that search.</p>

    <section v-for="section in grouped" :key="section.id" class="faq-section" :aria-labelledby="`faq-${section.id}`">
      <h2 :id="`faq-${section.id}`">{{ section.label }}</h2>
      <div class="faq-list">
        <article
          v-for="item in section.items"
          :id="item.id"
          :key="item.id"
          class="faq-item"
          :class="{ open: openId === item.id }"
        >
          <h3>
            <button
              type="button"
              class="faq-q"
              :aria-expanded="openId === item.id"
              :aria-controls="`${item.id}-answer`"
              @click="toggle(item.id)"
            >
              <span>{{ item.question }}</span>
              <i aria-hidden="true" />
            </button>
          </h3>
          <div v-show="openId === item.id" :id="`${item.id}-answer`" class="faq-a">
            <p>{{ item.answer }}</p>
            <NuxtLink v-if="item.href" :to="item.href">{{ item.hrefLabel }}</NuxtLink>
          </div>
        </article>
      </div>
    </section>

    <nav class="faq-more" aria-label="Related pages">
      <NuxtLink to="/">Search</NuxtLink>
      <NuxtLink to="/stats">Stats</NuxtLink>
      <NuxtLink to="/status">Status</NuxtLink>
      <NuxtLink to="/settings">Settings</NuxtLink>
    </nav>
  </div>
</template>

<style scoped>
.faq-page {
  width: min(760px, 100%);
  margin: 0 auto;
  padding: 16px 14px 28px;
  color: var(--omc-ink);
}
.faq-hero { margin: 0 0 14px; }
.faq-kicker {
  margin: 0;
  font-size: 11px;
  font-weight: 750;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--omc-accent-ink);
}
h1 {
  margin: 4px 0 0;
  font-size: clamp(1.25rem, 4.6vw, 1.75rem);
  line-height: 1.15;
  letter-spacing: -0.04em;
}
.faq-lead {
  margin: 8px 0 0;
  font-size: 14px;
  line-height: 1.45;
  color: var(--omc-muted);
}
.faq-lead a { color: #0b5f55; font-weight: 700; }
.faq-tools {
  position: sticky;
  top: 47px;
  scroll-margin-top: 47px;
  z-index: 8;
  display: grid;
  gap: 8px;
  margin: 0 0 14px;
  padding: 8px 0 10px;
  background: var(--omc-bg);
}
.faq-search {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid #d5e2ea;
  border-radius: 12px;
  background: var(--omc-surface);
  color: var(--omc-chart-muted);
}
.faq-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  font: inherit;
  font-size: 16px;
  color: var(--omc-ink);
}
.faq-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 999px;
  background: var(--omc-bg);
  color: var(--omc-muted);
  cursor: pointer;
}
.faq-chips {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
  -webkit-overflow-scrolling: touch;
}
.faq-chips button {
  flex: none;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid #d5e2ea;
  border-radius: 999px;
  background: var(--omc-surface);
  color: #3d5564;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.faq-chips button.on {
  background: var(--omc-sidebar);
  border-color: var(--omc-sidebar);
  color: var(--omc-surface);
}
.faq-empty {
  margin: 8px 0 16px;
  padding: 14px;
  border: 1px solid #d5e2ea;
  border-radius: 12px;
  background: var(--omc-surface);
  color: var(--omc-muted);
  font-size: 14px;
}
.faq-section { margin: 0 0 16px; }
.faq-section h2 {
  margin: 0 0 6px;
  font-size: 12px;
  font-weight: 750;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--omc-chart-muted);
}
.faq-list {
  overflow: hidden;
  border: 1px solid #d5e2ea;
  border-radius: 14px;
  background: var(--omc-surface);
}
.faq-item { scroll-margin-top: 148px; }
.faq-item + .faq-item { border-top: 1px solid #edf2f3; }
.faq-item h3 { margin: 0; }
.faq-q {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 12px 14px;
  border: 0;
  background: transparent;
  color: var(--omc-ink);
  font: inherit;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
}
.faq-q i {
  flex: none;
  width: 9px;
  height: 9px;
  margin-top: 6px;
  border-right: 2px solid var(--omc-chart-muted);
  border-bottom: 2px solid var(--omc-chart-muted);
  transform: rotate(45deg);
}
.faq-item.open .faq-q i { transform: rotate(225deg); margin-top: 10px; }
.faq-a { padding: 0 14px 14px; }
.faq-a p {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: #3d5564;
}
.faq-a a {
  display: inline-flex;
  margin-top: 10px;
  color: #0b5f55;
  font-size: 13px;
  font-weight: 750;
}
.faq-more {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.faq-more a {
  min-height: 36px;
  padding: 8px 12px;
  border: 1px solid #d5e2ea;
  border-radius: 999px;
  background: var(--omc-surface);
  color: #0b5f55;
  font-size: 13px;
  font-weight: 750;
}
@media (min-width: 720px) {
  .faq-page { padding: 24px 18px 36px; }
  .faq-q { font-size: 15.5px; }
}
</style>
