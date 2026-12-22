<template>
  <BaseModal
    :open="show"
    title="Registra pagamento"
    size="sm"
    :busy="isSubmitting"
    @close="closeModal"
  >
    <form id="modulo-pagamento" class="modulo-pagamento" @submit.prevent="handleSubmit">
      <div class="campo">
        <label for="quota-pagata">Quota pagata (€)</label>
        <input
          id="quota-pagata"
          ref="quotaInput"
          v-model.number="paymentDetails.quota_pagata"
          type="number"
          step="0.01"
          min="0"
          required
          placeholder="Es: 10.00"
          :aria-describedby="notaQuota ? 'nota-quota' : undefined"
          @input="quotaToccata = true"
        />
        <p v-if="notaQuota" id="nota-quota" class="campo__nota">{{ notaQuota }}</p>
      </div>

      <div class="campo">
        <label for="data-pagamento">Data pagamento</label>
        <input
          id="data-pagamento"
          v-model="paymentDetails.data_pagamento"
          type="date"
          required
          :min="PRIMA_DATA_PAGAMENTO"
          :max="giornoLocale()"
        />
      </div>

      <div class="campo">
        <label for="numero-blocchetto">Blocchetto</label>
        <input
          id="numero-blocchetto"
          v-model.number="paymentDetails.numero_blocchetto"
          type="number"
          min="1"
          required
          placeholder="Es: 123"
        />
      </div>

      <div class="campo">
        <label for="numero-ricevuta">Ricevuta</label>
        <input
          id="numero-ricevuta"
          v-model.number="paymentDetails.numero_ricevuta"
          type="number"
          min="1"
          required
          placeholder="Es: 456"
        />
      </div>

      <fieldset class="anni">
        <legend>Anni di tesseramento</legend>
        <div v-for="year in availableYears" :key="year" class="anni__riga">
          <input
            :id="'year-' + year"
            v-model="selectedYears"
            type="checkbox"
            :value="year"
            :disabled="isSubmitting"
          />
          <label :for="'year-' + year">
            {{ year }}
            <span v-if="year === props.annoRiferimento" class="anni__nota"
              >anno di riferimento</span
            >
          </label>
        </div>
      </fieldset>
    </form>

    <template #footer>
      <BaseButton :disabled="isSubmitting" @click="closeModal">Annulla</BaseButton>
      <BaseButton
        type="submit"
        form="modulo-pagamento"
        variant="primary"
        data-autofocus
        :loading="isSubmitting"
        :disabled="selectedYears.length === 0"
      >
        Salva pagamenti ({{ selectedYears.length }} anni)
      </BaseButton>
    </template>
  </BaseModal>
</template>

<script setup>
import { ref, reactive, watch, computed } from 'vue'
import BaseModal from '@/components/base/BaseModal.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import { getQuotePerAnno, getTesseramentiBySocioId } from '@/services/db'
import { isMinorenne, quotaPerAnno, quotaPropostaPerAnni, tipoQuota } from '@/utils/payment'
import { annoIscrizione } from '@/utils/iscrizione'
import { giornoLocale, PRIMA_DATA_PAGAMENTO } from '@/utils/data'

const emit = defineEmits(['close', 'payments-saved'])

const props = defineProps({
  show: {
    type: Boolean,
    default: false,
  },
  socioId: {
    type: String,
    required: true,
  },
  yearsToPay: {
    type: Array,
    required: true,
  },
  numeroBlocchetto: {
    type: Number,
    default: null,
  },
  numeroRicevuta: {
    type: Number,
    default: null,
  },
  salvataggio: {
    type: Boolean,
    default: false,
  },
  annoRiferimento: {
    type: Number,
    default: () => new Date().getFullYear(),
  },
})

// Il salvataggio lo fa il genitore: finche' dura la finestra non accetta altri invii
const isSubmitting = computed(() => props.salvataggio)
const quotaInput = ref(null)

const paymentDetails = reactive({
  quota_pagata: 10.0, // Will be updated from settings
  data_pagamento: giornoLocale(),
  numero_ricevuta: null,
  numero_blocchetto: null,
})

// Years selection
const selectedYears = ref([...props.yearsToPay])

