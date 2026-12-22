// @vitest-environment node
import 'fake-indexeddb/auto'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../backupService', () => ({ backupService: { notifyChange: () => {} } }))

const {
  db,
  updateSocio,
  deleteSocio,
  deleteTesseramento,
  getRecentActivity,
  getQuotePerAnno,
  saveQuotePerAnno,
  addBlocchetto,
  addSocio,
  addTesseramento,
  renameGroup,
} = await import('../db.js')

// Solo dati inventati
beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  await db.soci.add({ id: 1, cognome: 'Prova', nome: 'Mario', data_nascita: '1980-01-01' })
  await db.tesseramenti.add({ id_tesseramento: 'p1', id_socio: 1, anno: 2024, quota_pagata: 10 })
})

describe('Ultime modifiche della Home: le modifiche dalla scheda del socio', () => {
  it("la modifica dell'anagrafica compare come modifica, non come eliminazione", async () => {
    await updateSocio(1, { cognome: 'Provini' })
    const [ultima] = await getRecentActivity(1)
    expect(ultima.type).toBe('update')
    expect(ultima.description).toBe('Modificata anagrafica: Provini Mario')
    expect((await db.soci.get(1)).cognome).toBe('Provini')
  })

  it("l'eliminazione di un pagamento lo toglie e si registra con l'anno", async () => {
    await deleteTesseramento('p1')
    expect(await db.tesseramenti.get('p1')).toBeUndefined()
    const [ultima] = await getRecentActivity(1)
    expect(ultima.type).toBe('delete')
    expect(ultima.description).toBe('Cancellato pagamento 2024 di Prova Mario')
  })

  it("un pagamento gia' eliminato non si elimina due volte in silenzio", async () => {
    await deleteTesseramento('p1')
    await expect(deleteTesseramento('p1')).rejects.toThrow('Pagamento non trovato')
  })

  it("l'eliminazione di un socio si legge come eliminazione", async () => {
    await deleteSocio(1)
    const [ultima] = await getRecentActivity(1)
    expect(ultima.type).toBe('delete')
    expect(ultima.description).toBe('Eliminato socio: Prova Mario')
  })

  it('la modifica delle quote per anno si legge con il suo nome', async () => {
    const tabella = await getQuotePerAnno()
    tabella[1].fasce[1].quota = 16
    await saveQuotePerAnno(tabella)
    const [ultima] = await getRecentActivity(1)
    expect(ultima.description).toBe('Quote per anno modificate')
  })

  it('pagamenti, blocchetti e manicchie si leggono con il loro nome', async () => {
    await addTesseramento({ id_socio: 1, anno: 2026, quota_pagata: 10 })
    await addBlocchetto({ numero_blocchetto: 7, assegnato_a: 'Anna' })
    await db.soci.update(1, { gruppo_appartenenza: 'INTERNA' })
    expect(await renameGroup('INTERNA', 'Interna')).toBe(1)
    expect((await getRecentActivity(3)).map((m) => m.description)).toEqual([
      'Rinominata manicchia: INTERNA in Interna',
      'Assegnato blocchetto 7',
      'Registrato pagamento 2026 di Prova Mario',
    ])
  })

  it('il pagamento di un socio eliminato non prende il nome di chi ha avuto il suo numero', async () => {
    const id = await addSocio({ cognome: 'Sbagliato', nome: 'Ugo' })
    await addTesseramento({ id_socio: id, anno: 2026, quota_pagata: 10 })
    await deleteSocio(id)
    expect(await addSocio({ cognome: 'Bianchi', nome: 'Ada' })).toBe(id)
    await addTesseramento({ id_socio: id, anno: 2026, quota_pagata: 10 })
    const righe = (await getRecentActivity(5)).map((m) => m.description)
    expect(righe[0]).toBe('Registrato pagamento 2026 di Bianchi Ada')
    expect(righe[3]).toBe('Registrato pagamento 2026')
  })
})
