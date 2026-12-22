import 'fake-indexeddb/auto'
import jsPDF from 'jspdf'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../backupService', () => ({ backupService: { notifyChange: vi.fn() } }))
const {
  db,
  getActiveMembersLast5Years,
  getCompletePaymentList,
  getMembersByGroup,
  getQuotaAuditList,
} = await import('../db.js')
const {
  addPDFHeader,
  createPDFTable,
  generatePDFFilename,
  generateSociPDF,
  rigaRinnovo,
  cellaQuota,
} = await import('../export.js')

// Solo dati inventati
const socio = (id, cognome, nome, extra = {}) => ({
  id,
  cognome,
  nome,
  data_nascita: '1980-01-01',
  data_prima_iscrizione: 2026,
  gruppo_appartenenza: 'A',
  ...extra,
})
const SOCI = [socio(1, 'Rossini', 'Anna'), socio(2, 'Rossi', 'Zeno'), socio(3, 'Rossi', 'Ada')]
const pag = (id, id_socio, anno, quota_pagata = 10) => ({
  id_tesseramento: id,
  id_socio,
  anno,
  quota_pagata,
})

/** I testi scritti in un PDF, riga per riga. */
const testiDi = (doc) => {
  const testi = []
  const text = doc.text.bind(doc)
  vi.spyOn(doc, 'text').mockImplementation((t, ...resto) => {
    testi.push(t)
    return text(t, ...resto)
  })
  return testi
}