// Quota proposta per gli anni scelti: un rientro che salda gli arretrati paga la quota
// ordinaria (scelta di Cioti, 1 novembre 2026). Un importo scritto a mano non si tocca.
const socioPagamento = ref(null)
const quoteImpostate = ref(null)
const quotaToccata = ref(false)
const proponiQuota = () => {
  if (quotaToccata.value || !socioPagamento.value || !quoteImpostate.value) return
  if (selectedYears.value.length === 0) return
  // null: offerta (fascia senza quota, come i minorenni dal 2027), il campo resta vuoto
  paymentDetails.quota_pagata = quotaPropostaPerAnni(
    socioPagamento.value,
    Array.from(paidYears.value),
    selectedYears.value,
    quoteImpostate.value,
  )
}
watch(selectedYears, proponiQuota)

/**
 * Nota sotto la quota: offerta (fascia senza quota, per esempio i minorenni dal 2027), anni scelti con quote diverse (un solo
 * importo vale per tutti gli anni), o perche' un rientro che salda gli arretrati costa meno.
 */
const notaQuota = computed(() => {
  const socio = socioPagamento.value
  if (!socio || !quoteImpostate.value || selectedYears.value.length === 0) return ''
  if (!quotaToccata.value && paymentDetails.quota_pagata == null) {
    return "Quota a offerta: scrivi l'importo versato."
  }
  if (selectedYears.value.length < 2) return ''
  const pagati = Array.from(paidYears.value).map(Number)
  const scelti = selectedYears.value.map(Number).sort((a, b) => a - b)
  const insieme = [...pagati, ...scelti]
  const perAnno = scelti.map((a) => quotaPerAnno(socio, insieme, a, quoteImpostate.value))
  if (new Set(perAnno).size > 1) {
    const elenco = scelti
      .map((a, i) => `${a}: ${perAnno[i] === null ? 'offerta' : `${perAnno[i]} €`}`)
      .join(', ')
    return `Gli anni scelti hanno quote diverse (${elenco}): registra un pagamento per anno.`
  }
  const ultimo = scelti[scelti.length - 1]
  const daSolo = quotaPerAnno(socio, pagati, ultimo, quoteImpostate.value)
  return tipoQuota(socio, pagati, ultimo) === 'rientro' && daSolo !== perAnno.at(-1)
    ? `Con gli arretrati saldati il ${ultimo} non è un rientro: quota ordinaria.`
    : ''
})
const availableYears = ref([])
const paidYears = ref(new Set())

// Load available years when modal opens
const loadAvailableYears = async () => {
  try {
    console.log('Loading available years for socioId:', props.socioId)

    // Get socio info and paid years
    const [socio, tesseramenti] = await Promise.all([
      import('@/services/db').then((m) => m.getSocioById(props.socioId)),
      getTesseramentiBySocioId(props.socioId),
    ])

    console.log('Socio info:', socio)
    console.log('Tesseramenti:', tesseramenti)

    paidYears.value = new Set(tesseramenti.map((t) => t.anno))
    console.log('Paid years set:', Array.from(paidYears.value))

    // Get socio's first registration year
    // If data_prima_iscrizione is null but socio has payments, use the earliest payment year
    // Il primo tra l'anno dichiarato e il primo pagamento (glossario, utils/iscrizione.js)
    const firstRegistrationYear =
      annoIscrizione(socio || {}, Array.from(paidYears.value)) ?? new Date().getFullYear()
    console.log('First registration year:', firstRegistrationYear)

    // Get last 5 years, but not earlier than first registration
    const currentYear = new Date().getFullYear()

    // Check if socio is minor
    const isMinor = isMinorenne(socio.data_nascita, currentYear)

    // If minor, don't show "arrears" (past years), so start from current year
    let startYear
    if (isMinor) {
      startYear = currentYear
    } else {
      startYear = Math.max(currentYear - 4, firstRegistrationYear)
    }

    console.log('Start year calculation:', {
      currentYear,
      firstRegistrationYear,
      startYear,
      isMinor,
    })

    const availableYearsRange = []
    for (let year = startYear; year <= currentYear; year++) {
      availableYearsRange.push(year)
    }
    console.log('Available years range:', availableYearsRange)

    // Available years: years from first registration to current, excluding paid years
    const years = []
    for (const year of availableYearsRange) {
      if (!paidYears.value.has(year)) {
        years.push(year)
      }
    }
    console.log('Years after filtering paid:', years)

    // Always include reference year if not paid and not already included
    if (!paidYears.value.has(props.annoRiferimento) && !years.includes(props.annoRiferimento)) {
      years.push(props.annoRiferimento)
      console.log('Added reference year:', props.annoRiferimento)
    }

    // Sort years ascending
    years.sort((a, b) => a - b)
    console.log('Final available years:', years)

    availableYears.value = years
  } catch (error) {
    console.error('Error loading available years:', error)
    // Fallback: show reference year only
    availableYears.value = [props.annoRiferimento]
  }
}

