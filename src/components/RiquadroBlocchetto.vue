<template>
  <section class="blocchetto" aria-labelledby="blocchetto-titolo">
    <h2 id="blocchetto-titolo" class="blocchetto__titolo">
      Blocchetto {{ numero }}
      <template v-if="intervallo"> · ricevute {{ intervallo.da }}–{{ intervallo.a }}</template>
    </h2>

    <ol v-if="caselle.length > 0" class="caselle" aria-label="Ricevute del blocchetto">
      <li v-for="c in caselle" :key="c.numero">
        <button
          type="button"
          class="casella"
          :class="{
            'casella--registrata': c.registrata,
            'casella--appena': appenaRegistrate.has(c.numero),
          }"
          :aria-current="c.numero === ricevutaCorrente ? 'true' : undefined"
          :aria-label="etichettaCasella(c)"
          :disabled="disabilitato"
          @click="emit('vai', c.numero)"
        >
          <span class="casella__numero">{{ c.numero }}</span>
          <span v-if="c.numero === ricevutaCorrente" class="casella__testo">adesso</span>
          <span v-else-if="c.registrata" class="casella__testo casella__testo--nome">{{ c.etichetta }}</span>
        </button>
      </li>
    </ol>

    <p v-if="ricevutaFuori" class="blocchetto__nota blocchetto__nota--attenzione" role="status">
      <AppIcon name="attenzione" />
      La ricevuta {{ ricevutaCorrente }} non è del blocchetto {{ numero }}: controlla i due numeri.
    </p>

    <p v-if="errore" class="blocchetto__nota blocchetto__nota--errore" role="alert">
      <AppIcon name="errore" /> {{ errore }}
    </p>
    <p v-else-if="!riepilogo" class="blocchetto__nota">
      <AppIcon name="caricamento" :spin="true" /> Carico le ricevute del blocchetto...
    </p>
    <p v-else-if="riepilogo.ricevute === 0" class="blocchetto__nota">
      Nessuna ricevuta ancora inserita in questo blocchetto.
    </p>
    <template v-else>
      <p class="blocchetto__conti">
        <template v-if="intervallo">
          {{ riepilogo.ricevute - riepilogo.fuori.length }} su
          {{ intervallo.a - intervallo.da + 1 }} registrate
        </template>
        <template v-else>
          {{ riepilogo.ricevute }} registrate (dalla {{ riepilogo.prima }} alla
          {{ riepilogo.ultima }})
        </template>
        · {{ riepilogo.soci }} {{ riepilogo.soci === 1 ? 'socio' : 'soci' }} ·
        <span class="blocchetto__importo">€ {{ euro(riepilogo.incassato) }}</span>
      </p>

      <div v-if="riepilogo.mancanti.length > 0" class="blocchetto__mancanti">
        <p class="blocchetto__nota">
          {{
            riepilogo.mancanti.length === 1
              ? 'Saltata 1 ricevuta'
              : `Saltate ${riepilogo.mancanti.length} ricevute`
          }}
          prima dell'ultima inserita:
        </p>
        <ul class="blocchetto__elenco">
          <li v-for="r in mancantiVisibili" :key="r">
            <button
              type="button"
              class="blocchetto__ricevuta"
              :aria-current="r === ricevutaCorrente ? 'true' : undefined"
              :aria-label="`Vai alla ricevuta ${r}`"
              :disabled="disabilitato"
              @click="emit('vai', r)"
            >
              {{ r }}
            </button>
          </li>
        </ul>
        <p v-if="altreMancanti > 0" class="blocchetto__nota">e altre {{ altreMancanti }}</p>
      </div>
      <p v-else class="blocchetto__nota blocchetto__nota--ok">
        <AppIcon name="ok" /> Nessun buco nella numerazione.
      </p>

      <p v-if="riepilogo.daInserire" class="blocchetto__nota">
        <template v-if="riepilogo.daInserire.da === riepilogo.daInserire.a">
          Da inserire: la {{ riepilogo.daInserire.da }}.
        </template>
        <template v-else>
          Da inserire: dalla {{ riepilogo.daInserire.da }} alla {{ riepilogo.daInserire.a }}.
        </template>
      </p>
      <p v-else-if="intervallo" class="blocchetto__nota blocchetto__nota--ok">
        <AppIcon name="ok" /> Blocchetto arrivato all'ultima ricevuta.
      </p>

      <p v-if="riepilogo.fuori.length > 0" class="blocchetto__nota blocchetto__nota--attenzione">
        <AppIcon name="attenzione" />
        {{ riepilogo.fuori.length === 1 ? 'Una ricevuta registrata' : `${riepilogo.fuori.length} ricevute registrate` }}
        con questo blocchetto {{ riepilogo.fuori.length === 1 ? 'ha' : 'hanno' }} un numero fuori dal
        blocchetto: {{ fuoriVisibili }}.
      </p>
      <p v-if="riepilogo.senzaRicevuta > 0" class="blocchetto__nota">
        {{ riepilogo.senzaRicevuta }}
        {{ riepilogo.senzaRicevuta === 1 ? 'pagamento' : 'pagamenti' }} senza numero di ricevuta.
      </p>
    </template>

    <div class="blocchetto__azioni">
      <BaseButton
        v-if="riprendiDa !== null && riprendiDa !== ricevutaCorrente"
        variant="ghost"
        :disabled="disabilitato"
        @click="emit('vai', riprendiDa)"
      >
        <AppIcon name="successivo" /> Riprendi dalla ricevuta {{ riprendiDa }}
      </BaseButton>
      <BaseButton :disabled="disabilitato" @click="emit('successivo')">
        <AppIcon name="blocchetto" /> Passa al blocchetto {{ numero + 1 }}
      </BaseButton>
    </div>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import AppIcon from '@/components/base/AppIcon.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import { ricevutaDaCuiRiprendere } from '@/utils/blocchetto'
