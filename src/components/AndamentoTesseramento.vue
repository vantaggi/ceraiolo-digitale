<template>
  <section class="andamento" aria-labelledby="andamento-titolo">
    <header class="andamento__header">
      <h2 id="andamento-titolo" class="andamento__titolo">
        <button
          type="button"
          class="andamento__toggle"
          :aria-expanded="aperto"
          aria-controls="andamento-corpo"
          @click="cambiaAperto"
        >
          <AppIcon name="espandi" class="andamento__chevron" :class="{ 'is-aperto': aperto }" />
          Andamento del tesseramento
        </button>
      </h2>
      <div v-if="aperto && dati.serie.length" class="andamento__periodi" role="group" aria-label="Anni da mostrare">
        <button
          v-for="p in PERIODI"
          :key="p.label"
          type="button"
          class="andamento__periodo"
          :aria-pressed="quantiAnni === p.anni"
          @click="scegliPeriodo(p.anni)"
        >
          {{ p.label }}
        </button>
      </div>
    </header>

    <div v-show="aperto" id="andamento-corpo" class="andamento__corpo">
      <p v-if="loading" class="andamento__stato">
        <AppIcon name="caricamento" spin /> Calcolo dell'andamento...
      </p>
      <p v-else-if="error" class="andamento__stato andamento__stato--errore">
        <AppIcon name="errore" /> {{ error }}
      </p>
      <p v-else-if="!dati.ultimo" class="andamento__stato">
        Ancora nessun iscritto: il grafico compare dopo i primi pagamenti.
      </p>
      <template v-else>
        <!-- Scelta B (30/12/2026): una tabella degli anni al posto dei riquadri con la freccia
             e del grafico a due scale, vietati dalla Constitution. Numeri esatti, niente da
             leggere a occhio. Con molti anni la tabella scorre dentro il suo riquadro. -->
        <div class="andamento__scorre">
          <table class="andamento__tabella" aria-label="Iscritti, nuovi, rientri e non rinnovati per anno">
            <thead>
              <tr>
                <th scope="col" class="andamento__etichetta">Anno</th>
                <th v-for="s in dati.serie" :key="s.year" scope="col">
                  {{ s.year }}
                  <span v-if="s.year === annoCorrente" class="andamento__sotto">in corso</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in RIGHE" :key="r.campo" :class="{ 'andamento__riga--totale': r.campo === 'total' }">
                <th scope="row">{{ r.nome }}</th>
                <td v-for="s in dati.serie" :key="s.year">
                  {{ s[r.campo] ?? '—' }}
                  <span
                    v-if="r.campo === 'lostMembers' && s.year === annoCorrente"
                    class="andamento__sotto"
                    >per ora</span
                  >
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="andamento__nota">
          Iscritti: soci in regola nell'anno, minorenni esenti compresi. Rientri: tornano dopo almeno
          un anno fuori. Non rinnovati: iscritti l'anno prima ma non in questo.
          <template v-if="dati.ultimo.year === annoCorrente">
            Il {{ annoCorrente }} è in corso: i non rinnovati scendono man mano che si registrano i
            pagamenti.
          </template>
        </p>
      </template>
    </div>
  </section>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { getYearlyStats } from '@/services/db'
import { andamentoTesseramento } from '@/utils/statistiche'
import AppIcon from '@/components/base/AppIcon.vue'

// Riquadro della Home (prima era la pagina Statistiche). Si puo' chiudere: chi apre
// la Home per cercare un socio non deve scorrere la tabella ogni volta.
const CHIAVE_APERTO = 'home_andamento_aperto'
const CHIAVE_PERIODO = 'home_andamento_anni'
const PERIODI = [
  { label: '5 anni', anni: 5 },
  { label: '10 anni', anni: 10 },
  { label: 'Tutto', anni: null },
]
// Le righe della tabella, nell'ordine in cui si leggono
const RIGHE = [
  { campo: 'total', nome: 'Iscritti' },
  { campo: 'newMembers', nome: 'Nuovi' },
  { campo: 'returningMembers', nome: 'Rientri' },
  { campo: 'lostMembers', nome: 'Non rinnovati' },
]

const leggi = (chiave, predefinito) => {
  try {
    const valore = localStorage.getItem(chiave)
    return valore === null ? predefinito : JSON.parse(valore)
  } catch {
    return predefinito
  }
}
const scrivi = (chiave, valore) => {
  try {
    localStorage.setItem(chiave, JSON.stringify(valore))
  } catch {
    // solo una comodita': senza memoria il riquadro torna aperto su 5 anni
  }
}

