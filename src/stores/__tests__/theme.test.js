import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useThemeStore } from '../theme'

// Constitution, Color: Automatico / Chiaro / Scuro, si parte da Automatico che segue Windows.

let ascoltatori
let windowsScuro
const tema = () => document.documentElement.getAttribute('data-theme')

beforeEach(() => {
  localStorage.clear()
  ascoltatori = []
  windowsScuro = false
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return windowsScuro
    },
    addEventListener: (_tipo, fn) => ascoltatori.push(fn),
  }))
  setActivePinia(createPinia())
})
afterEach(() => vi.unstubAllGlobals())

const cambiaWindows = (scuro) => {
  windowsScuro = scuro
  ascoltatori.forEach((fn) => fn({ matches: scuro }))
}

describe('tema', () => {
  it('alla prima apertura vale Automatico e segue Windows', () => {
    windowsScuro = true
    const store = useThemeStore()
    expect(store.scelta).toBe('automatico')
    expect(tema()).toBe('dark')
  })

  it('in Automatico cambia da solo se Windows cambia mentre l app e aperta', () => {
    const store = useThemeStore()
    expect(tema()).toBe('light')
    cambiaWindows(true)
    expect(store.currentTheme).toBe('dark')
    expect(tema()).toBe('dark')
  })

  it('Chiaro e Scuro restano fissi anche se Windows cambia, e si ricordano', () => {
    const store = useThemeStore()
    store.scegliTema('scuro')
    cambiaWindows(false)
    expect(tema()).toBe('dark')
    expect(localStorage.getItem('tema')).toBe('scuro')

    setActivePinia(createPinia())
    expect(useThemeStore().scelta).toBe('scuro')
  })

  it('la vecchia chiave theme=light, scritta dall app a ogni avvio, non e una scelta', () => {
    localStorage.setItem('theme', 'light')
    windowsScuro = true
    expect(useThemeStore().scelta).toBe('automatico')
    expect(tema()).toBe('dark')
  })

  it('la vecchia chiave theme=dark era un clic vero: diventa Scuro', () => {
    localStorage.setItem('theme', 'dark')
    expect(useThemeStore().scelta).toBe('scuro')
  })
})
