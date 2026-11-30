import { describe, it, expect, vi } from 'vitest'
import { creaPDFTessere, ordinePerTaglioAPila } from '../tessere'
import { generateAllCardsPDF } from '../export'

vi.mock('../db', () => ({ getSetting: vi.fn(), db: {}, updateSetting: vi.fn() }))
// Il PDF vero e' provato in tessere.test.js: qui conta in che ordine arrivano le pagine
vi.mock('../tessere', async (importOriginal) => ({
  ...(await importOriginal()),
  caricaModelloTessera: vi.fn(async () => ({ tipo: 'immagine', dati: '' })),
  creaPDFTessere: vi.fn(async () => new Uint8Array()),
}))

/**
 * Quello che fa la tipografia: mette le pagine sui fogli di fila, impila i fogli
 * (il foglio 1 in cima) e taglia. Ogni posizione del foglio e' una pila; le pile si
 * rimettono insieme dalla posizione 1 all'ultima.
 */
function tagliaEImpila(pagine, perFoglio) {
  const pile = Array.from({ length: perFoglio }, () => [])
  pagine.forEach((pagina, i) => pile[i % perFoglio].push(pagina))
  return pile
}

const elenco = (n) => Array.from({ length: n }, (_, i) => `Socio${String(i + 1).padStart(4, '0')}`)

describe('ordine per il taglio a pila', () => {
  it('6 per foglio, 12 tessere: ogni pila ha due tessere consecutive', () => {
    const pagine = ordinePerTaglioAPila(elenco(12), 6)
    // foglio 1: le prime tessere di ogni pila; foglio 2: le seconde
    expect(pagine.map((s) => Number(s.slice(5)))).toEqual([1, 3, 5, 7, 9, 11, 2, 4, 6, 8, 10, 12])
  })

  it("l'ultimo foglio incompleto non lascia buchi: le prime pile hanno una tessera in piu'", () => {
    // 7 tessere, 3 per foglio: 3 fogli, l'ultimo con una sola tessera
    const pagine = ordinePerTaglioAPila(elenco(7), 3)
    expect(pagine).toHaveLength(7)
    expect(tagliaEImpila(pagine, 3).map((pila) => pila.map((s) => Number(s.slice(5))))).toEqual([
      [1, 2, 3],
      [4, 5],
      [6, 7],
    ])
  })

  it('per ogni numero di tessere e di posti sul foglio, le pile rimesse in fila ridanno l elenco', () => {
    for (let totale = 0; totale <= 60; totale++) {
      for (let perFoglio = 2; perFoglio <= 12; perFoglio++) {
        const originale = elenco(totale)
        const pagine = ordinePerTaglioAPila(originale, perFoglio)
        expect(pagine).toHaveLength(totale)
        expect(tagliaEImpila(pagine, perFoglio).flat()).toEqual(originale)
      }
    }
  })

  it("1500 soci, 6 per foglio: ogni pila e' un tratto dell'elenco in ordine", () => {
    const originale = elenco(1500)
    const pile = tagliaEImpila(ordinePerTaglioAPila(originale, 6), 6)
    expect(pile.map((p) => p.length)).toEqual([250, 250, 250, 250, 250, 250])
    expect(pile.flat()).toEqual(originale)
  })

  it('0, 1, un valore non valido o piu posti che tessere: ordine semplice', () => {
    const originale = elenco(5)
    for (const perFoglio of [0, 1, -3, NaN, undefined, '', 5, 8]) {
      expect(ordinePerTaglioAPila(originale, perFoglio)).toEqual(originale)
    }
  })

  it("non cambia l'elenco ricevuto", () => {
    const originale = elenco(10)
    const copia = [...originale]
    ordinePerTaglioAPila(originale, 4)
    expect(originale).toEqual(copia)
  })
})

describe('Genera tessere con le tessere per foglio', () => {
  const soci = ['Verdi', 'Bianchi', 'Neri', 'Rossi', 'Gialli'].map((cognome) => ({
    cognome,
    nome: 'Nome',
  }))
  const cognomiDellePagine = () => creaPDFTessere.mock.lastCall[0].map((s) => s.cognome)

  it('senza tessere per foglio le pagine sono in ordine di cognome', async () => {
    const [risultato] = await generateAllCardsPDF(soci, 2027)
    expect(cognomiDellePagine()).toEqual(['Bianchi', 'Gialli', 'Neri', 'Rossi', 'Verdi'])
    expect(risultato.filename).not.toContain('impilati')
  })

  it('con 2 per foglio le pagine sono nell ordine per il taglio a pila', async () => {
    const [risultato] = await generateAllCardsPDF(soci, 2027, () => {}, 2)
    // pila 1: Bianchi, Gialli, Neri; pila 2: Rossi, Verdi
    expect(cognomiDellePagine()).toEqual(['Bianchi', 'Rossi', 'Gialli', 'Verdi', 'Neri'])
    expect(risultato.count).toBe(5)
    // Chi apre il file (in segreteria o in tipografia) vede che l'ordine e' voluto
    expect(risultato.filename).toMatch(/_fogli_impilati_2_per_foglio\.pdf$/)
  })
})