const annoCorrente = new Date().getFullYear()
const loading = ref(true)
const error = ref(null)
const stats = ref([])
const aperto = ref(leggi(CHIAVE_APERTO, true) !== false)
const periodoSalvato = leggi(CHIAVE_PERIODO, 5)
const quantiAnni = ref(PERIODI.some((p) => p.anni === periodoSalvato) ? periodoSalvato : 5)

const cambiaAperto = () => {
  aperto.value = !aperto.value
  scrivi(CHIAVE_APERTO, aperto.value)
}
const scegliPeriodo = (anni) => {
  quantiAnni.value = anni
  scrivi(CHIAVE_PERIODO, anni)
}

const aggiorna = async () => {
  try {
    stats.value = await getYearlyStats(null, annoCorrente)
  } catch (e) {
    error.value = "Non sono riuscito a calcolare l'andamento."
    console.error(e)
  } finally {
    loading.value = false
  }
}

onMounted(aggiorna)
// Dopo un pagamento la Home lo ricalcola senza ricaricare la pagina
defineExpose({ aggiorna })

const dati = computed(() => andamentoTesseramento(stats.value, quantiAnni.value))
</script>

<style scoped>
.andamento {
  min-width: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-surface);
  padding: var(--space-16) var(--space-24);
}

.andamento__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-12);
}

.andamento__toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--space-8);
  padding: var(--space-4);
  margin: calc(-1 * var(--space-4));
  border: none;
  border-radius: var(--radius-control);
  background: none;
  box-shadow: none;
  color: inherit;
  font: inherit;
  text-align: left;
  white-space: normal;
  cursor: pointer;
}

.andamento__toggle:hover {
  color: var(--color-accent);
}

.andamento__chevron {
  color: var(--color-text-secondary);
  transform: rotate(-90deg);
  transition: transform 0.15s ease;
}

.andamento__chevron.is-aperto {
  transform: none;
}

.andamento__titolo {
  display: inline-flex;
  align-items: center;
  gap: var(--space-8);
  margin: 0;
  font-family: var(--font-family-heading);
  font-size: var(--font-size-section-heading);
  color: var(--color-text-primary);
}

.andamento__periodi {
  display: flex;
  gap: var(--space-4);
}

.andamento__periodo {
  padding: var(--space-4) var(--space-8);
  box-shadow: none;
  border: none;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--color-text-primary);
  font-size: var(--font-size-label);
  cursor: pointer;
}

.andamento__periodo:hover {
  border-bottom-color: var(--color-border-strong);
}

.andamento__periodo[aria-pressed='true'] {
  border-bottom-color: var(--color-accent);
  color: var(--color-accent);
  font-weight: 600;
}

.andamento__corpo {
  margin-top: var(--space-16);
}

.andamento__stato {
  display: flex;
  align-items: center;
  gap: var(--space-8);
  margin: 0;
  color: var(--color-text-secondary);
}

.andamento__stato--errore {
  color: var(--color-danger);
}

.andamento__scorre {
  overflow-x: auto;
}

.andamento__tabella {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-primary);
}

.andamento__tabella th,
.andamento__tabella td {
  padding: var(--space-12) var(--space-16);
  border-bottom: 1px solid var(--color-border);
  text-align: right;
  vertical-align: bottom;
  white-space: nowrap;
}

.andamento__tabella tbody th,
.andamento__tabella tbody td {
  vertical-align: top;
}

.andamento__tabella thead th {
  padding-top: var(--space-8);
  padding-bottom: var(--space-8);
  font-size: var(--font-size-label);
  font-weight: 600;
}

.andamento__tabella th[scope='row'],
.andamento__tabella .andamento__etichetta {
  position: sticky;
  left: 0;
  background: var(--color-surface);
  text-align: left;
  font-weight: 400;
}

.andamento__tabella .andamento__etichetta {
  color: var(--color-text-secondary);
  font-weight: 600;
}

.andamento__tabella tbody tr:last-child th,
.andamento__tabella tbody tr:last-child td {
  border-bottom: none;
}

.andamento__riga--totale th,
.andamento__riga--totale td {
  font-weight: 600;
}

.andamento__tabella .andamento__riga--totale th[scope='row'] {
  font-weight: 600;
}

.andamento__sotto {
  display: block;
  font-size: var(--font-size-caption);
  font-weight: 400;
  color: var(--color-text-secondary);
}

.andamento__nota {
  margin: var(--space-12) 0 0;
  font-size: var(--font-size-caption);
  color: var(--color-text-secondary);
}

@media (prefers-reduced-motion: reduce) {
  .andamento__chevron {
    transition: none;
  }
}
</style>
