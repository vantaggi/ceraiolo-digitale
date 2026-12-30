import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

// Tema dell'app (Constitution, Color): tre scelte, Automatico, Chiaro, Scuro.
// Automatico segue il tema di Windows anche mentre l'app e' aperta, ed e' quello di partenza.
// La scelta sta in localStorage 'tema'. La vecchia chiave 'theme' valeva 'light' anche per chi
// non aveva mai scelto (la scriveva l'app all'avvio): conta solo 'dark', che era un clic vero.
export const SCELTE_TEMA = ['automatico', 'chiaro', 'scuro']
const CHIAVE = 'tema'

function sceltaSalvata(storage) {
  const salvata = storage.getItem(CHIAVE)
  if (SCELTE_TEMA.includes(salvata)) return salvata
  return storage.getItem('theme') === 'dark' ? 'scuro' : 'automatico'
}

export const useThemeStore = defineStore('theme', () => {
  const storage = window.localStorage
  const sistemaScuro = window.matchMedia?.('(prefers-color-scheme: dark)')

  const scelta = ref(sceltaSalvata(storage))
  const windowsScuro = ref(Boolean(sistemaScuro?.matches))

  // Il tema in uso: 'light' o 'dark', come data-theme su <html>.
  const currentTheme = computed(() => {
    if (scelta.value === 'scuro') return 'dark'
    if (scelta.value === 'chiaro') return 'light'
    return windowsScuro.value ? 'dark' : 'light'
  })

  const applica = () => document.documentElement.setAttribute('data-theme', currentTheme.value)

  const scegliTema = (nuova) => {
    if (!SCELTE_TEMA.includes(nuova)) return
    scelta.value = nuova
    storage.setItem(CHIAVE, nuova)
    storage.removeItem('theme')
    applica()
  }

  sistemaScuro?.addEventListener?.('change', (e) => {
    windowsScuro.value = e.matches
    applica()
  })

  applica()

  return { scelta, currentTheme, scegliTema }
})
