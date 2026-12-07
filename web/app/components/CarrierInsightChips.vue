<script setup lang="ts">
import { computed } from 'vue'
import { useDeskSettings } from '~/composables/useDeskSettings'
import { Phone, Mail } from 'lucide-vue-next'
import MapsMark from '~/components/MapsMark.vue'
import type { CarrierSearchResult } from '~/composables/useDuckDB'

const { showInactiveFilings } = useDeskSettings()
const props = defineProps<{
  carrier: CarrierSearchResult
}>()

const emit = defineEmits<{
  (e: 'open-group', payload: { type: 'phone' | 'email' | 'address'; key: string }): void
}>()

// Only shared-identifier counts are shown here. They are countable facts in this
// snapshot ("N distinct active USDOTs list this phone"), not scores or rankings.
// The Top-100 "rank_*" badges were removed: a rank computed by us is a verdict
// about a carrier, which this product does not produce.

const hasSharedPhone = computed(() => {
  return (props.carrier.phone_carrier_count ?? 0) > 1 && !!props.carrier.insight_phone_key
})

const hasSharedEmail = computed(() => {
  return (props.carrier.email_carrier_count ?? 0) > 1 && !!props.carrier.insight_email_key
})

const hasSharedAddress = computed(() => {
  return (props.carrier.address_carrier_count ?? 0) > 1 && !!props.carrier.insight_address_key
})

const hasChips = computed(() => {
  return hasSharedPhone.value || hasSharedEmail.value || hasSharedAddress.value
})

function onOpenGroup(type: 'phone' | 'email' | 'address', key: string | null) {
  if (!key) return
  emit('open-group', { type, key })
}
</script>

<template>
  <div v-if="hasChips" class="flex flex-wrap items-center gap-1 mt-1 text-[10px] leading-tight select-none">
    <!-- Shared Phone Chip -->
    <button
      v-if="hasSharedPhone"
      type="button"
      class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded font-medium bg-amber-50 text-amber-900 border border-amber-200/90 hover:bg-amber-100 transition cursor-pointer no-underline focus:outline-none focus:ring-1 focus:ring-amber-500"
      :title="`${carrier.phone_carrier_count} distinct active USDOT registrations share this contact phone in this snapshot. Shared contact details do not imply affiliation, common ownership, or fraud.`"
      :aria-label="`${carrier.phone_carrier_count} carriers share this contact phone. Click to view group.`"
      @click.stop="onOpenGroup('phone', carrier.insight_phone_key)"
    >
      <Phone class="w-2.5 h-2.5 text-amber-700" />
      <span>{{ carrier.phone_carrier_count }} active<template v-if="showInactiveFilings && carrier.phone_inactive_count != null"> · {{ carrier.phone_inactive_count }} inactive</template></span>
    </button>

    <!-- Shared Email Chip -->
    <button
      v-if="hasSharedEmail"
      type="button"
      class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded font-medium bg-sky-50 text-sky-900 border border-sky-200/90 hover:bg-sky-100 transition cursor-pointer no-underline focus:outline-none focus:ring-1 focus:ring-sky-500"
      :title="`${carrier.email_carrier_count} distinct active USDOT registrations share this contact email in this snapshot. Shared contact details do not imply affiliation, common ownership, or fraud.`"
      :aria-label="`${carrier.email_carrier_count} carriers share this contact email. Click to view group.`"
      @click.stop="onOpenGroup('email', carrier.insight_email_key)"
    >
      <Mail class="w-2.5 h-2.5 text-sky-700" />
      <span>{{ carrier.email_carrier_count }} active<template v-if="showInactiveFilings && carrier.email_inactive_count != null"> · {{ carrier.email_inactive_count }} inactive</template></span>
    </button>

    <!-- Shared Address Chip -->
    <button
      v-if="hasSharedAddress"
      type="button"
      class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded font-medium bg-indigo-50 text-indigo-900 border border-indigo-200/90 hover:bg-indigo-100 transition cursor-pointer no-underline focus:outline-none focus:ring-1 focus:ring-indigo-500"
      :title="`${carrier.address_carrier_count} distinct active USDOT registrations share this registered address in this snapshot. Shared contact details do not imply affiliation, common ownership, or fraud.`"
      :aria-label="`${carrier.address_carrier_count} carriers share this registered address. Click to view group.`"
      @click.stop="onOpenGroup('address', carrier.insight_address_key)"
    >
      <MapsMark class="w-2.5 h-2.5 text-indigo-700" />
      <span>{{ carrier.address_carrier_count }} active<template v-if="showInactiveFilings && carrier.address_inactive_count != null"> · {{ carrier.address_inactive_count }} inactive</template></span>
    </button>
  </div>
</template>