beforeEach(async () => {
  // jsdom non carica le immagini: il PDF esce senza logo
  vi.stubGlobal(
    'Image',
    class {
      set src(_) {
        this.onerror(new Error('senza logo'))
      }
    },
  )
  await db.soci.clear()
  await db.tesseramenti.clear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('ordine negli elenchi', () => {
  it('cognome, poi nome: Rossi Ada, Rossi Zeno, Rossini Anna', async () => {
    await db.soci.bulkAdd(SOCI)
    await db.tesseramenti.bulkAdd(SOCI.map((s) => pag(`p${s.id}`, s.id, 2026)))
    const atteso = [3, 2, 1]
    expect((await getMembersByGroup(null, 'tutti', 'tutti', 2026)).map((s) => s.id)).toEqual(atteso)
    expect((await getActiveMembersLast5Years(2026)).map((s) => s.id)).toEqual(atteso)
    expect((await getCompletePaymentList('tutti', 2026)).map((p) => p.id_socio)).toEqual(atteso)
    expect((await getQuotaAuditList(2026)).map((a) => a.socio.id)).toEqual(atteso)
  })

  it('nella cronologia gli anni di due omonimi non si mescolano', async () => {
    await db.soci.bulkAdd([socio(1, 'Rossi', 'Ada'), socio(2, 'Rossi', 'Ada')])
    await db.tesseramenti.bulkAdd([
      pag('a', 2, 2024),
      pag('b', 1, 2025),
      pag('c', 2, 2026),
      pag('d', 1, 2023),
    ])
    const righe = await getCompletePaymentList('tutti', 2026)
    expect(righe.map((p) => [p.id_socio, p.anno])).toEqual([
      [1, 2023],
      [1, 2025],
      [2, 2024],
      [2, 2026],
    ])
  })
})

describe("Lista rinnovi: la casella vuota e' solo per chi deve pagare", () => {
  const riga = (anni, extra) =>
    rigaRinnovo(
      socio(1, 'Rossi', 'Ada', {
        data_prima_iscrizione: 2015,
        tesseramenti: anni.map((anno) => ({ anno })),
        ...extra,
      }),
      2026,
    ).slice(2)
  it.each([
    ['ha pagato', [2025, 2026], {}, 'Niente', 'Già pagato'],
    ['deve pagare', [2024], {}, '2025, 2026', ''],
    ['minorenne', [2024], { data_nascita: '2014-01-01' }, 'Niente', 'Esente'],
    ['maggiorenne mai iscritto', [], { data_prima_iscrizione: null }, '2026', ''],
    ["iscritto dall'anno dopo", [2027], { data_prima_iscrizione: 2027 }, 'Niente', 'Non iscritto'],
    [
      'minorenne mai iscritto',
      [],
      { data_nascita: '2012-01-01', data_prima_iscrizione: null },
      'Niente',
      'Non iscritto',
    ],
    ['fermo da anni', [2019], {}, 'Deve reiscriversi', ''],
  ])('%s', (_, anni, extra, daPagare, casella) => {
    expect(riga(anni, extra)).toEqual([daPagare, { text: casella }])
  })
})

describe('Soci per manicchia: la parola della quota', () => {
  it('dice la stessa cosa del filtro in regola', async () => {
    await db.soci.bulkAdd([
      socio(1, 'Anni', 'A', { data_prima_iscrizione: 2015 }),
      socio(2, 'Bini', 'B', { data_prima_iscrizione: 2015 }),
      socio(3, 'Cini', 'C', { data_prima_iscrizione: 2020, data_nascita: '2014-01-01' }),
      socio(4, 'Dini', 'D', { data_prima_iscrizione: 2027 }),
    ])
    await db.tesseramenti.bulkAdd([pag('a', 1, 2026), pag('b', 2, 2025), pag('d', 4, 2027)])
    const soci = await getMembersByGroup(null, 'tutti', 'tutti', 2026)
    expect(soci.map((s) => [s.in_regola, cellaQuota(s, 2026).text])).toEqual([
      [true, 'Pagata'],
      [false, 'Da pagare'],
      [true, 'Esente'],
      [null, 'Non iscritto'],
    ])
  })
})

describe('PDF degli elenchi', () => {
  it("il titolo porta la manicchia solo se e' la stessa per tutti", async () => {
    const nome = async (soci) => (await generateSociPDF(soci, 2026)).filename
    expect(await nome([...SOCI])).toMatch(/^elenco_a_2026_/)
    expect(await nome([...SOCI, socio(4, 'Neri', 'Ugo', { gruppo_appartenenza: 'B' })])).toMatch(
      /^elenco_2026_/,
    )
  })

  it('un cognome che manca non ferma il PDF', async () => {
    const esito = await generateSociPDF([...SOCI, socio(4, null, 'Solo')], 2026)
    expect(esito.success).toBe(true)
  })

  it('le lettere che il carattere non ha diventano quelle semplici', () => {
    const doc = new jsPDF()
    const testi = testiDi(doc)
    const y = addPDFHeader(doc, 'Soci di Łódź', 'Șerban')
    createPDFTable(doc, [{ text: 'Socio', width: 60 }], [['Dvořák Nicolò'], ['Žižka – 10 €']], y)
    const scritti = testi.flat()
    for (const t of ['Soci di Lódz', 'Serban', 'Dvorák Nicolò', 'Žižka – 10 €']) {
      expect(scritti).toContain(t)
    }
  })

  it('le note tengono gli a capo e una parola lunghissima non esce dalla colonna', () => {
    const doc = new jsPDF()
    const testi = testiDi(doc)
    const colonne = [
      { text: 'Socio', width: 60 },
      { text: 'Note', width: 60 },
    ]
    createPDFTable(
      doc,
      colonne,
      [
        ['Rossi Ada', '333 1112223\r\nvia Prova 1'],
        ['X', 'x'.repeat(90)],
      ],
      40,
    )
    expect(testi).toContainEqual(['333 1112223', 'via Prova 1'])
    const lunga = testi.find((t) => String(t).startsWith('xxxx'))
    expect(lunga.length).toBeGreaterThan(1)
    expect(lunga.join('')).toBe('x'.repeat(90))
    for (const riga of lunga) expect(doc.getTextWidth(riga)).toBeLessThanOrEqual(93)
  })

  it("il nome del file porta il giorno dell'orologio, anche subito dopo mezzanotte", () => {
    vi.stubEnv('TZ', 'Europe/Rome')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 6, 2, 0, 30))
    expect(generatePDFFilename('elenco')).toBe('elenco_2026-07-02.pdf')
  })

  it("un'intestazione piu' larga della colonna va a capo", () => {
    const doc = new jsPDF()
    const testi = testiDi(doc)
    const colonne = Array.from({ length: 6 }, () => ({
      text: 'Da pagare per rinnovare',
      width: 46,
    }))
    createPDFTable(doc, colonne, [], 40)
    for (const righe of testi) {
      expect(righe.length).toBe(2)
      for (const r of righe) expect(doc.getTextWidth(r)).toBeLessThanOrEqual(186 / 6 - 3)
    }
  })

  it('una data in una colonna stretta e centrata resta intera', () => {
    const doc = new jsPDF()
    const testi = testiDi(doc)
    const strette = Array.from({ length: 12 }, () => ({ text: 'Nascita', width: 22 }))
    createPDFTable(doc, strette, [strette.map(() => '17/04/1951')], 40)
    expect(testi.filter((t) => String(t) === '17/04/1951')).toHaveLength(12)
  })
})
