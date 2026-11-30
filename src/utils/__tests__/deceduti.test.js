import { describe, it, expect } from 'vitest'
import { datiDaSalvare, isDeceduto, senzaDeceduti } from '../socio'
import { elencoRecupero } from '../recupero'
import { elencoAventiDiritto } from '../aventiDiritto'
import { sociPerTessere } from '../sociPerTessere'
import { propostaRegistrazione } from '../registrazione'

// Soci inventati: stessi pagamenti, uno segnato come deceduto
const vivo = {
  id: 1,
  cognome: 'Rossi',
  nome: 'Mario',
  data_nascita: '1970-01-01',
  data_prima_iscrizione: 2020,
  gruppo_appartenenza: 'INTERNA',
}
const morto = { ...vivo, id: 2, cognome: 'Bianchi', deceduto: true }
const conPagamenti = (s, anni) => ({ ...s, tesseramenti: anni.map((anno) => ({ anno })) })

describe('socio deceduto', () => {
  it('si riconosce dalla casella e dal valore 1 di un backup .sqlite', () => {
    expect(isDeceduto({ deceduto: true })).toBe(true)
    expect(isDeceduto({ deceduto: 1 })).toBe(true)
    expect(isDeceduto({ deceduto: false })).toBe(false)
    expect(isDeceduto({ deceduto: null })).toBe(false)
    expect(isDeceduto({})).toBe(false)
    expect(isDeceduto(null)).toBe(false)
    expect(senzaDeceduti([vivo, morto]).map((s) => s.id)).toEqual([1])
  })

  it("il modulo salva la casella solo se c'è: un socio nuovo non ha il campo", () => {
    const base = { ...vivo, luogo_nascita: 'Gubbio' }
    expect(datiDaSalvare(base)).not.toHaveProperty('deceduto')
    expect(datiDaSalvare({ ...base, deceduto: true }).deceduto).toBe(true)
    // Togliere il segno salva false, cosi' sovrascrive il true di prima
    expect(datiDaSalvare({ ...base, deceduto: false }).deceduto).toBe(false)
  })

  it('non è tra i non rinnovati', () => {
    const t = [
      { id_socio: 1, anno: 2025 },
      { id_socio: 2, anno: 2025 },
    ]
    expect(elencoRecupero([vivo, morto], t, 2026).map((s) => s.id)).toEqual([1])
  })

  it('non è tra gli aventi diritto al voto, nemmeno con i non aventi', () => {
    const soci = [conPagamenti(vivo, [2024, 2025, 2026]), conPagamenti(morto, [2024, 2025, 2026])]
    for (const opzioni of [{}, { includiNonAventi: true }]) {
      const { gruppi } = elencoAventiDiritto(soci, 2026, opzioni)
      expect(gruppi.flatMap((g) => g.righe).map((r) => r.socio.id)).toEqual([1])
    }
  })

  it('non riceve la tessera, con "tutti i soci" e con il menu degli anni', () => {
    const soci = [conPagamenti(vivo, [2026]), conPagamenti(morto, [2026])]
    expect(sociPerTessere(soci, 0, 2027).map((s) => s.id)).toEqual([1])
    expect(sociPerTessere(soci, 3, 2027).map((s) => s.id)).toEqual([1])
  })

  it('in Registra ricevute Invio non registra e dice perché', () => {
    const quote = { quotaOrdinaria: 10, quotaNuovi: 25 }
    const p = propostaRegistrazione({ socio: morto, anniPagati: [2025], anno: 2026, quote })
    expect(p.registra).toBe(false)
    expect(p.stato.testo).toBe('Deceduto')
    expect(p.messaggio).toMatch(/deceduto/)
    expect(
      propostaRegistrazione({ socio: vivo, anniPagati: [2025], anno: 2026, quote }).registra,
    ).toBe(true)
  })
})
