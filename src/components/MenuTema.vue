<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useThemeStore } from '@/stores/theme'
import AppIcon from '@/components/base/AppIcon.vue'

// Scelta del tema dal pulsante della testata (scelta 1A, 30 dicembre 2026).
// Menu con tre voci; tastiera: frecce, Home/Fine, Esc chiude e torna al pulsante.
const theme = useThemeStore()

const VOCI = [
  {
    valore: 'automatico',
    nome: 'Automatico',
    dettaglio: 'Come Windows: chiaro o scuro, come il resto del computer',
    icona: 'tema-automatico',
  },
  { valore: 'chiaro', nome: 'Chiaro', icona: 'tema-chiaro' },
  { valore: 'scuro', nome: 'Scuro', icona: 'tema-scuro' },
]

const aperto = ref(false)
const radice = ref(null)
const pulsante = ref(null)
const voci = ref([])

const voceScelta = computed(() => VOCI.find((v) => v.valore === theme.scelta) ?? VOCI[0])
const etichetta = computed(() => `Tema: ${voceScelta.value.nome}`)

const focusVoce = (i) => voci.value[(i + VOCI.length) % VOCI.length]?.focus()

const apri = async () => {
  aperto.value = true
  await nextTick()
  focusVoce(VOCI.indexOf(voceScelta.value))
}
const chiudi = (tornaAlPulsante = true) => {
  aperto.value = false
  if (tornaAlPulsante) pulsante.value?.focus()
}
const alterna = () => (aperto.value ? chiudi() : apri())

const scegli = (valore) => {
  theme.scegliTema(valore)
  chiudi()
}

const tastiMenu = (e) => {
  const i = voci.value.indexOf(document.activeElement)
  if (e.key === 'ArrowDown') focusVoce(i + 1)
  else if (e.key === 'ArrowUp') focusVoce(i - 1)
  else if (e.key === 'Home') focusVoce(0)
  else if (e.key === 'End') focusVoce(VOCI.length - 1)
  else if (e.key === 'Escape') chiudi()
  else if (e.key === 'Tab') return chiudi(false)
  else return
  e.preventDefault()
}

const clicFuori = (e) => {
  if (radice.value && !radice.value.contains(e.target)) chiudi(false)
}
watch(aperto, (si) => {
  if (si) document.addEventListener('pointerdown', clicFuori)
  else document.removeEventListener('pointerdown', clicFuori)
})
onBeforeUnmount(() => document.removeEventListener('pointerdown', clicFuori))
</script>

<template>
  <div ref="radice" class="menu-tema">
    <button
      ref="pulsante"
      type="button"
      class="theme-toggle"
      :class="{ 'theme-toggle--aperto': aperto }"
      aria-haspopup="menu"
      :aria-expanded="aperto ? 'true' : 'false'"
      :aria-label="etichetta"
      :title="etichetta"
      @click="alterna"
    >
      <AppIcon :name="voceScelta.icona" />
    </button>
    <Transition name="menu-tema">
      <div v-if="aperto" class="menu-tema__pannello" role="menu" aria-label="Tema" @keydown="tastiMenu">
        <p class="menu-tema__titolo" aria-hidden="true">Tema</p>
        <button
          v-for="voce in VOCI"
          :key="voce.valore"
          ref="voci"
          type="button"
          role="menuitemradio"
          class="menu-tema__voce"
          :aria-checked="theme.scelta === voce.valore ? 'true' : 'false'"
          tabindex="-1"
          @click="scegli(voce.valore)"
        >
          <span class="menu-tema__testo">
            <span class="menu-tema__nome">{{ voce.nome }}</span>
            <span v-if="voce.dettaglio" class="menu-tema__dettaglio">{{ voce.dettaglio }}</span>
          </span>
          <AppIcon v-if="theme.scelta === voce.valore" name="conferma" class="menu-tema__spunta" />
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.menu-tema {
  position: relative;
}

.theme-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: var(--space-8);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-full);
  background: transparent;
  box-shadow: none;
  color: var(--text-primary);
  transition: border-color var(--duration-fast) var(--ease-standard);
}

.theme-toggle:hover {
  background-color: var(--state-hover);
  border-color: var(--accent-default);
}

.theme-toggle--aperto {
  border-color: var(--accent-default);
}

.menu-tema__pannello {
  position: absolute;
  top: calc(100% + var(--space-8));
  right: 0;
  z-index: var(--z-overlay);
  width: max-content;
  padding: var(--space-8) 0;
  background-color: var(--background-elevated);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-overlay);
  box-shadow: var(--shadow-overlay);
}

.menu-tema__titolo {
  margin: 0;
  padding: var(--space-8) var(--space-16);
  font-size: var(--font-size-label);
  font-weight: 600;
  color: var(--text-secondary);
}

.menu-tema__voce {
  display: flex;
  align-items: center;
  gap: var(--space-12);
  width: 100%;
  padding: var(--space-12) var(--space-16);
  border: 0;
  border-top: 1px solid var(--border-subtle);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  color: var(--text-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.menu-tema__voce:hover {
  background-color: var(--state-hover);
}

.menu-tema__voce[aria-checked='true'] .menu-tema__nome {
  font-weight: 600;
}

.menu-tema__testo {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-4);
}

.menu-tema__dettaglio {
  font-size: var(--font-size-caption);
  color: var(--text-secondary);
}

.menu-tema__spunta {
  color: var(--accent-default);
}

.menu-tema-enter-active,
.menu-tema-leave-active {
  transition: opacity var(--duration-base) var(--ease-standard);
}
.menu-tema-enter-from,
.menu-tema-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .menu-tema-enter-active,
  .menu-tema-leave-active {
    transition: none;
  }
}
</style>
