import 'fake-indexeddb/auto'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const finti = vi.hoisted(() => ({ soci: 1, cartella: null }))
vi.mock('idb-keyval', () => ({ get: async () => finti.cartella, set: vi.fn(), del: vi.fn() }))
vi.mock('vue-toastification', () => ({ useToast: () => ({ success() {}, error() {} }) }))
vi.mock('@/services/db', () => ({
  exportDatabaseToSqlite: async () => ({ success: true, blob: 'copia' }),
  isDatabaseEmpty: async () => finti.soci === 0,
}))

const { backupService } = await import('../backupService')
const { useBackupStore } = await import('@/stores/backupStore')

/** Una cartella finta come quelle del browser: { nome: cartella | contenuto }. */
const cartella = (contenuto = {}) => ({
  contenuto,
  errore: null,
  queryPermission: async () => 'granted',
  requestPermission: async () => 'granted',
  async getDirectoryHandle(nome) {
    if (this.errore) throw this.errore
    return (contenuto[nome] ??= cartella())
  },
  async getFileHandle(nome) {
    if (this.errore) throw this.errore
    return {
      createWritable: async () => ({
        write: async (dati) => (contenuto[nome] = dati),
        close: async () => {},
      }),
    }
  },
  async *values() {
    for (const [name, c] of Object.entries(contenuto)) {
      yield { name, kind: typeof c === 'string' ? 'file' : 'directory' }
    }
  },
  removeEntry: async (nome) => delete contenuto[nome],
})
const erroreDi = (name) => Object.assign(new Error('non si scrive'), { name })

let store
beforeEach(() => {
  // Il giorno finto si da' a useFakeTimers e non con setSystemTime: vi.clearAllTimers() (usato
  // sotto per "chiudere l'app") riporta l'orologio al giorno di partenza, che altrimenti e' quello
  // vero, e la copia finirebbe nella cartella di oggi invece che in quella del 22/12.
  vi.useFakeTimers({
    now: new Date(2026, 11, 22, 10),
    toFake: ['Date', 'setTimeout', 'clearTimeout'],
  })
  localStorage.clear()
  setActivePinia(createPinia())
  store = useBackupStore()
  store.toggleAutoBackup(true)
  store.isAuthorized = true
  finti.soci = 1
  finti.cartella = cartella()
})
afterEach(() => vi.useRealTimers())

const oggi = 'backup_2026-12-22'

describe('backup nella cartella', () => {
  it('tiene tre giorni e non tocca le altre cartelle', async () => {
    finti.cartella = cartella({
      'backup_2026-12-18': cartella(),
      'backup_2026-12-19': cartella(),
      'backup_2026-12-20': cartella(),
      backup_2019_foto: cartella(),
      backup_foto: cartella(),
      backup_telefono: cartella(),
      backup_vecchio_pc: cartella(),
    })
    expect(await backupService.performBackup()).toBe(true)
    expect(Object.keys(finti.cartella.contenuto).sort()).toEqual([
      'backup_2019_foto',
      'backup_2026-12-19',
      'backup_2026-12-20',
      oggi,
      'backup_foto',
      'backup_telefono',
      'backup_vecchio_pc',
    ])
    expect(finti.cartella.contenuto[oggi].contenuto['ceraiolo_backup.sqlite']).toBe('copia')
  })

  it('la chiavetta tolta si vede, e alla modifica dopo si riprova da soli', async () => {
    finti.cartella.errore = erroreDi('NotFoundError')
    expect(await backupService.performBackup()).toBe(false)
    expect(store.backupFallito).toBe(true)
    expect(store.isAuthorized).toBe(true)

    finti.cartella.errore = null
    backupService.notifyChange()
    await vi.advanceTimersByTimeAsync(5000)
    expect(store.backupFallito).toBe(false)
    expect(finti.cartella.contenuto[oggi]).toBeDefined()
  })

  it('se manca il permesso torna a chiederlo', async () => {
    finti.cartella.errore = erroreDi('NotAllowedError')
    expect(await backupService.performBackup()).toBe(false)
    expect(store.isAuthorized).toBe(false)
  })

  it('la cartella si sceglie subito con il permesso di scrittura', async () => {
    window.showDirectoryPicker = vi.fn(async () => ({ name: 'Copie' }))
    expect(await backupService.selectBackupDirectory()).toBe(true)
    expect(window.showDirectoryPicker).toHaveBeenCalledWith({ mode: 'readwrite' })
  })

  it('la copia con un nome suo sta fuori dalle cartelle dei giorni e non si riscrive', async () => {
    expect(await backupService.performBackup(true, 'prima.sqlite')).toBe(true)
    expect(finti.cartella.contenuto['prima.sqlite']).toBe('copia')
    finti.cartella.contenuto['prima.sqlite'] = 'originale'
    await backupService.performBackup()
    expect(finti.cartella.contenuto['prima.sqlite']).toBe('originale')
    expect(finti.cartella.contenuto[oggi]).toBeDefined()
  })

  it("chiusa l'app prima della copia, la copia si fa alla riapertura", async () => {
    backupService.notifyChange()
    vi.clearAllTimers() // l'app si chiude nei 5 secondi di attesa
    expect(finti.cartella.contenuto[oggi]).toBeUndefined()
    await backupService.initialize()
    expect(finti.cartella.contenuto[oggi]).toBeDefined()

    // Fatta la copia, un altro avvio non la rifa'
    delete finti.cartella.contenuto[oggi]
    await backupService.initialize()
    expect(finti.cartella.contenuto[oggi]).toBeUndefined()
  })

  it('un archivio appena cancellato non sostituisce la copia del giorno', async () => {
    await backupService.performBackup()
    finti.cartella.contenuto[oggi].contenuto['ceraiolo_backup.sqlite'] = 'copia piena'
    finti.soci = 0
    backupService.notifyChange()
    await vi.advanceTimersByTimeAsync(5000)
    expect(finti.cartella.contenuto[oggi].contenuto['ceraiolo_backup.sqlite']).toBe('copia piena')
  })

  it('scelta una cartella nuova, la prima copia si fa subito', async () => {
    window.showDirectoryPicker = vi.fn(async () => finti.cartella)
    await backupService.selectBackupDirectory()
    expect(finti.cartella.contenuto[oggi]).toBeDefined()
  })

  it("chiusa l'app mentre scrive, la copia si rifa' alla riapertura", async () => {
    backupService.notifyChange()
    vi.clearAllTimers()
    const buona = finti.cartella
    finti.cartella = cartella()
    finti.cartella.getDirectoryHandle = () => new Promise(() => {}) // non finisce mai
    backupService.performBackup()
    await vi.advanceTimersByTimeAsync(10)

    finti.cartella = buona
    await backupService.initialize()
    expect(buona.contenuto[oggi]).toBeDefined()
  })

  it('una modifica fatta durante la copia resta da copiare', async () => {
    backupService.notifyChange()
    const lenta = finti.cartella.getDirectoryHandle.bind(finti.cartella)
    finti.cartella.getDirectoryHandle = async (n) => {
      backupService.notifyChange()
      return lenta(n)
    }
    await backupService.performBackup()
    expect(localStorage.getItem('backupDaFare')).not.toBeNull()
  })
})
