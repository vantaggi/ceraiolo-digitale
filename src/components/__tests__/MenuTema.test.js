import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import MenuTema from '../MenuTema.vue'
import { useThemeStore } from '@/stores/theme'

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {} }))
  setActivePinia(createPinia())
})
afterEach(() => vi.unstubAllGlobals())

const monta = () => mount(MenuTema, { attachTo: document.body })

describe('MenuTema', () => {
  it('il pulsante dice la scelta e apre il menu con le tre voci, Automatico spuntata', async () => {
    const w = monta()
    const pulsante = w.get('button.theme-toggle')
    expect(pulsante.attributes('aria-label')).toBe('Tema: Automatico')
    await pulsante.trigger('click')
    const voci = w.findAll('[role="menuitemradio"]')
    expect(voci.map((v) => v.find('.menu-tema__nome').text())).toEqual(['Automatico', 'Chiaro', 'Scuro'])
    expect(voci.map((v) => v.attributes('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(document.activeElement).toBe(voci[0].element)
    w.unmount()
  })

  it('scegliere Scuro cambia il tema, chiude il menu e torna al pulsante', async () => {
    const w = monta()
    await w.get('button.theme-toggle').trigger('click')
    await w.findAll('[role="menuitemradio"]')[2].trigger('click')
    expect(useThemeStore().scelta).toBe('scuro')
    expect(w.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(w.get('button.theme-toggle').element)
    expect(w.get('button.theme-toggle').attributes('aria-label')).toBe('Tema: Scuro')
    w.unmount()
  })

  it('da tastiera: freccia giu passa alla voce dopo, Esc chiude', async () => {
    const w = monta()
    await w.get('button.theme-toggle').trigger('click')
    const menu = w.get('[role="menu"]')
    await menu.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement.textContent).toContain('Chiaro')
    await menu.trigger('keydown', { key: 'Escape' })
    expect(w.find('[role="menu"]').exists()).toBe(false)
    expect(w.get('button.theme-toggle').attributes('aria-expanded')).toBe('false')
    w.unmount()
  })
})
