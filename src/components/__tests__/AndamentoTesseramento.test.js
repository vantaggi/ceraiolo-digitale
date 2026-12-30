import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const anno = new Date().getFullYear()
vi.mock('@/services/db', () => ({
  getYearlyStats: vi.fn(async () => [
    { year: anno - 2, total: 40, newMembers: 40, returningMembers: 0, lostMembers: 0 },
    { year: anno - 1, total: 45, newMembers: 7, returningMembers: 1, lostMembers: 3 },
    { year: anno, total: 42, newMembers: 2, returningMembers: 4, lostMembers: 9 },
  ]),
}))

import AndamentoTesseramento from '../AndamentoTesseramento.vue'

describe('AndamentoTesseramento', () => {
  beforeEach(() => localStorage.clear())

  it('mostra una tabella degli anni, non riquadri o grafici', async () => {
    const wrapper = mount(AndamentoTesseramento)
    await flushPromises()

    const intestazioni = wrapper.findAll('thead th').map((th) => th.text())
    expect(intestazioni).toEqual(['Anno', `${anno - 2}`, `${anno - 1}`, `${anno} in corso`])

    const righe = wrapper.findAll('tbody tr').map((tr) => tr.findAll('th, td').map((c) => c.text()))
    expect(righe).toEqual([
      ['Iscritti', '40', '45', '42'],
      // il primo anno della storia non dice quanti sono nuovi
      ['Nuovi', '—', '7', '2'],
      ['Rientri', '0', '1', '4'],
      ['Non rinnovati', '0', '3', '9 per ora'],
    ])

    expect(wrapper.find('canvas').exists()).toBe(false)
    expect(wrapper.find('dl').exists()).toBe(false)
    expect(wrapper.text()).toContain(`Il ${anno} è in corso`)
  })
})
