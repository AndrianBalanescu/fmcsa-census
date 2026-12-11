import { startTabMeters } from '~/composables/useTabMeters'
import { startLoadBudgetWatch } from '~/composables/useLoadBudget'

export default defineNuxtPlugin(() => {
  startTabMeters()
  startLoadBudgetWatch()
})
