// @vitest-environment node
import 'fake-indexeddb/auto'
import { createRequire } from 'node:module'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// In Node sql.js legge il wasm dal disco, non dal sito
vi.mock('../sqljs.js', async () => {
  const { default: initSqlJs } = await import('sql.js')
  const require = createRequire(import.meta.url)
  return {
    caricaSqlJs: () => initSqlJs({ locateFile: (f) => require.resolve(`sql.js/dist/${f}`) }),
  }
})
// Il backup su cartella non c'entra con questi test
vi.mock('../backupService', () => ({ backupService: { notifyChange: () => {} } }))

const {
  db,
  exportDatabaseToSqlite,
  getRecentActivity,
  importDatabaseFromSqlite,
  updateSetting,
  updateSocio,
  wipeDatabase,
} = await import('../db.js')

// Solo dati inventati
const blocchetto = {
  numero_blocchetto: 7,
  ricevute_da: 61,
  ricevute_a: 70,
  assegnato_a: 'Mario Prova',
  data_assegnazione: '2026-03-01',
  data_restituzione: null,
}

const comeFile = (blob) => ({ name: 'backup.sqlite', arrayBuffer: () => blob.arrayBuffer() })

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  await db.soci.add({ id: 1, cognome: 'Prova', nome: 'Mario', gruppo_appartenenza: 'INTERNA' })
  await db.tesseramenti.add({ id_tesseramento: 'p1', id_socio: 1, anno: 2026, quota_pagata: 25 })
  await db.blocchetti.add(blocchetto)
})