const resetForm = async () => {
  // Quote per anno (Impostazioni › Quote); se il socio non si legge, l'importo si scrive a mano
  const quote = await getQuotePerAnno()
  let defaultQuota = null

  paymentDetails.data_pagamento = giornoLocale()
  paymentDetails.numero_blocchetto = props.numeroBlocchetto
  paymentDetails.numero_ricevuta = props.numeroRicevuta

  // Load available years and set default selection
  // This also populates paidYears and availableYears
  await loadAvailableYears()

  // Quota per anno, eta' e tipo di socio: la regola sta in utils/payment.js (quotaPerAnno)
  quotaToccata.value = false
  socioPagamento.value = null
  quoteImpostate.value = quote
  try {
    const socio = await import('@/services/db').then((m) => m.getSocioById(props.socioId))
    defaultQuota = quotaPerAnno(socio, Array.from(paidYears.value), props.annoRiferimento, quote)
    socioPagamento.value = socio
  } catch (e) {
    console.warn('Could not calculate automatic quota', e)
  }

  paymentDetails.quota_pagata = defaultQuota

  // Pre-select reference year if available, otherwise select first available year
  if (availableYears.value.includes(props.annoRiferimento)) {
    selectedYears.value = [props.annoRiferimento]
  } else if (availableYears.value.length > 0) {
    selectedYears.value = [availableYears.value[0]]
  } else {
    selectedYears.value = []
  }
}

// All'apertura si riparte dai dati del socio (il fuoco va su Salva: BaseModal cerca
// data-autofocus). `immediate`: dalla pagina Soci la finestra nasce gia' aperta, e senza
// restavano 10 euro fissi e nessun anno. Sta dopo resetForm perche' lo chiama subito.
watch(
  () => props.show,
  (show) => {
    if (!show) return
    // Subito, non dopo la lettura dei dati: senza anni "Salva" e' spento e la finestra
    // si aprirebbe senza il fuoco (Esc non la chiude)
    selectedYears.value = [...props.yearsToPay]
    resetForm()
  },
  { immediate: true },
)

const closeModal = () => {
  if (!isSubmitting.value) {
    emit('close')
  }
}

const handleSubmit = () => {
  if (isSubmitting.value || selectedYears.value.length === 0) return
  // Pass all details to the parent to handle the save logic
  emit('payments-saved', {
    details: { ...paymentDetails },
    years: selectedYears.value,
    socioId: props.socioId,
  })
  // The parent component will be responsible for closing the modal on success
}
</script>

<style scoped>
.modulo-pagamento {
  display: flex;
  flex-direction: column;
  gap: var(--space-12);
}

.campo {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.campo__nota {
  margin: 0;
  font-size: var(--font-size-caption);
  color: var(--text-secondary);
}

.campo label,
.anni legend {
  font-size: var(--font-size-label);
  font-weight: 600;
  color: var(--text-primary);
}

.anni {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  border: none;
}

.anni legend {
  margin-bottom: var(--space-4);
}

.anni__riga {
  display: flex;
  align-items: center;
  gap: var(--space-8);
  padding: var(--space-4) var(--space-8);
  border-radius: var(--radius-control);
}

.anni__riga:hover {
  background-color: var(--state-hover);
}

.anni__riga input[type='checkbox'] {
  width: auto;
  accent-color: var(--accent-default);
  box-shadow: none;
}

.anni__riga label {
  display: flex;
  flex: 1;
  align-items: baseline;
  gap: var(--space-8);
  cursor: pointer;
  font-variant-numeric: tabular-nums;
}

.anni__nota {
  font-size: var(--font-size-caption);
  color: var(--text-secondary);
}
</style>
