import 'fake-indexeddb/auto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const notifyChange = vi.hoisted(() => vi.fn())
vi.mock('../backupService', () => ({ backupService: { notifyChange } }))
const { db, updateSetting } = await import('../db.js')
const { CHIAVI_IMPOSTAZIONI, importSettingsFromJson } = await import('../export.js')

const file = (oggetto) => new File([JSON.stringify(oggetto)], 'x.json')

beforeEach(async () => {
  await db.settings.clear()
  await new Promise((r) => setTimeout(r, 20))
  notifyChange.mockClear()
})

describe('impostazioni', () => {
  it('una modifica fa partire il backup automatico', async () => {
    await updateSetting('defaultCity', 'Gubbio')
    await vi.waitFor(() => expect(notifyChange).toHaveBeenCalled())
  })

  it("si importano solo le chiavi dell'app", async () => {
    const esito = await importSettingsFromJson(file({ defaultCity: 'Perugia', export_type: 'x' }))
    expect(esito).toEqual({ success: true, count: 1 })
    expect((await db.settings.toArray()).map((s) => s.key)).toEqual(['defaultCity'])
  })

  it('un altro file .json si rifiuta', async () => {
    await expect(importSettingsFromJson(file({ changes: [] }))).rejects.toThrow('non valido')
    expect(await db.settings.count()).toBe(0)
  })

  it("l'elenco delle chiavi e' quello usato nel codice", () => {
    const usate = new Set(['quotePerAnno']) // CHIAVE_QUOTE_PER_ANNO
    const cartella = join(process.cwd(), 'src')
    for (const nome of readdirSync(cartella, { recursive: true })) {
      if (!/\.(vue|js)$/.test(nome) || nome.includes('__tests__')) continue
      const testo = readFileSync(join(cartella, nome), 'utf8')
      for (const [, k] of testo.matchAll(/(?:get|update)Setting\(\s*'(\w+)'/g)) usate.add(k)
    }
    // Scritte con la chiave in una variabile: IMPOSTAZIONI_GENERALI di SettingsView
    usate.add('defaultQuota').add('newMemberQuota').add('receiptsPerBlock').add('defaultCity')
    expect([...usate].sort()).toEqual([...CHIAVI_IMPOSTAZIONI].sort())
  })
})
