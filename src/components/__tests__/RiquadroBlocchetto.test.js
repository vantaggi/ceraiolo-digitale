import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import RiquadroBlocchetto from '../RiquadroBlocchetto.vue'

// Scelta 6A: dopo Invio la casella della ricevuta si riempie col cognome e il riquadro
// rosso passa alla ricevuta dopo. Solo quella appena registrata si anima.
const casella = (numero, etichetta = '') => ({ numero, registrata: !!etichetta, etichetta })
const prima = [casella(301, 'Fabbri'), casella(302), casella(303)]
const dopo = [casella(301, 'Fabbri'), casella(302, 'Conti'), casella(303)]

const monta = (caselle, ricevutaCorrente) =>
  mount(RiquadroBlocchetto, { props: { numero: 31, riepilogo: null, caselle, ricevutaCorrente } })

describe('RiquadroBlocchetto: caselle', () => {
  it('mostra numero e cognome, e "adesso" sulla ricevuta in corso', () => {
    const w = monta(prima, 302)
    const celle = w.findAll('.casella')
    expect(celle.map((c) => c.text())).toEqual(['301Fabbri', '302adesso', '303'])
    expect(celle[1].attributes('aria-current')).toBe('true')
    expect(celle[1].attributes('aria-label')).toBe('Ricevuta 302, da registrare, quella di adesso')
  })

  it('dopo la registrazione si anima solo la casella appena riempita', async () => {
    const w = monta(prima, 302)
    expect(w.findAll('.casella--appena')).toHaveLength(0)
    await w.setProps({ caselle: dopo, ricevutaCorrente: 303 })
    const appena = w.findAll('.casella--appena')
    expect(appena).toHaveLength(1)
    expect(appena[0].text()).toBe('302Conti')
  })

  it('cambiando blocchetto non si anima niente', async () => {
    const w = monta(prima, 302)
    await w.setProps({ caselle: [casella(311, 'Leoni'), casella(312)] })
    expect(w.findAll('.casella--appena')).toHaveLength(0)
  })

  it('il clic su una casella porta a quella ricevuta', async () => {
    const w = monta(prima, 302)
    await w.findAll('.casella')[2].trigger('click')
    expect(w.emitted('vai')).toEqual([[303]])
  })
})