import { euro } from '@/utils/registrazione'

// Il blocchetto che si sta ricopiando: cosa e' gia' inserito, i buchi nella
// numerazione (con un clic si va alla ricevuta), cosa resta da inserire, i numeri
// fuori dal blocchetto e il passaggio al blocchetto dopo.
const MOSTRATE = 30

const props = defineProps({
  numero: { type: Number, required: true },
  riepilogo: { type: Object, default: null },
  caselle: { type: Array, default: () => [] },
  errore: { type: String, default: '' },
  ricevutaCorrente: { type: Number, default: null },
  disabilitato: { type: Boolean, default: false },
})
const emit = defineEmits(['vai', 'successivo'])

const intervallo = computed(() => props.riepilogo?.intervallo ?? null)
const ricevutaFuori = computed(
  () =>
    intervallo.value !== null &&
    props.ricevutaCorrente !== null &&
    (props.ricevutaCorrente < intervallo.value.da || props.ricevutaCorrente > intervallo.value.a),
)
const riprendiDa = computed(() => (props.riepilogo ? ricevutaDaCuiRiprendere(props.riepilogo) : null))
const fuoriVisibili = computed(() => {
  const fuori = props.riepilogo.fuori
  return fuori.slice(0, 10).join(', ') + (fuori.length > 10 ? ` e altre ${fuori.length - 10}` : '')
})
const mancantiVisibili = computed(() => props.riepilogo.mancanti.slice(0, MOSTRATE))
// Il gesto dell'app (scelta 6A): la casella appena registrata si riempie. Solo se nello stesso
// blocchetto la ricevuta prima non era registrata; cambiando blocchetto non si anima niente.
const appenaRegistrate = ref(new Set())
watch(
  () => props.caselle,
  (nuove, vecchie = []) => {
    const prima = new Map(vecchie.map((c) => [c.numero, c.registrata]))
    const stessoBlocchetto = nuove.length > 0 && prima.has(nuove[0].numero)
    appenaRegistrate.value = new Set(
      stessoBlocchetto ? nuove.filter((c) => c.registrata && prima.get(c.numero) === false).map((c) => c.numero) : [],
    )
  },
)

const etichettaCasella = (c) => {
  const stato = c.registrata ? c.etichetta || 'registrata' : 'da registrare'
  return `Ricevuta ${c.numero}, ${stato}${c.numero === props.ricevutaCorrente ? ', quella di adesso' : ''}`
}

const altreMancanti = computed(() => Math.max(0, props.riepilogo.mancanti.length - MOSTRATE))
</script>

<style scoped>
.blocchetto {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
  padding: var(--space-12) var(--space-16);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-surface);
}

.blocchetto__titolo {
  margin: 0;
  font-family: var(--font-family-body);
  font-size: var(--font-size-body);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.blocchetto__importo {
  white-space: nowrap;
}

.blocchetto__conti {
  margin: 0;
  font-size: var(--font-size-label);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.blocchetto__nota {
  display: flex;
  align-items: center;
  gap: var(--space-8);
  margin: 0;
  font-size: var(--font-size-label);
  color: var(--color-text-secondary);
}

.blocchetto__nota--ok {
  color: var(--color-success);
}

.blocchetto__nota--errore {
  color: var(--color-danger);
}

.blocchetto__nota--attenzione {
  color: var(--color-text-primary);
  padding: var(--space-8) var(--space-12);
  border-left: 3px solid var(--color-warning);
  background: var(--color-surface-hover);
}

.blocchetto__mancanti {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
}

.blocchetto__elenco {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
  margin: 0;
  padding: 0;
  list-style: none;
}

.blocchetto__ricevuta {
  min-width: 2.5rem;
  min-height: 2rem;
  padding: var(--space-4) var(--space-8);
  border: 1px solid var(--color-warning);
  border-radius: var(--radius-control);
  background: none;
  box-shadow: none;
  color: var(--color-text-primary);
  font-size: var(--font-size-label);
  font-weight: 600;
}

.blocchetto__ricevuta:hover:not(:disabled) {
  background: var(--color-surface-hover);
}

.blocchetto__ricevuta[aria-current='true'] {
  background: var(--color-warning);
  color: var(--color-text-inverse);
}

.caselle {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--space-64), 1fr));
  grid-auto-rows: 1fr;
  gap: var(--space-8);
  margin: 0;
  padding: 0;
  list-style: none;
}

.casella {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
  width: 100%;
  height: 100%;
  padding: var(--space-4) var(--space-8);
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-control);
  background: transparent;
  box-shadow: none;
  color: var(--text-secondary);
  font-size: var(--font-size-caption);
  font-variant-numeric: tabular-nums;
}

.casella:hover:not(:disabled) {
  border-color: var(--accent-default);
}

.casella--registrata {
  border-style: solid;
  border-color: var(--border-subtle);
  background: var(--state-hover);
}

.casella[aria-current='true'] {
  border: 2px solid var(--accent-default);
  background: var(--background-surface);
}

.casella[aria-current='true'] .casella__numero {
  color: var(--accent-default);
  font-weight: 600;
}

.casella__testo {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-label);
}

.casella__testo--nome {
  color: var(--text-primary);
  font-weight: 600;
}

.casella--appena {
  animation: casella-si-riempie var(--duration-base) var(--ease-standard);
}

@keyframes casella-si-riempie {
  from {
    background: transparent;
  }
}

@media (prefers-reduced-motion: reduce) {
  .casella--appena {
    animation: none;
  }
}

.blocchetto__azioni {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-8);
}
</style>
