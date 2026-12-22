import { useBackupStore } from '@/stores/backupStore'
import { exportDatabaseToSqlite, isDatabaseEmpty } from '@/services/db'
import { giornoLocale } from '@/utils/data'
import { useToast } from 'vue-toastification'

let backupDebounceTimer = null
const DEBOUNCE_MS = 5000 // Wait 5 seconds after last change before backing up
// Solo le cartelle del backup automatico: una "backup_foto" dell'utente non si tocca
const CARTELLA_DEL_GIORNO = /^backup_\d{4}-\d{2}-\d{2}$/
// Segno che resta se l'app si chiude prima che la copia sia scritta
const DA_FARE = 'backupDaFare'
// Un valore diverso a ogni modifica: chi scrive la copia vede se nel frattempo ne e' arrivata una
const segnaDaFare = () => localStorage.setItem(DA_FARE, `${Date.now()}-${Math.random()}`)

const scriviFile = async (cartella, nome, blob) => {
  const file = await cartella.getFileHandle(nome, { create: true })
  const writable = await file.createWritable()
  await writable.write(blob)
  await writable.close()
}

export const backupService = {
  async initialize() {
    const store = useBackupStore()
    const handle = await store.getDirectoryHandle()

    store.hasDirectory = Boolean(handle)
    if (handle) {
      // We have a stored handle. We need to verify permission.
      // Note: Browsers might require user gesture to re-verify queryPermission
      // so 'isAuthorized' might remain false until a user interaction occurs,
      // or we check queryPermission eagerly.
      const perm = await handle.queryPermission({ mode: 'readwrite' })
      if (perm === 'granted') {
        store.isAuthorized = true
        // Modifiche fatte subito prima di chiudere l'app: la copia si fa adesso
        if (store.autoBackupEnabled && localStorage.getItem(DA_FARE)) await this.performBackup()
      } else {
        store.isAuthorized = false
      }
    }
  },

  async selectBackupDirectory() {
    const store = useBackupStore()
    const toast = useToast()

    if (typeof window.showDirectoryPicker !== 'function') {
      toast.error(
        'Il tuo browser non supporta la selezione cartelle (Richiede Chrome/Edge Desktop).',
      )
      return false
    }

    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' })
      if (handle) {
        await store.setDirectoryHandle(handle)
        // La cartella nuova e' vuota: la prima copia si fa subito, non alla prossima modifica
        if (store.autoBackupEnabled) await this.performBackup()
        return true
      }
    } catch (error) {
      console.error('Error selecting directory:', error)
      if (error.name !== 'AbortError') {
        throw error
      }
    }
    return false
  },

  /**
   * Scrive la copia nella cartella dei backup.
   * @param {boolean} [manual] - chiesta con un clic: gli errori si dicono con un avviso
   * @param {string|null} [nomeFile] - copia con un nome suo, fuori dalle cartelle dei giorni:
   *   il backup automatico non la riscrive e la pulizia non la cancella
   * @returns {Promise<boolean>} true se la copia e' scritta
   */
  async performBackup(manual = false, nomeFile = null) {
    const store = useBackupStore()
    const toast = useToast()

    if (!store.isAuthorized) {
      // Try to recover handle and check permission again
      const handle = await store.getDirectoryHandle()
      if (handle) {
        const perm = await handle.requestPermission({ mode: 'readwrite' })
        if (perm === 'granted') {
          store.isAuthorized = true
        } else {
          if (manual) toast.error('Permesso di scrittura negato.')
          return false
        }
      } else {
        if (manual) toast.error('Nessuna cartella di backup configurata.')
        return false
      }
    }

    try {
      const rootHandle = await store.getDirectoryHandle()

      // Un archivio senza soci (appena cancellato) non sostituisce la copia del giorno
      if (!manual && !nomeFile && (await isDatabaseEmpty())) {
        localStorage.removeItem(DA_FARE)
        return true
      }

      const daFare = localStorage.getItem(DA_FARE)
      const folderName = `backup_${giornoLocale()}`
      const percorso = nomeFile || `${folderName}/ceraiolo_backup.sqlite`
      try {
        const exportResult = await exportDatabaseToSqlite()
        if (!exportResult.success) throw new Error(exportResult.error)

        const cartella = nomeFile
          ? rootHandle
          : await rootHandle.getDirectoryHandle(folderName, { create: true })
        await scriviFile(cartella, nomeFile || 'ceraiolo_backup.sqlite', exportResult.blob)
        store.updateLastBackup(new Date().toISOString())

        // Il segno si toglie a copia scritta, e solo se intanto non c'e' stata un'altra modifica
        if (!nomeFile && localStorage.getItem(DA_FARE) === daFare) localStorage.removeItem(DA_FARE)

        if (manual) toast.success(`Backup completato in: ${percorso}`)
      } catch (err) {
        if (!localStorage.getItem(DA_FARE)) segnaDaFare()
        throw new Error(`Impossibile scrivere nella cartella di backup: ${err.message}`, {
          cause: err,
        })
      }
      if (nomeFile) return true

      // 5. RETENTION POLICY: Keep last 3 folders
      try {
        const dirIterator = rootHandle.values()
        const backupDirs = []
        for await (const entry of dirIterator) {
          if (entry.kind === 'directory' && CARTELLA_DEL_GIORNO.test(entry.name)) {
            backupDirs.push(entry.name)
          }
        }

        // Sort naturally (YYYY-MM-DD helps)
        backupDirs.sort()

        // If more than 3, delete the oldest
        if (backupDirs.length > 3) {
          const dirsToDelete = backupDirs.slice(0, backupDirs.length - 3)
          for (const dirName of dirsToDelete) {
            try {
              await rootHandle.removeEntry(dirName, { recursive: true })
              console.log('Cleaned up old backup:', dirName)
            } catch (cleanupErr) {
              console.warn('Failed to cleanup old backup:', dirName, cleanupErr)
            }
          }
        }
      } catch (retentionErr) {
        console.warn('Retention policy execution failed:', retentionErr)
        // Don't fail the main backup operation just because cleanup failed
      }

      return true
    } catch (error) {
      console.error('Backup failed:', error)
      if (manual) toast.error(`Backup fallito: ${error.message}`)

      // Si vede nell'intestazione, e alla prossima modifica si riprova. Solo se manca il
      // permesso serve un clic ("Riattiva backup")
      store.backupFallito = true
      if ((error.cause || error).name === 'NotAllowedError') store.isAuthorized = false
      return false
    }
  },

  // Dopo una riapertura il browser puo' chiedere di nuovo il permesso sulla cartella:
  // va chiesto da un clic (es. il pulsante "Riattiva backup" nell'intestazione).
  async resume() {
    const store = useBackupStore()
    const handle = await store.getDirectoryHandle()
    if (!handle) return false
    const perm = await handle.requestPermission({ mode: 'readwrite' })
    if (perm !== 'granted') return false
    store.isAuthorized = true
    return this.performBackup(false)
  },

  // Called by DB hooks
  notifyChange() {
    const store = useBackupStore()
    if (!store.autoBackupEnabled) return
    segnaDaFare()
    if (!store.isAuthorized) return

    if (backupDebounceTimer) clearTimeout(backupDebounceTimer)

    backupDebounceTimer = setTimeout(() => {
      this.performBackup(false)
    }, DEBOUNCE_MS)
  },
}
