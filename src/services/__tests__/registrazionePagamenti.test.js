// @vitest-environment node
import 'fake-indexeddb/auto'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../backupService', () => ({ backupService: { notifyChange: () => {} } }))
const { db, addTesseramenti, addSocioConPagamento, searchSoci, updateTesseramentoQuota } =
  await import('../db.js')

// Solo dati inventati
const NUOVO = { cognome: 'Zeta', nome: 'Ugo', data_nascita: '1990-01-01', luogo_nascita: 'Gubbio' }
const QUOTA = {
  quota_pagata: 10,
  data_pagamento: '2026-12-01',
  numero_ricevuta: 1,
  numero_blocchetto: 1,
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  await db.soci.bulkAdd([
    { id: 1, cognome: 'Bianchi', nome: 'Nicolò' },
    { id: 2, cognome: 'D’Angelo', nome: "Nicolo'" },
  ])
})
afterEach(() => vi.restoreAllMocks())

describe('addTesseramenti: tutti gli anni o nessuno', () => {
  it('salva gli anni e li scrive nel registro', async () => {
    await addTesseramenti({ ...QUOTA, id_socio: '1' }, [2025, 2026])
    expect((await db.tesseramenti.toArray()).map((t) => t.anno).sort()).toEqual([2025, 2026])
    expect(await db.local_changes.count()).toBe(2)
  })

  it("se un anno e' gia' pagato non ne salva nessuno", async () => {
    await addTesseramenti({ ...QUOTA, id_socio: 1 }, [2026])
    await expect(addTesseramenti({ ...QUOTA, id_socio: 1 }, [2025, 2026])).rejects.toThrow('2026')
    expect(await db.tesseramenti.count()).toBe(1)
  })

  it('due salvataggi insieme dello stesso anno ne lasciano uno', async () => {
    const esiti = await Promise.allSettled([
      addTesseramenti({ ...QUOTA, id_socio: 1 }, [2026]),
      addTesseramenti({ ...QUOTA, id_socio: 1 }, [2026]),
    ])
    expect(esiti.map((e) => e.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await db.tesseramenti.count()).toBe(1)
  })
})

describe('addSocioConPagamento', () => {
  it('crea il socio e il suo pagamento', async () => {
    const id = await addSocioConPagamento(NUOVO, { ...QUOTA, anno: 2026 })
    expect((await db.soci.get(id)).cognome).toBe('Zeta')
    expect((await db.tesseramenti.toArray())[0]).toMatchObject({ id_socio: id, anno: 2026 })
  })

  it('se il pagamento non si salva non resta il socio', async () => {
    vi.spyOn(db.tesseramenti, 'add').mockRejectedValue(new Error('disco pieno'))
    await expect(addSocioConPagamento(NUOVO, { ...QUOTA, anno: 2026 })).rejects.toThrow()
    expect(await db.soci.count()).toBe(2)
    expect(await db.local_changes.count()).toBe(0)
  })
})

it.each([
  ['bianchi nicolo', [1]],
  ['Nicolò', [1, 2]],
  ["nicolo'", [1, 2]],
  ["d'angelo", [2]],
  ["''", []],
])('searchSoci "%s" non guarda accenti e apostrofi', async (testo, ids) => {
  expect((await searchSoci(testo)).map((s) => s.id)).toEqual(ids)
})

it.each(['', null, undefined, -5, 'dieci'])(
  'la quota %s non sostituisce quella salvata',
  async (q) => {
    await db.tesseramenti.add({ id_tesseramento: 'p1', id_socio: 1, anno: 2025, quota_pagata: 10 })
    await expect(updateTesseramentoQuota('p1', q)).rejects.toThrow()
    expect((await db.tesseramenti.get('p1')).quota_pagata).toBe(10)
  },
)