describe('backup e ripristino', () => {
  it('il ripristino rimette i blocchetti del backup', async () => {
    const { success, blob } = await exportDatabaseToSqlite()
    expect(success).toBe(true)

    // Dopo il backup cambiano i blocchetti: il ripristino deve tornare a quelli del file
    await db.blocchetti.clear()
    await db.blocchetti.add({ numero_blocchetto: 99, assegnato_a: 'Non nel backup' })

    expect(await importDatabaseFromSqlite(comeFile(blob))).toEqual({ success: true })

    const dopo = await db.blocchetti.toArray()
    expect(dopo).toHaveLength(1)
    expect(dopo[0]).toMatchObject(blocchetto)
    expect(await db.soci.count()).toBe(1)
    expect(await db.tesseramenti.count()).toBe(1)
  })

  it('il segno di deceduto resta dopo backup e ripristino', async () => {
    await db.soci.add({ id: 3, cognome: 'Esempio', nome: 'Gino', deceduto: true })
    const { blob } = await exportDatabaseToSqlite()
    await db.soci.update(3, { deceduto: false })

    expect(await importDatabaseFromSqlite(comeFile(blob))).toEqual({ success: true })
    const { isDeceduto } = await import('@/utils/socio')
    expect(isDeceduto(await db.soci.get(3))).toBe(true)
    expect(isDeceduto(await db.soci.get(1))).toBe(false)
  })

  it('un backup vecchio senza blocchetti non cancella quelli che ci sono', async () => {
    const { caricaSqlJs } = await import('../sqljs.js')
    const SQL = await caricaSqlJs()
    const vecchio = new SQL.Database()
    vecchio.run(`
      CREATE TABLE Soci (id INTEGER PRIMARY KEY, cognome TEXT, nome TEXT);
      CREATE TABLE Tesseramenti (id_tesseramento TEXT PRIMARY KEY, id_socio INTEGER, anno INTEGER);
      INSERT INTO Soci VALUES (2, 'Esempio', 'Anna');
    `)
    const blob = new Blob([vecchio.export()])

    expect(await importDatabaseFromSqlite(comeFile(blob))).toEqual({ success: true })
    expect(await db.blocchetti.toArray()).toEqual([expect.objectContaining(blocchetto)])
    expect((await db.soci.toArray()).map((s) => s.nome)).toEqual(['Anna'])
  })

  it('il backup scrive le righe in una sola transazione (veloce anche con molti soci)', async () => {
    const { caricaSqlJs } = await import('../sqljs.js')
    const SQL = await caricaSqlJs()
    const run = vi.spyOn(SQL.Database.prototype, 'run')
    const prova = new SQL.Database().prepare('SELECT 1')
    const insert = vi.spyOn(Object.getPrototypeOf(prova), 'run')

    await exportDatabaseToSqlite()

    const comandi = run.mock.calls.map(([sql]) => sql.trim())
    expect(comandi).toContain('BEGIN')
    expect(comandi.at(-1)).toBe('COMMIT')
    // ogni riga scritta dopo BEGIN
    const inizio = run.mock.invocationCallOrder[comandi.indexOf('BEGIN')]
    expect(Math.min(...insert.mock.invocationCallOrder)).toBeGreaterThan(inizio)
  })

  it('"Cancella tutti i dati" cancella anche i blocchetti', async () => {
    await wipeDatabase()
    expect(await db.blocchetti.count()).toBe(0)
    expect(await db.soci.count()).toBe(0)
  })

  it('dopo un ripristino le ultime modifiche hanno una data e le nuove stanno in cima', async () => {
    await updateSocio(1, { cognome: 'Vecchia' })
    const prima = (await getRecentActivity(1))[0].timestamp
    const { blob } = await exportDatabaseToSqlite()
    await importDatabaseFromSqlite(comeFile(blob))
    expect((await getRecentActivity(1))[0].timestamp).toBe(prima)

    await updateSocio(1, { cognome: 'Nuova' })
    expect((await getRecentActivity(1))[0].description).toContain('Nuova')
  })

  it("chi ha gia' ripristinato ha l'ora come testo: ordine e data tornano lo stesso", async () => {
    await db.local_changes.add({
      table_name: 'soci',
      change_type: 'UPDATE',
      timestamp: '1797933059418.0',
      new_data: { cognome: 'Vecchia', nome: 'Mario' },
    })
    await updateSocio(1, { cognome: 'Nuova' })
    const [nuova, vecchia] = await getRecentActivity(2)
    expect(nuova.description).toContain('Nuova')
    expect(vecchia.timestamp).toBe(1797933059418)
  })

  it("un file rovinato non si ripristina a meta': i dati di prima restano", async () => {
    await updateSetting('defaultCity', 'Gubbio')
    // Tante impostazioni da riempire piu' pagine del file
    await updateSetting('cardBackground', 'x'.repeat(60000))
    const { blob } = await exportDatabaseToSqlite()
    const integro = new Uint8Array(await blob.arrayBuffer())
    const rovinati = [integro.slice(0, integro.length / 2)] // copia interrotta
    // Una pagina azzerata alla volta. L'ultima parte di un valore lungo resta fuori:
    // SQLite non ha un controllo sul contenuto e li' non se ne accorge
    for (let pagina = 1; pagina <= 20; pagina++) {
      const rovinato = integro.slice()
      rovinato.fill(0, pagina * 4096, (pagina + 1) * 4096)
      rovinati.push(rovinato)
    }
    for (const [n, dati] of rovinati.entries()) {
      const esito = await importDatabaseFromSqlite(comeFile(new Blob([dati])))
      expect(esito.success, `file rovinato ${n}`).toBe(false)
    }
    expect((await db.settings.get('defaultCity')).value).toBe('Gubbio')
    expect(await db.soci.count()).toBe(1)
  })

  it('dopo un ripristino un pagamento cancellato tiene il nome del socio', async () => {
    await db.local_changes.add({
      table_name: 'tesseramenti',
      change_type: 'DELETE',
      timestamp: 1,
      old_data: { id_socio: 1, anno: 2024 },
    })
    const prima = (await getRecentActivity(1))[0].description
    expect(prima).toMatch(/^Cancellato pagamento 2024 di /)
    const { blob } = await exportDatabaseToSqlite()
    await importDatabaseFromSqlite(comeFile(blob))
    expect((await getRecentActivity(1))[0].description).toBe(prima)
  })
})
