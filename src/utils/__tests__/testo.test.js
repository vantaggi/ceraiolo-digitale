import { describe, it, expect } from 'vitest'
import { confrontaNomi, nomeCompleto } from '../testo'

const s = (cognome, nome) => ({ cognome, nome })

describe('ordine alfabetico dei soci', () => {
  it('prima il cognome intero, poi il nome', () => {
    const elenco = [s('Rossini', 'Anna'), s('Rossi', 'Zeno'), s('Rossi', 'Ada')]
    expect(elenco.sort(confrontaNomi).map(nomeCompleto)).toEqual([
      'Rossi Ada',
      'Rossi Zeno',
      'Rossini Anna',
    ])
  })

  it('maiuscole e accenti non spostano, un dato che manca non ferma', () => {
    const elenco = [s('ROSSI', 'Ugo'), s(null, 'Mario'), s('Rossi', 'Nicolò'), s('Bù', null)]
    expect(elenco.sort(confrontaNomi).map(nomeCompleto)).toEqual([
      'Mario',
      'Bù',
      'Rossi Nicolò',
      'ROSSI Ugo',
    ])
  })
})
