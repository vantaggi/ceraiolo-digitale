import Dexie from 'dexie'
import { caricaSqlJs } from './sqljs'
import {
  calculateAgeInYear,
  calculatePaymentStatus,
  isExemptFromPayment,
  isMinorenne,
  QUOTA_NUOVI_PREDEFINITA,
  QUOTA_ORDINARIA_PREDEFINITA,
  erroreTabellaQuote,
  quotaPerAnno,
  quotePredefinite,
  tipoQuota,
} from '@/utils/payment'
import { SENZA_MANICCHIA } from '@/utils/aventiDiritto'
import { elencoRecupero } from '@/utils/recupero'
import { controllaDati } from '@/utils/controlliDati'
import { calcolaStatisticheAnnuali } from '@/utils/statistiche'
import { anniPagatiPerSocio, passaFiltri } from '@/utils/ricercaSoci'
import { inRegolaNellAnno, isIscritto, isNuovo, iscrittoTraAnni } from '@/utils/iscrizione'
import { isDeceduto, senzaDeceduti } from '@/utils/socio'
import { giornoLocale } from '@/utils/data'
import { confrontaNomi, normalizzaTesto } from '@/utils/testo'

// Create a new Dexie database instance
export const db = new Dexie('CeraioloDigitaleDB')

// Define the database schema.
// This must match the structure defined in the developer manual.
// NOTE: We use manual ID assignment for soci to maintain compatibility.
db.version(1).stores({
  soci: `
    id,
    [cognome+nome],
    gruppo_appartenenza,
    data_prima_iscrizione,
    note
  `,
  tesseramenti: `
    id_tesseramento,
    id_socio,
    anno,
    data_pagamento,
    quota_pagata,
    numero_ricevuta,
    numero_blocchetto
  `,
  local_changes: `
    ++id,
    table_name,
    record_id,
    change_type,
    timestamp,
    old_data,
    new_data
  `,
})

// Version 2: Add settings table for dynamic templates
db.version(2).stores({
  settings: `
    key,
    value,
    updated_at
  `,
})

// Version 3: Add blocchetti table for receipt booklets
db.version(3).stores({
  blocchetti: `
    ++id,
    numero_blocchetto,
    ricevute_da,
    ricevute_a,
    assegnato_a,
    data_assegnazione,
    data_restituzione
  `,
})

// Hooks for Auto-Backup
// We use dynamic import to avoid circular dependencies with backupService
const triggerBackup = () => {
  import('./backupService')
    .then(({ backupService }) => {
      backupService.notifyChange()
    })
    .catch((err) => console.error('Failed to trigger backup:', err))
}

db.soci.hook('creating', triggerBackup)
db.soci.hook('updating', triggerBackup)
db.soci.hook('deleting', triggerBackup)

db.tesseramenti.hook('creating', triggerBackup)
db.tesseramenti.hook('updating', triggerBackup)
db.tesseramenti.hook('deleting', triggerBackup)

db.blocchetti.hook('creating', triggerBackup)
db.blocchetti.hook('updating', triggerBackup)
db.blocchetti.hook('deleting', triggerBackup)

// Anche quote, sfondo della tessera e manicchie: la copia e' "a ogni modifica"
db.settings.hook('creating', triggerBackup)
db.settings.hook('updating', triggerBackup)
db.settings.hook('deleting', triggerBackup)

// A utility function to check if the database is empty.
// We'll use this to decide whether to show the import screen.
export async function isDatabaseEmpty() {
  const sociCount = await db.soci.count()
  return sociCount === 0
}

/**
 * Quanti soci e pagamenti ci sono in questo browser (Impostazioni › Dati).
 * @returns {Promise<{ soci: number, pagamenti: number }>}
 */
export async function contaArchivio() {
  const [soci, pagamenti] = await Promise.all([db.soci.count(), db.tesseramenti.count()])
  return { soci, pagamenti }
}

/**
 * Retrieves a sorted list of unique membership groups from the database.
 * @returns {Promise<Array<string>>} A promise that resolves to an array of group names.
 */
export async function getUniqueGroups() {
  try {
    const soci = await db.soci.toArray()
    const sociGroups = new Set(soci.map((s) => s.gruppo_appartenenza).filter((g) => g))

    // Add custom defined groups from settings
    const definedGroups = await getSetting('defined_groups', [])
    if (Array.isArray(definedGroups)) {
      definedGroups.forEach((g) => sociGroups.add(g))
    }

    return Array.from(sociGroups).sort()
  } catch (error) {
    console.error('Error getting unique groups:', error)
    return []
  }
}

// ----------------------------------------------------
// BLOCCHETTI (RECEIPT BOOKLETS) API
// ----------------------------------------------------

/**
 * Get all receipt booklets (blocchetti)
 * @returns {Promise<Array>} Array of all blocchetti sorted by numero_blocchetto inverse
 */
export async function getAllBlocchetti() {
  try {
    return await db.blocchetti.orderBy('numero_blocchetto').reverse().toArray()
  } catch (error) {
    console.error('Error fetching blocchetti:', error)
    return []
  }
}

/**
 * Add a new blocchetto
 * @param {Object} blocchettoData
 * @returns {Promise<number>} newly generated id
 */
export async function addBlocchetto(blocchettoData) {
  try {
    const id = await db.blocchetti.add(blocchettoData)
    await logLocalChange('blocchetti', id, 'CREATE', null, blocchettoData)
    return id
  } catch (error) {
    console.error('Error adding blocchetto:', error)
    throw new Error('Impossibile aggiungere il blocchetto: ' + error.message)
  }
}

/**
 * Update an existing blocchetto
 * @param {number} id - the internal ID of the blocchetto
 * @param {Object} updateData - properties to update
 */
export async function updateBlocchetto(id, updateData) {
  try {
    const oldData = await db.blocchetti.get(id)
    if (!oldData) throw new Error('Blocchetto non trovato')
    await db.blocchetti.update(id, updateData)
    await logLocalChange('blocchetti', id, 'UPDATE', oldData, { ...oldData, ...updateData })
  } catch (error) {
    console.error('Error updating blocchetto:', error)
    throw new Error('Impossibile aggiornare il blocchetto: ' + error.message)
  }
}

/**
 * Mark a blocchetto as returned with the current date
 * @param {number} id
 */
export async function returnBlocchetto(id) {
  const data_restituzione = giornoLocale()
  await updateBlocchetto(id, { data_restituzione })
}

/**
 * Delete a blocchetto
 * @param {number} id
 */
export async function deleteBlocchetto(id) {
  try {
    const oldData = await db.blocchetti.get(id)
    if (oldData) {
      await db.blocchetti.delete(id)
      await logLocalChange('blocchetti', id, 'DELETE', oldData, null)
    }
  } catch (error) {
    console.error('Error deleting blocchetto:', error)
    throw new Error('Impossibile eliminare il blocchetto: ' + error.message)
  }
}

/**
 * Pagamenti registrati su un blocchetto. Il numero puo' essere salvato come numero
 * o come testo (dipende da come e' arrivato il dato), quindi si cercano entrambi.
 * @param {number} numeroBlocchetto
 * @returns {Promise<Array>} tesseramenti del blocchetto
 */
export async function getPagamentiBlocchetto(numeroBlocchetto) {
  const n = Number(numeroBlocchetto)
  if (!Number.isInteger(n) || n <= 0) return []
  return db.tesseramenti.where('numero_blocchetto').anyOf([n, String(n)]).toArray()
}

/**
 * Cognome e nome di alcuni soci, per id.
 * @param {Array<number>} ids
 * @returns {Promise<Map<number, {cognome: string, nome: string}>>}
 */
export async function getNomiSoci(ids) {
  const soci = await db.soci.bulkGet([...new Set(ids)])
  return new Map(
    soci.filter(Boolean).map((s) => [s.id, { cognome: s.cognome, nome: s.nome }]),
  )
}

/** Nome dato ai blocchetti creati in automatico dai pagamenti dello storico */
const BLOCCHETTO_DA_STORICO = 'Auto-Importato da Storico'

/**
 * Auto-syncs blocchetti from existing tesseramenti data.
 * Reads all payments, groups by numero_blocchetto, and creates any missing blocchetto records.
 */
export async function syncBlocchettiFromTesseramenti() {
  try {
    // 1. Remove previous auto-imported blocchetti to recalculate them freshly
    const vecchiAutoImportati = await db.blocchetti
      .filter((b) => b.assegnato_a === BLOCCHETTO_DA_STORICO)
      .toArray()
    if (vecchiAutoImportati.length > 0) {
      await db.blocchetti.bulkDelete(vecchiAutoImportati.map((b) => b.id))
    }

    const tesseramenti = await db.tesseramenti.toArray()
    const existingBlocchetti = await db.blocchetti.toArray()
    const existingIds = new Set(existingBlocchetti.map((b) => Number(b.numero_blocchetto)))

    // Group tesseramenti by numero_blocchetto
    const grouped = {}
    for (const t of tesseramenti) {
      if (
        t.numero_blocchetto !== null &&
        t.numero_blocchetto !== undefined &&
        t.numero_blocchetto !== ''
      ) {
        const bloccoId = Number(t.numero_blocchetto)
        if (isNaN(bloccoId) || bloccoId <= 0) continue

        if (!grouped[bloccoId]) {
          grouped[bloccoId] = {
            ricevute: [],
            dates: [],
          }
        }

        if (
          t.numero_ricevuta !== null &&
          t.numero_ricevuta !== undefined &&
          t.numero_ricevuta !== ''
        ) {
          const rId = Number(t.numero_ricevuta)
          if (!isNaN(rId) && rId > 0) {
            grouped[bloccoId].ricevute.push(rId)
          }
        }

        if (t.data_pagamento) {
          const dTime = new Date(t.data_pagamento).getTime()
          if (!isNaN(dTime)) {
            grouped[bloccoId].dates.push(dTime)
          }
        }
      }
    }

    // Insert missing blocchetti
    const toAdd = []
    for (const [numero_blocchetto, data] of Object.entries(grouped)) {
      const bloccoNum = Number(numero_blocchetto)
      if (!existingIds.has(bloccoNum)) {
        // Calculate min and max receipts
        const validRicevute = data.ricevute
        const minR = validRicevute.length > 0 ? Math.min(...validRicevute) : 1
        const maxR = validRicevute.length > 0 ? Math.max(...validRicevute) : 50

        // Find earliest payment date roughly
        let earliestStr = giornoLocale()
        if (data.dates && data.dates.length > 0) {
          const earliestTime = Math.min(...data.dates)
          earliestStr = new Date(earliestTime).toISOString().split('T')[0]
        }

        // Se il blocchetto ha origini nell'anno scorso o prima, è verosimilmente già Restituito fine anno
        let dataRestituzione = null
        if (new Date(earliestStr).getFullYear() < new Date().getFullYear()) {
          dataRestituzione = `${new Date(earliestStr).getFullYear()}-12-31`
        }

        toAdd.push({
          numero_blocchetto: bloccoNum,
          ricevute_da: minR,
          ricevute_a: maxR,
          assegnato_a: BLOCCHETTO_DA_STORICO,
          data_assegnazione: earliestStr,
          data_restituzione: dataRestituzione,
        })
      }
    }

    if (toAdd.length > 0) {
      await db.blocchetti.bulkAdd(toAdd)
      console.log(`Auto-imported ${toAdd.length} blocchetti from tesseramenti.`)
    }
  } catch (err) {
    console.error('Error syncing blocchetti:', err)
  }
}

/**
 * Adds a new custom group to the system definitions
 * @param {string} groupName - The name of the new group
 */
export async function addCustomGroup(groupName) {
  if (!groupName || !groupName.trim()) return
  const name = groupName.trim()
  try {
    const currentGroups = await getSetting('defined_groups', [])
    // Ensure we're working with an array
    const groups = Array.isArray(currentGroups) ? currentGroups : []

    if (!groups.includes(name)) {
      groups.push(name)
      await updateSetting('defined_groups', groups.sort())
    }
  } catch (error) {
    console.error('Error adding custom group:', error)
    throw new Error('Impossibile aggiungere il nuovo gruppo')
  }
}

/**
 * Removes a custom group from system definitions (does not affect existing members)
 * @param {string} groupName - The name of the group to remove from definitions
 */
export async function removeCustomGroup(groupName) {
  if (!groupName) return
  try {
    const currentGroups = await getSetting('defined_groups', [])
    if (Array.isArray(currentGroups)) {
      const newGroups = currentGroups.filter((g) => g !== groupName)
      await updateSetting('defined_groups', newGroups)
    }
  } catch (error) {
    console.error('Error removing custom group:', error)
    throw new Error('Impossibile rimuovere il gruppo')
  }
}

/**
 * Renames a group across all members
 * @param {string} oldName - Current group name
 * @param {string} newName - New group name
 * @returns {Promise<number>} Number of updated records
 */
export async function renameGroup(oldName, newName) {
  if (!oldName || !newName || oldName === newName) return 0

  return await db.transaction('rw', [db.soci, db.settings, db.local_changes], async () => {
    // 1. Update all members
    const membersToUpdate = await db.soci.where('gruppo_appartenenza').equals(oldName).toArray()
    let updatedCount = 0

    if (membersToUpdate.length > 0) {
      updatedCount = membersToUpdate.length
      await Promise.all(
        membersToUpdate.map((member) =>
          db.soci.update(member.id, { gruppo_appartenenza: newName.trim() }),
        ),
      )
    }

    // 2. Update custom definitions if present
    const definedGroups = await getSetting('defined_groups', [])
    if (Array.isArray(definedGroups) && definedGroups.includes(oldName)) {
      const updatedGroups = definedGroups.map((g) => (g === oldName ? newName.trim() : g))
      // Ensure specific uniqueness if newName already existed
      const uniqueGroups = [...new Set(updatedGroups)].sort()
      await updateSetting('defined_groups', uniqueGroups)
    }

    // Una riga sola nel registro, non una per socio
    await logLocalChange(
      'manicchie',
      oldName,
      'UPDATE',
      { nome: oldName },
      { nome: newName.trim(), soci: updatedCount },
    )
    return updatedCount
  })
}

/**
 * Applies multiple filters and a text search to find members.
 * @param {object} filters - An object containing the filter criteria.
 * @param {string} filters.searchTerm - The text to search for in name/surname.
 * @param {string} filters.ageCategory - Can be 'tutti', 'maggiorenni', or 'minorenni'.
 * @param {string} filters.group - The membership group to filter by.
 * @returns {Promise<Array>} A promise that resolves to an array of matching members.
 */
/**
 * Applies multiple filters and a text search to find members.
 * @param {object} filters - An object containing the filter criteria.
 * @param {string} filters.searchTerm - The text to search for in name/surname.
 * @param {string} filters.ageCategory - Can be 'tutti', 'maggiorenni', or 'minorenni'.
 * @param {string} filters.group - The membership group to filter by.
 * @param {number} [filters.renewalYear] - Optional year to filter by renewal status.
 * @returns {Promise<Array>} A promise that resolves to an array of matching members.
 */
export async function applyFiltersAndSearch(filters) {
  const { searchTerm, ageCategory, group, renewalYear } = filters
  let collection

  // Pre-filter by renewal year if specified
  if (renewalYear) {
    const payments = await db.tesseramenti.where('anno').equals(renewalYear).toArray()
    const socioIds = payments.map((p) => p.id_socio)
    // Create collection from specific IDs
    collection = db.soci.where('id').anyOf(socioIds)
  } else {
    // Start with complete collection
    collection = db.soci.toCollection()
  }

  const anno = new Date().getFullYear()
  return collection.filter((socio) => passaFiltri(socio, { searchTerm, ageCategory, group }, anno)).toArray()
}

/**
 * Anni pagati di piu' soci, con una sola lettura del database.
 * @param {Array<number>} ids - id dei soci
 * @returns {Promise<Map<number, number[]>>} id del socio -> anni pagati
 */
export async function getAnniPagatiDiSoci(ids) {
  if (!ids || ids.length === 0) return new Map()
  const tesseramenti = await db.tesseramenti.where('id_socio').anyOf(ids).toArray()
  return anniPagatiPerSocio(tesseramenti)
}

/**
 * Search soci by name or surname (simple search for batch entry)
 * @param {string} searchTerm The search term to match against nome or cognome
 * @returns {Promise<Array>} A promise that resolves to an array of matching soci
 */
export async function searchSoci(searchTerm) {
  if (!searchTerm || searchTerm.trim() === '') {
    return []
  }

  // Senza guardare maiuscole, accenti e apostrofi: "nicolo" trova "Nicolò"
  const testo = normalizzaTesto(searchTerm)
  if (!testo) return [] // solo apostrofi
  const terms = testo.split(' ')

  try {
    const results = await db.soci
      .filter((socio) => {
        // Check if ALL terms match at least one field
        const nome = normalizzaTesto(socio.nome)
        const cognome = normalizzaTesto(socio.cognome)
        return terms.every((term) => {
          return nome.includes(term) || cognome.includes(term)
          // Note: Here we don't search in notes for quick add/search, but we could if needed.
          // Keeping it consistent with "finding a person" usually relies on name/surname.
        })
      })
      .toArray()

    return results
  } catch (error) {
    console.error('Error searching soci:', error)
    throw new Error(`Failed to search soci: ${error.message}`)
  }
}

/**
 * Retrieves a single member by their ID.
 * @param {number|string} id The ID of the member to retrieve.
 * @returns {Promise<Object|undefined>} A promise that resolves to the member object or undefined if not found.
 */
export async function getSocioById(id) {
  // Convert to number if it's a string
  const numericId = typeof id === 'string' ? parseInt(id, 10) : id
  if (isNaN(numericId)) return undefined
  return db.soci.get(numericId)
}

/**
 * Retrieves all payments for a specific member, sorted by year descending.
 * @param {number|string} socioId The ID of the member.
 * @returns {Promise<Array>} A promise that resolves to an array of payment records.
 */
export async function getTesseramentiBySocioId(socioId) {
  // Convert to number if it's a string
  const numericId = typeof socioId === 'string' ? parseInt(socioId, 10) : socioId
  if (isNaN(numericId)) return []

  return db.tesseramenti
    .where('id_socio')
    .equals(numericId)
    .reverse() // Sort by most recent year
    .sortBy('anno')
}

/**
 * Retrieves all members with their payment history
 * @returns {Promise<Array>} A promise that resolves to an array of member objects with tesseramenti
 */
export async function getAllSociWithTesseramenti() {
  // Due letture in tutto: una lettura per socio richiedeva ~5 secondi con 3.000 soci
  const [soci, tutti] = await Promise.all([db.soci.toArray(), db.tesseramenti.toArray()])

  const perSocio = new Map()
  for (const t of tutti) {
    if (!perSocio.has(t.id_socio)) perSocio.set(t.id_socio, [])
    perSocio.get(t.id_socio).push(t)
  }

  // Come getTesseramentiBySocioId: dall'anno piu' recente
  return soci.map((socio) => ({
    ...socio,
    tesseramenti: (perSocio.get(socio.id) || []).sort((a, b) => b.anno - a.anno),
  }))
}

/**
 * Deletes a socio and all their associated tesseramenti
 * @param {number} socioId - The ID of the socio to delete
 * @returns {Promise<void>}
 */
export async function deleteSocio(socioId) {
  if (!socioId || typeof socioId !== 'number') {
    throw new Error('Invalid socioId: must be a number')
  }

  try {
    // Get the socio data before deletion for logging
    const socioToDelete = await db.soci.get(socioId)
    if (!socioToDelete) {
      throw new Error(`Socio with id ${socioId} not found`)
    }
    // Anche i suoi pagamenti finiscono nel registro: prima sparivano senza traccia
    const pagamenti = await db.tesseramenti.where('id_socio').equals(socioId).toArray()

    // Socio e pagamenti insieme: se una delle due cancellazioni fallisce non resta a meta'
    await db.transaction('rw', db.soci, db.tesseramenti, async () => {
      await db.tesseramenti.where('id_socio').equals(socioId).delete()
      await db.soci.delete(socioId)
    })

    // Log the deletion
    await logLocalChange(
      'soci',
      socioId,
      'DELETE',
      { ...socioToDelete, tesseramenti: pagamenti },
      null,
    )
  } catch (error) {
    console.error('Error deleting socio:', error)
    throw new Error(`Errore durante l'eliminazione del socio: ${error.message}`)
  }
}

/**
 * Update an existing socio
 * @param {number} socioId - The ID of the socio to update
 * @param {Object} socioData - The updated socio data
 * @returns {Promise<void>}
 */
export async function updateSocio(socioId, socioData) {
  if (!socioId || typeof socioId !== 'number') {
    throw new Error('Invalid socioId: must be a number')
  }

  if (!socioData || typeof socioData !== 'object') {
    throw new Error('Invalid socioData: must be an object')
  }

  try {
    // Get old data for logging
    const oldSocio = await db.soci.get(socioId)
    if (!oldSocio) {
      throw new Error(`Socio with id ${socioId} not found`)
    }

    await db.soci.update(socioId, socioData)

    // Log the update
    await logLocalChange('soci', socioId, 'UPDATE', oldSocio, { ...oldSocio, ...socioData })
  } catch (error) {
    console.error('Error updating socio:', error)
    throw new Error(`Errore durante l'aggiornamento del socio: ${error.message}`)
  }
}

/**
 * Export all soci data
 * @returns {Promise<Array>} Array of all soci records
 */
export async function exportAllSoci() {
  try {
    return await db.soci.toArray()
  } catch (error) {
    console.error('Error exporting soci:', error)
    throw new Error(`Errore durante l'esportazione dei soci: ${error.message}`)
  }
}

/**
 * Export all tesseramenti data
 * @returns {Promise<Array>} Array of all tesseramenti records
 */
export async function exportAllTesseramenti() {
  try {
    return await db.tesseramenti.toArray()
  } catch (error) {
    console.error('Error exporting tesseramenti:', error)
    throw new Error(`Errore durante l'esportazione dei tesseramenti: ${error.message}`)
  }
}

/**
 * Get a setting value by key
 * @param {string} key - The setting key
 * @returns {Promise<any>} The setting value or null if not found
 */
export async function getSetting(key, defaultValue = null) {
  try {
    const setting = await db.settings.get(key)
    return setting ? setting.value : defaultValue
  } catch (error) {
    console.error('Error getting setting:', error)
    return defaultValue
  }
}

/**
 * Update or create a setting
 * @param {string} key - The setting key
 * @param {any} value - The setting value
 * @returns {Promise<void>}
 */
export async function updateSetting(key, value) {
  try {
    await db.settings.put({
      key,
      value,
      updated_at: new Date().toISOString(),
    })
  } catch (error) {
    console.error('Error updating setting:', error)
    throw new Error(`Errore durante il salvataggio dell'impostazione: ${error.message}`)
  }
}

/** Chiave dell'impostazione con la tabella delle quote per anno (utils/payment.js). */
export const CHIAVE_QUOTE_PER_ANNO = 'quotePerAnno'

/**
 * Tabella delle quote per anno. Finche' non e' salvata, quella di partenza fatta con
 * gli importi di prima (quota ordinaria e quota dei nuovi).
 * @returns {Promise<import('@/utils/payment').PeriodoQuote[]>}
 */
export async function getQuotePerAnno() {
  const salvata = await getSetting(CHIAVE_QUOTE_PER_ANNO, null)
  if (Array.isArray(salvata)) {
    const errore = erroreTabellaQuote(salvata)
    if (errore === '') return salvata
    console.warn(`Quote per anno salvate non valide (${errore}): uso le quote predefinite.`)
  }
  return quotePredefinite({
    quotaOrdinaria: Number(await getSetting('defaultQuota', QUOTA_ORDINARIA_PREDEFINITA)),
    quotaNuovi: Number(await getSetting('newMemberQuota', QUOTA_NUOVI_PREDEFINITA)),
  })
}

/**
 * Salva la tabella delle quote per anno, dopo averla controllata, e registra la modifica.
 * I pagamenti gia' registrati non cambiano: la tabella decide solo la quota proposta.
 * @param {import('@/utils/payment').PeriodoQuote[]} tabella
 * @returns {Promise<void>}
 */
export async function saveQuotePerAnno(tabella) {
  const errore = erroreTabellaQuote(tabella)
  if (errore) throw new Error(errore)
  const prima = await getQuotePerAnno()
  const pulita = JSON.parse(JSON.stringify(tabella))
  await updateSetting(CHIAVE_QUOTE_PER_ANNO, pulita)
  await logLocalChange('settings', CHIAVE_QUOTE_PER_ANNO, 'UPDATE', prima, pulita)
}

/**
 * Generates a timestamp string for file naming
 * @returns {string} Formatted timestamp (YYYY-MM-DD_HH-MM-SS)
 */
function generateTimestamp() {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  const hours = String(now.getHours()).padStart(2, '0')
  const minutes = String(now.getMinutes()).padStart(2, '0')
  const seconds = String(now.getSeconds()).padStart(2, '0')

  return `${year}-${month}-${day}_${hours}-${minutes}-${seconds}`
}

/**
 * Creates a log file with export metadata
 * @param {Object} exportData - Information about the export operation
 */
async function createExportLog(exportData) {
  const logContent = {
    export_timestamp: new Date().toISOString(),
    export_version: '1.0',
    export_type: 'single_device_backup',
    ...exportData,
  }

  // In browser environment, we can't directly write files, but we can offer downloads
  // This function returns the log data for download purposes
  return logContent
}

/**
 * Exports the entire database to SQLite format
 * @param {string} [customFilename] - Optional custom filename for the export
 * @returns {Promise<Object>} Export result with file data and metadata
 */
/**
 * Exports the entire database to SQLite format
 * @param {string} [customFilename] - Optional custom filename for the export
 * @returns {Promise<Object>} Export result with file data and metadata
 */
export async function exportDatabaseToSqlite(customFilename = null) {
  try {
    const timestamp = generateTimestamp()
    const filename = customFilename || `ceraiolo_backup_${timestamp}.sqlite`

    // Initialize sql.js
    const SQL = await caricaSqlJs()

    // Create new SQLite database
    const sqliteDb = new SQL.Database()

    // 1. Create Core Tables (Soci, Tesseramenti)
    sqliteDb.run(`
      CREATE TABLE Soci (
        id INTEGER PRIMARY KEY,
        cognome TEXT,
        nome TEXT,
        data_nascita TEXT,
        luogo_nascita TEXT,
        gruppo_appartenenza TEXT,
        data_prima_iscrizione INTEGER,
        note TEXT,
        deceduto INTEGER -- 1 se segnato come deceduto (casella nella scheda)
      );
      CREATE TABLE Tesseramenti (
        id_tesseramento TEXT PRIMARY KEY,
        id_socio INTEGER,
        anno INTEGER,
        data_pagamento TEXT,
        quota_pagata REAL,
        numero_ricevuta INTEGER,
        numero_blocchetto INTEGER,
        FOREIGN KEY (id_socio) REFERENCES Soci (id)
      );
      CREATE TABLE Blocchetti (
        id INTEGER PRIMARY KEY,
        numero_blocchetto INTEGER,
        ricevute_da INTEGER,
        ricevute_a INTEGER,
        assegnato_a TEXT,
        data_assegnazione TEXT,
        data_restituzione TEXT
      );
    `)

    // 2. Create Advanced Tables (Settings, LocalChanges, Metadata)
    sqliteDb.run(`
      CREATE TABLE Settings (
        key TEXT PRIMARY KEY,
        value TEXT, -- JSON string
        updated_at TEXT
      );
      CREATE TABLE LocalChanges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name TEXT,
        change_type TEXT,
        record_id TEXT,
        timestamp INTEGER, -- millisecondi: come TEXT tornava "1797...0" e non era piu' una data
        new_data TEXT, -- JSON string
        old_data TEXT -- JSON string: i dati di prima (socio o pagamento eliminato)
      );
      CREATE TABLE Metadata (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `)

    // Tutte le righe in una transazione: senza, ogni riga e' una scrittura a parte
    // (10.000 soci finti: ~10 secondi di pagina ferma a ogni backup automatico)
    sqliteDb.run('BEGIN')

    // --- EXPORT SOCI ---
    const sociData = await db.soci.toArray()
    const sociStmt = sqliteDb.prepare(
      'INSERT INTO Soci (id, cognome, nome, data_nascita, luogo_nascita, gruppo_appartenenza, data_prima_iscrizione, note, deceduto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    for (const socio of sociData) {
      sociStmt.run([
        socio.id,
        socio.cognome || null,
        socio.nome || null,
        socio.data_nascita || null,
        socio.luogo_nascita || null,
        socio.gruppo_appartenenza || null,
        socio.data_prima_iscrizione || null,
        socio.note || null,
        // Senza questa colonna il segno si perderebbe ripristinando il backup
        isDeceduto(socio) ? 1 : null,
      ])
    }
    sociStmt.free()

    // --- EXPORT TESSERAMENTI ---
    const tesseramentiData = await db.tesseramenti.toArray()
    const tessStmt = sqliteDb.prepare(
      'INSERT INTO Tesseramenti (id_tesseramento, id_socio, anno, data_pagamento, quota_pagata, numero_ricevuta, numero_blocchetto) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    for (const tess of tesseramentiData) {
      tessStmt.run([
        tess.id_tesseramento,
        tess.id_socio,
        tess.anno,
        tess.data_pagamento || null,
        // 0 euro resta 0: con || diventava "senza importo"
        tess.quota_pagata ?? null,
        tess.numero_ricevuta || null,
        tess.numero_blocchetto || null,
      ])
    }
    tessStmt.free()

    // --- EXPORT BLOCCHETTI ---
    const blocchettiData = await db.blocchetti.toArray()
    const bloccoStmt = sqliteDb.prepare(
      'INSERT INTO Blocchetti (id, numero_blocchetto, ricevute_da, ricevute_a, assegnato_a, data_assegnazione, data_restituzione) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    for (const b of blocchettiData) {
      bloccoStmt.run([
        b.id,
        b.numero_blocchetto || null,
        b.ricevute_da || null,
        b.ricevute_a || null,
        b.assegnato_a || null,
        b.data_assegnazione || null,
        b.data_restituzione || null,
      ])
    }
    bloccoStmt.free()

    // --- EXPORT SETTINGS ---
    const settingsData = await db.settings.toArray()
    const settingsStmt = sqliteDb.prepare(
      'INSERT INTO Settings (key, value, updated_at) VALUES (?, ?, ?)',
    )
    for (const setting of settingsData) {
      // Ensure value is JSON stringified if it's an object/array, though usually it might be stored directly
      // In Dexie we store any type. In SQLite we use TEXT.
      // Strategy: JSON.stringify everything to be safe
      settingsStmt.run([
        setting.key,
        JSON.stringify(setting.value),
        setting.updated_at || new Date().toISOString(),
      ])
    }
    settingsStmt.free()

    // --- EXPORT LOCAL CHANGES (HISTORY) ---
    const historyData = await db.local_changes.toArray()
    const historyStmt = sqliteDb.prepare(
      'INSERT INTO LocalChanges (id, table_name, change_type, record_id, timestamp, new_data, old_data) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    for (const change of historyData) {
      historyStmt.run([
        change.id,
        change.table_name || null,
        change.change_type || null,
        change.record_id ? String(change.record_id) : null,
        change.timestamp || null,
        JSON.stringify(change.new_data || {}),
        change.old_data == null ? null : JSON.stringify(change.old_data),
      ])
    }
    historyStmt.free()

    // --- EXPORT METADATA ---
    const metadataStmt = sqliteDb.prepare('INSERT INTO Metadata (key, value) VALUES (?, ?)')
    metadataStmt.run(['schema_version', '2.0'])
    metadataStmt.run(['export_timestamp', timestamp])
    metadataStmt.free()

    sqliteDb.run('COMMIT')

    // Get binary data and create blob
    const binaryArray = sqliteDb.export()
    const blob = new Blob([binaryArray], { type: 'application/octet-stream' })

    // Create export metadata
    const exportMetadata = {
      filename,
      soci_count: sociData.length,
      tesseramenti_count: tesseramentiData.length,
      blocchetti_count: blocchettiData.length,
      settings_count: settingsData.length,
      history_count: historyData.length,
      file_size: binaryArray.length,
      timestamp,
      schema_version: '3.0',
    }

    sqliteDb.close()

    return {
      success: true,
      blob,
      filename,
      metadata: exportMetadata,
    }
  } catch (error) {
    console.error('Database export failed:', error)
    return {
      success: false,
      error: error.message,
    }
  }
}

/**
 * Logga una modifica al database locale per tracking delle modifiche
 * @param {string} tableName - Nome della tabella modificata
 * @param {any} recordId - ID del record modificato
 * @param {string} changeType - Tipo di modifica ('create', 'update', 'delete')
 * @param {Object} [oldData] - Dati precedenti (per update)
 * @param {Object} [newData] - Dati nuovi
 */
export async function logLocalChange(
  tableName,
  recordId,
  changeType,
  oldData = null,
  newData = null,
) {
  try {
    await db.local_changes.add({
      table_name: tableName,
      record_id: recordId,
      change_type: changeType,
      timestamp: Date.now(),
      old_data: oldData,
      new_data: newData,
    })
    console.log('Modifica loggata:', { tableName, recordId, changeType })
  } catch (error) {
    console.error('Errore nel logging della modifica:', error)
  }
}

/**
 * Sovrascrive il log delle modifiche, mantenendo solo le modifiche più recenti per record
 */
export async function cleanupChangeLog() {
  try {
    // Per ogni record, mantieni solo la modifica più recente
    const allChanges = await db.local_changes.orderBy('timestamp').reverse().toArray()
    const changeMap = new Map()

    // Crea mappa con solo l'ultima modifica per ogni record
    for (const change of allChanges) {
      const key = `${change.table_name}:${change.record_id}`
      if (!changeMap.has(key)) {
        changeMap.set(key, change)
      }
    }

    // Elimina tutti i log e inserisci solo quelli filtrati
    await db.local_changes.clear()
    await db.local_changes.bulkAdd(Array.from(changeMap.values()))

    console.log(`Changelog pulito: ridotto da ${allChanges.length} a ${changeMap.size} voci`)
  } catch (error) {
    console.error('Errore nel cleanup del changelog:', error)
  }
}

/**
 * Esporta il log delle modifiche come file separato
 */
export async function exportChangeLog() {
  try {
    // Per id, che cresce sempre: l'ora di una riga ripristinata puo' essere testo
    const changes = await db.local_changes.orderBy('id').toArray()

    const exportData = {
      export_type: 'changelog',
      export_timestamp: new Date().toISOString(),
      changes: changes,
    }

    const jsonString = JSON.stringify(exportData, null, 2)
    const blob = new Blob([jsonString], { type: 'application/json' })
    const filename = `changelog_${giornoLocale()}.json`

    return {
      success: true,
      blob,
      filename,
      changes_count: changes.length,
    }
  } catch (error) {
    console.error('Errore esportazione changelog:', error)
    return {
      success: false,
      error: error.message,
    }
  }
}

/**
 * Exports database to SQLite format and triggers download via browser
 * @param {string} [customFilename] - Optional custom filename
 * @returns {Promise<boolean>} Success status
 */
export async function downloadDatabaseExport(customFilename = null) {
  const result = await exportDatabaseToSqlite(customFilename)

  if (result.success) {
    // Trigger download
    const url = URL.createObjectURL(result.blob)
    const a = document.createElement('a')
    a.href = url
    a.download = result.filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)

    // Create and download log file
    const logData = await createExportLog(result.metadata, null)
    const logBlob = new Blob([JSON.stringify(logData, null, 2)], { type: 'application/json' })
    const logUrl = URL.createObjectURL(logBlob)
    const logA = document.createElement('a')
    logA.href = logUrl
    logA.download = `export_log_${result.metadata.timestamp}.json`
    document.body.appendChild(logA)
    logA.click()
    document.body.removeChild(logA)
    URL.revokeObjectURL(logUrl)

    return true
  }

  throw new Error(result.error || 'Export failed')
}

/**
 * Exports data for a single member and their payment history
 * @param {number} socioId - ID of the member to export
 * @returns {Promise<Object>} Export result for single member
 */
export async function exportSocioToSqlite(socioId) {
  try {
    // Get socio data
    const socio = await getSocioById(socioId)
    if (!socio) {
      throw new Error('Socio not found')
    }

    // Get tesseramenti data
    const tesseramenti = await getTesseramentiBySocioId(socioId)

    const timestamp = generateTimestamp()
    const filename = `socio_${socio.id}_${socio.cognome}_${socio.nome}_${timestamp}.sqlite`.replace(
      /\s+/g,
      '_',
    )

    // Initialize sql.js
    const SQL = await caricaSqlJs()

    // Create new SQLite database
    const sqliteDb = new SQL.Database()

    // Create tables
    sqliteDb.run(`
      CREATE TABLE Soci (
        id INTEGER PRIMARY KEY,
        cognome TEXT,
        nome TEXT,
        data_nascita TEXT,
        luogo_nascita TEXT,
        gruppo_appartenenza TEXT,
        data_prima_iscrizione INTEGER,
        note TEXT
      )
    `)

    sqliteDb.run(`
      CREATE TABLE Tesseramenti (
        id_tesseramento TEXT PRIMARY KEY,
        id_socio INTEGER,
        anno INTEGER,
        data_pagamento TEXT,
        quota_pagata REAL,
        numero_ricevuta INTEGER,
        numero_blocchetto INTEGER,
        FOREIGN KEY (id_socio) REFERENCES Soci (id)
      )
    `)

    // Insert socio data
    const sociStmt = sqliteDb.prepare(
      'INSERT INTO Soci (id, cognome, nome, data_nascita, luogo_nascita, gruppo_appartenenza, data_prima_iscrizione, note, deceduto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    sociStmt.run([
      socio.id,
      socio.cognome || null,
      socio.nome || null,
      socio.data_nascita || null,
      socio.luogo_nascita || null,
      socio.gruppo_appartenenza || null,
      socio.data_prima_iscrizione || null,
      socio.note || null,
      isDeceduto(socio) ? 1 : null,
    ])
    sociStmt.free()

    // Insert tesseramenti data
    const tessStmt = sqliteDb.prepare(
      'INSERT INTO Tesseramenti (id_tesseramento, id_socio, anno, data_pagamento, quota_pagata, numero_ricevuta, numero_blocchetto) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )

    for (const tess of tesseramenti) {
      tessStmt.run([
        tess.id_tesseramento,
        tess.id_socio,
        tess.anno,
        tess.data_pagamento || null,
        // 0 euro resta 0: con || diventava "senza importo"
        tess.quota_pagata ?? null,
        tess.numero_ricevuta || null,
        tess.numero_blocchetto || null,
      ])
    }
    tessStmt.free()

    // Get binary data and create blob
    const binaryArray = sqliteDb.export()
    const blob = new Blob([binaryArray], { type: 'application/octet-stream' })

    sqliteDb.close()

    return {
      success: true,
      blob,
      filename,
      socio,
      tesseramenti_count: tesseramenti.length,
    }
  } catch (error) {
    console.error('Single socio export failed:', error)
    return {
      success: false,
      error: error.message,
    }
  }
}

/**
 * Downloads export for a single member
 * @param {number} socioId - ID of the member to export
 * @returns {Promise<boolean>} Success status
 */
export async function downloadSocioExport(socioId) {
  const result = await exportSocioToSqlite(socioId)

  if (result.success) {
    const url = URL.createObjectURL(result.blob)
    const a = document.createElement('a')
    a.href = url
    a.download = result.filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    return true
  }

  throw new Error(result.error || 'Export failed')
}

/**
 * Adds a new payment record for a member
 * @param {object} paymentData - The payment data to insert
 * @param {number|string} paymentData.id_socio - ID of the member
 * @param {number} paymentData.anno - Year of the payment
 * @param {number} paymentData.quota_pagata - Amount paid
 * @param {string} paymentData.data_pagamento - Date of payment (YYYY-MM-DD)
 * @param {number} paymentData.numero_ricevuta - Receipt number
 * @param {number} paymentData.numero_blocchetto - Block number
 * @returns {Promise<string>} ID of the created payment record
 */
export async function addTesseramento(paymentData) {
  try {
    const id_tesseramento = crypto.randomUUID()

    // Convert id_socio to number if it's a string
    const numericIdSocio =
      typeof paymentData.id_socio === 'string'
        ? parseInt(paymentData.id_socio, 10)
        : paymentData.id_socio

    if (isNaN(numericIdSocio)) {
      throw new Error('Invalid id_socio: must be a valid number')
    }

    const paymentRecord = {
      id_tesseramento,
      id_socio: numericIdSocio,
      anno: paymentData.anno,
      quota_pagata: paymentData.quota_pagata,
      data_pagamento: paymentData.data_pagamento,
      numero_ricevuta: paymentData.numero_ricevuta,
      numero_blocchetto: paymentData.numero_blocchetto,
    }

    await db.tesseramenti.add(paymentRecord)

    // Log the change for tracking
    await logLocalChange('tesseramenti', id_tesseramento, 'create', null, paymentRecord)

    return id_tesseramento
  } catch (error) {
    console.error('Error adding tesseramento:', error)
    throw new Error(`Failed to add payment record: ${error.message}`)
  }
}

/**
 * Registra piu' anni di un socio nello stesso momento: o tutti o nessuno. Un anno gia'
 * pagato ferma tutto, cosi' un doppio clic non registra due volte la stessa quota.
 * @param {object} dati - i campi di addTesseramento, senza `anno`
 * @param {Array<number>} anni
 * @returns {Promise<void>}
 */
export async function addTesseramenti(dati, anni) {
  await db.transaction('rw', db.tesseramenti, db.local_changes, async () => {
    const giaPagato = await findExistingPaymentYear(dati.id_socio, anni)
    if (giaPagato) throw new Error(`la quota ${giaPagato} è già registrata`)
    for (const anno of anni) await addTesseramento({ ...dati, anno })
  })
}

/**
 * Crea un socio e il suo primo pagamento nello stesso momento: se il pagamento non si
 * salva non resta un socio a meta', che riprovando diventerebbe doppio.
 * @param {object} socioData - come addSocio
 * @param {object} pagamento - come addTesseramento, senza `id_socio`
 * @returns {Promise<number>} id del socio creato
 */
export async function addSocioConPagamento(socioData, pagamento) {
  return db.transaction('rw', db.soci, db.tesseramenti, db.local_changes, async () => {
    const id = await addSocio(socioData)
    await addTesseramento({ ...pagamento, id_socio: id })
    return id
  })
}

/**
 * Deletes payment records for a specific member, receipt, and years
 * @param {number|string} socioId - ID of the member
 * @param {number} numeroRicevuta - Receipt number
 * @param {Array<number>} anni - Array of years to delete
 * @returns {Promise<number>} Number of deleted records
 */
export async function deleteTesseramentiByReceipt(socioId, numeroRicevuta, anni) {
  try {
    const numericSocioId = typeof socioId === 'string' ? parseInt(socioId, 10) : socioId
    if (isNaN(numericSocioId)) throw new Error('Invalid socioId')
    // Senza un numero di ricevuta vero non si cancella niente (Number(null) sarebbe 0)
    if (
      numeroRicevuta === null ||
      numeroRicevuta === undefined ||
      numeroRicevuta === '' ||
      !Number.isFinite(Number(numeroRicevuta))
    ) {
      return 0
    }

    const tesseramentiToDelete = await db.tesseramenti
      .where('id_socio')
      .equals(numericSocioId)
      // Numeri a confronto come numeri: una ricevuta salvata come testo ("12") non sfugge
      .and(
        (t) =>
          t.numero_ricevuta !== null &&
          t.numero_ricevuta !== undefined &&
          t.numero_ricevuta !== '' &&
          Number(t.numero_ricevuta) === Number(numeroRicevuta) &&
          anni.map(Number).includes(Number(t.anno)),
      )
      .toArray()

    if (tesseramentiToDelete.length === 0) return 0

    const idsToDelete = tesseramentiToDelete.map((t) => t.id_tesseramento)

    await db.tesseramenti.bulkDelete(idsToDelete)

    // Log deletion for each record
    for (const tess of tesseramentiToDelete) {
      await logLocalChange('tesseramenti', tess.id_tesseramento, 'delete', tess, null)
    }

    return idsToDelete.length
  } catch (error) {
    console.error('Error deleting tesseramenti by receipt:', error)
    throw new Error(`Failed to delete payments: ${error.message}`)
  }
}

/**
 * Adds a new member to the database
 * @param {object} socioData - The member data to insert
 * @param {string} socioData.cognome - Last name
 * @param {string} socioData.nome - First name
 * @param {string} socioData.data_nascita - Date of birth (YYYY-MM-DD)
 * @param {string} socioData.luogo_nascita - Place of birth
 * @param {string} socioData.gruppo_appartenenza - Membership group
 * @param {number} [socioData.data_prima_iscrizione] - First registration year
 * @param {string} [socioData.note] - Notes
 * @returns {Promise<number>} ID of the created member
 */
export async function addSocio(socioData) {
  if (!socioData || typeof socioData !== 'object') {
    throw new Error('Invalid socioData: must be an object')
  }

  if (!socioData.cognome || !socioData.nome) {
    throw new Error('Invalid socioData: cognome and nome are required')
  }

  try {
    // Id e scrittura insieme: con due schede aperte due soci non prendono lo stesso numero
    const socioRecord = await db.transaction('rw', db.soci, async () => {
      const ids = await db.soci.toCollection().primaryKeys()
      const record = {
        id: Math.max(0, ...ids.map(Number)) + 1,
        cognome: socioData.cognome,
        nome: socioData.nome,
        data_nascita: socioData.data_nascita,
        luogo_nascita: socioData.luogo_nascita,
        gruppo_appartenenza: socioData.gruppo_appartenenza,
        data_prima_iscrizione: socioData.data_prima_iscrizione || new Date().getFullYear(),
        note: socioData.note || '',
      }
      await db.soci.add(record)
      return record
    })
    const newId = socioRecord.id

    // Log the change for tracking
    await logLocalChange('soci', newId, 'create', null, socioRecord)

    return newId
  } catch (error) {
    console.error('Error adding socio:', error)
    throw new Error(`Failed to add member: ${error.message}`)
  }
}

// Eta' e minorenni: le regole stanno solo in utils/payment.js. Qui si riesportano
// per chi le importa ancora da db.js.
export { calculateAgeInYear, isExemptFromPayment }

// Stato delle quote di un socio per l'anno in corso: arretrati e "da reiscrivere"
export async function getStatoQuote(socioId) {
  const nessuno = { arretrati: [], daReiscrivere: false }
  try {
    // Convert socioId to number if it's a string
    const numericId = typeof socioId === 'string' ? parseInt(socioId, 10) : socioId
    if (isNaN(numericId)) return nessuno

    const currentYear = new Date().getFullYear()

    // Get all tesseramenti for this socio
    const tesseramenti = await db.tesseramenti.where('id_socio').equals(numericId).toArray()
    const paidYears = tesseramenti.map((t) => t.anno)
    const socio = await db.soci.get(numericId)

    if (!socio) return nessuno

    // Use shared utility for calculation
    const { arretrati, daReiscrivere } = calculatePaymentStatus(socio, paidYears, currentYear)
    return { arretrati, daReiscrivere }
  } catch (error) {
    console.error('Error getting arretrati:', error)
    // Return empty status instead of throwing to prevent crashes
    return nessuno
  }
}

/**
 * Checks if one or more payments already exist for a specific member in given years.
 * @param {number|string} socioId The ID of the member.
 * @param {Array<number>} years An array of years to check.
 * @returns {Promise<number|null>} Returns the first year found that already has a payment, or null if none exist.
 */
export async function findExistingPaymentYear(socioId, years) {
  // Convert socioId to number if it's a string
  const numericId = typeof socioId === 'string' ? parseInt(socioId, 10) : socioId
  if (isNaN(numericId)) return null

  for (const year of years) {
    const count = await db.tesseramenti.where({ id_socio: numericId, anno: year }).count()
    if (count > 0) {
      return year // Return the first year that already exists
    }
  }
  return null // All clear
}

/**
 * Filtro maggiorenni / minorenni dei report: l'eta' si conta nell'anno del report e dal solo
 * anno di nascita (isMinorenne). Chi non ha una data di nascita valida resta fuori da entrambi.
 * @param {object} socio
 * @param {string} ageCategory - 'tutti', 'maggiorenni' o 'minorenni'
 * @param {number} anno
 * @returns {boolean}
 */
function passaFiltroEta(socio, ageCategory, anno) {
  if (ageCategory !== 'maggiorenni' && ageCategory !== 'minorenni') return true
  if (!socio.data_nascita || isNaN(new Date(socio.data_nascita))) return false
  return isMinorenne(socio.data_nascita, anno) === (ageCategory === 'minorenni')
}

/**
 * Generates a list of new members for a specific year with age category filters
 * @param {number} year - The year to check for new members
 * @param {string} ageCategory - Filter: 'tutti', 'maggiorenni', or 'minorenni'
 * @returns {Promise<Array>} Array of new members for the year
 */
export async function getNewMembersByYear(year, ageCategory = 'tutti') {
  try {
    const [allMembers, tesseramenti] = await Promise.all([
      db.soci.toArray(),
      db.tesseramenti.toArray(),
    ])
    const anniPagati = anniPagatiPerSocio(tesseramenti)
    const anno = Number(year)

    // Nuovo: primo anno di iscrizione, con la definizione del glossario (utils/iscrizione.js)
    // I deceduti non compaiono (Cioti, 22 dicembre 2026)
    return senzaDeceduti(allMembers)
      .filter((member) => isNuovo(member, anniPagati.get(Number(member.id)) || [], anno))
      .filter((member) => passaFiltroEta(member, ageCategory, anno))
      .map((member) => ({
        ...member,
        primo_anno: anno,
        tesseramenti: tesseramenti.filter(
          (t) => Number(t.id_socio) === Number(member.id) && Number(t.anno) === anno,
        ),
      }))
  } catch (error) {
    console.error('Error getting new members by year:', error)
    throw new Error(`Errore nel recupero dei nuovi soci per l'anno ${year}: ${error.message}`)
  }
}

/**
 * Generates a complete list of all payments with age category filters
 * @param {string} ageCategory - Filter: 'tutti', 'maggiorenni', or 'minorenni'
 * @param {number} [anno] - Anno in cui si conta l'eta' (quello scelto nei report; di default l'anno in corso)
 * @returns {Promise<Array>} Array of all payments with member info
 */
export async function getCompletePaymentList(
  ageCategory = 'tutti',
  anno = new Date().getFullYear(),
) {
  try {
    // Get all payments with member info
    const allPayments = await db.tesseramenti.toArray()
    const sociMap = new Map()

    // Get all soci data for lookup
    const allSoci = await db.soci.toArray()
    allSoci.forEach((socio) => sociMap.set(socio.id, socio))

    const filteredPayments = []

    for (const payment of allPayments) {
      const socio = sociMap.get(payment.id_socio)

      if (socio) {
        // Apply age filter
        const includePayment = passaFiltroEta(socio, ageCategory, anno)

        if (includePayment) {
          filteredPayments.push({
            ...payment,
            socio: socio,
          })
        }
      }
    }

    // Sort by socio name and then by year
    return filteredPayments.sort((a, b) => {
      // Due omonimi non si mescolano: ognuno con i suoi anni di fila
      return confrontaNomi(a.socio, b.socio) || a.socio.id - b.socio.id || a.anno - b.anno
    })
  } catch (error) {
    console.error('Error getting complete payment list:', error)
    throw new Error(`Errore nel recupero della lista completa dei pagamenti: ${error.message}`)
  }
}

/**
 * Generates a list of members by membership group with age and payment status filters.
 * I deceduti non compaiono (Cioti, 22 dicembre 2026).
 * @param {string} gruppo - The membership group to filter by (optional)
 * @param {string} ageCategory - Filter: 'tutti', 'maggiorenni', or 'minorenni'
 * @param {string} paymentStatus - Filter: 'tutti', 'in_regola', or 'non_in_regola'
 * @param {number} [referenceYear] - The year to use for payment status calculation (defaults to current year)
 * @returns {Promise<Array>} Array of members by group
 */
export async function getMembersByGroup(
  gruppo = null,
  ageCategory = 'tutti',
  paymentStatus = 'tutti',
  referenceYear = null,
) {
  try {
    const targetYear = referenceYear || new Date().getFullYear()
    console.log('getMembersByGroup called with:', {
      gruppo,
      ageCategory,
      paymentStatus,
      targetYear,
    })

    let sociQuery = db.soci.toCollection()

    // Apply group filter
    if (gruppo && gruppo !== 'Tutti') {
      sociQuery = sociQuery.filter((socio) => socio.gruppo_appartenenza === gruppo)
    }

    const soci = senzaDeceduti(await sociQuery.toArray())
    console.log('Soci found after group filter:', soci.length)

    const result = []

    for (const socio of soci) {
      // Apply age filter
      const includeMember = passaFiltroEta(socio, ageCategory, targetYear)

      console.log(`Socio ${socio.cognome} ${socio.nome}: age filter = ${includeMember}`)

      if (!includeMember) continue

      // Get payment info
      const payments = await getTesseramentiBySocioId(socio.id)
      const paidYears = payments.map((p) => p.anno)

      // Calculate status using shared utility - uses the selected reference year
      const status = calculatePaymentStatus(socio, paidYears, targetYear)
      const isInRegola = inRegolaNellAnno(socio, paidYears.map(Number), targetYear)

      // Apply payment status filter
      let includeByPaymentStatus = true
      if (paymentStatus === 'in_regola') {
        includeByPaymentStatus = isInRegola === true
      } else if (paymentStatus === 'non_in_regola') {
        includeByPaymentStatus = isInRegola === false
      }

      console.log(
        `Socio ${socio.cognome} ${socio.nome}: payment status filter = ${includeByPaymentStatus} (isInRegola: ${isInRegola})`,
      )

      if (includeByPaymentStatus) {
        result.push({
          ...socio,
          tesseramenti: payments,
          anni_pagati: paidYears.sort((a, b) => a - b),
          in_regola: isInRegola,
          arretrati: status.arretrati,
        })
      }
    }

    console.log('Final result after all filters:', result.length)

    // Sort by group and then by name
    return result.sort((a, b) => {
      const groupCompare = (a.gruppo_appartenenza || '').localeCompare(b.gruppo_appartenenza || '')
      if (groupCompare !== 0) return groupCompare
      return confrontaNomi(a, b)
    })
  } catch (error) {
    console.error('Error getting members by group:', error)
    throw new Error(`Errore nel recupero dei soci per gruppo: ${error.message}`)
  }
}

/**
 * Calculates the number of enrolled members per group for a specific year
 * @param {number} year - The year to calculate counts for
 * @returns {Promise<Array>} Array of objects { group, count } sorted by count descending
 */
export async function getGroupCountsForYear(year) {
  try {
    const [allSoci, tesseramenti] = await Promise.all([
      db.soci.toArray(),
      db.tesseramenti.toArray(),
    ])
    const anniPagati = anniPagatiPerSocio(tesseramenti)
    const numericYear = Number(year)
    const counts = {}

    // Iscritto: in regola nell'anno, con la definizione del glossario (utils/iscrizione.js)
    for (const socio of allSoci) {
      if (!isIscritto(socio, anniPagati.get(Number(socio.id)) || [], numericYear)) continue
      // Normalize: trim and uppercase; senza manicchia si chiama come negli altri PDF
      const group = socio.gruppo_appartenenza
        ? socio.gruppo_appartenenza.trim().toUpperCase()
        : SENZA_MANICCHIA
      counts[group] = (counts[group] || 0) + 1
    }

    // Convert to array and sort by count descending
    return Object.entries(counts)
      .map(([group, count]) => ({ group, count }))
      .sort((a, b) => b.count - a.count)
  } catch (error) {
    console.error('Error getting group counts:', error)
    throw new Error(`Errore nel calcolo dei totali per gruppo: ${error.message}`)
  }
}

/**
 * Soci attivi negli ultimi 5 anni: iscritti in almeno un anno (pagato o minorenne esente).
 * @param {number} targetYear - The reference year (end of the 5-year window)
 * @returns {Promise<Array>} List of active members with payment history
 */
export async function getActiveMembersLast5Years(targetYear) {
  try {
    const startWindow = targetYear - 4

    // 1. Get all payments (for history and filtering)
    const allTesseramenti = await db.tesseramenti.toArray()
    const paymentsMap = new Map() // socioId -> Set(years)
    allTesseramenti.forEach((t) => {
      if (!paymentsMap.has(t.id_socio)) paymentsMap.set(t.id_socio, new Set())
      paymentsMap.get(t.id_socio).add(t.anno)
    })

    // 2. Get all soci
    const allSoci = await db.soci.toArray()

    const activeMembers = allSoci
      .filter((socio) => {
        // Iscritto in un anno della finestra: pagato, o minorenne esente (conta come
        // pagato, Cioti 10 novembre 2026). Stessa regola del Report su misura.
        // Un socio segnato come deceduto non e' tra i soci attivi
        if (isDeceduto(socio)) return false
        const paidYears = [...(paymentsMap.get(socio.id) || [])]
        return iscrittoTraAnni(socio, paidYears, startWindow, targetYear)
      })
      .map((socio) => {
        // Build History similar to voting report
        const history = {}
        const yearsToCheck = []
        for (let i = 0; i < 5; i++) {
          yearsToCheck.push(targetYear - i) // T, T-1, T-2, T-3, T-4
        }
        // User might want to see T-5 as well if strict "last 5" means excluding current?
        // Usually "last 5 years" includes current.
        // Let's match the columns: T-4 to T.
        // Actually, let's match the columns of the Voting Report for consistency (T-5 to T)?
        // Voting Report has 6 columns: T-5, T-4, T-3, T-2, T-1, T.
        // Let's exclude T-5 if the window is strict. But more info is better.
        // Let's show T-5 to T (6 years) for context.

        const paidYears = paymentsMap.get(socio.id) || new Set()

        // Loop T-5 to T
        for (let y = targetYear - 5; y <= targetYear; y++) {
          history[y] = paidYears.has(y)
        }

        return {
          ...socio,
          paymentHistory: history,
        }
      })

    // Sort by Group, then Surname
    return activeMembers.sort((a, b) => {
      const groupCompare = (a.gruppo_appartenenza || '').localeCompare(b.gruppo_appartenenza || '')
      if (groupCompare !== 0) return groupCompare
      return confrontaNomi(a, b)
    })
  } catch (error) {
    console.error('Error getting active members last 5 years:', error)
    throw new Error(`Errore nel recupero soci attivi: ${error.message}`)
  }
}

/**
 * Calcola le statistiche annuali per i grafici
 * @param {number} startYear - Anno di inizio (opzionale, default: 5 anni fa)
 * @param {number} endYear - Anno di fine (opzionale, default: anno corrente)
 * @returns {Promise<Array>} Array di oggetti { year, total, newMembers, lostMembers }
 */
/**
 * Computes the earliest year of activity (registration or payment) in the database.
 * @returns {Promise<number>} The earliest year found, or current year - 10 if no data.
 */
export async function getEarliestActivityYear() {
  try {
    const currentYear = new Date().getFullYear()
    let minYear = currentYear

    // Check Soci data_prima_iscrizione
    const soci = await db.soci.toArray()
    soci.forEach((s) => {
      if (s.data_prima_iscrizione && s.data_prima_iscrizione > 1900) {
        if (s.data_prima_iscrizione < minYear) minYear = s.data_prima_iscrizione
      }
    })

    // Check Tesseramenti anno
    const tesseramenti = await db.tesseramenti.toArray()
    tesseramenti.forEach((t) => {
      if (t.anno && t.anno > 1900) {
        if (t.anno < minYear) minYear = t.anno
      }
    })

    // Safety implementation limit: Don't go back before 1950 to avoid glitches
    return Math.max(minYear, 1950)
  } catch (error) {
    console.error('Error finding earliest activity year:', error)
    return new Date().getFullYear() - 10
  }
}

/**
 * Calcola le statistiche annuali per i grafici
 * @param {number} [startYear] - Anno di inizio (opzionale)
 * @param {number} [endYear] - Anno di fine (opzionale)
 * @returns {Promise<Array>} Array di oggetti { year, total, newMembers, returningMembers, lostMembers },
 *   calcolati da calcolaStatisticheAnnuali in src/utils/statistiche.js
 */
export async function getYearlyStats(startYear, endYear) {
  try {
    const start = startYear || (await getEarliestActivityYear())
    const end = endYear || new Date().getFullYear()
    const [soci, tesseramenti] = await Promise.all([db.soci.toArray(), db.tesseramenti.toArray()])
    return calcolaStatisticheAnnuali(soci, tesseramenti, start, end)
  } catch (error) {
    console.error('Error calculating yearly stats:', error)
    throw new Error('Errore nel calcolo delle statistiche annuali')
  }
}

/**
 * Retrieves demographic statistics for a specific year
 * @param {number} year - The reference year
 * @returns {Promise<Object>} Stats object (ageGroups, places, total)
 */
export async function getDemographicStats(year) {
  try {
    const allSoci = await db.soci.toArray()
    const allTesseramenti = await db.tesseramenti.toArray()

    // Create quick lookup for payments
    const paymentsMap = new Map()
    allTesseramenti.forEach((t) => {
      if (!paymentsMap.has(t.id_socio)) paymentsMap.set(t.id_socio, new Set())
      paymentsMap.get(t.id_socio).add(t.anno)
    })

    const enrolledSoci = []

    // Filter enrolled members
    for (const socio of allSoci) {
      let isEnrolled = false
      if (paymentsMap.has(socio.id) && paymentsMap.get(socio.id).has(year)) {
        isEnrolled = true
      } else if (isExemptFromPayment(socio, year)) {
        // Check valid registration
        if (socio.data_prima_iscrizione && socio.data_prima_iscrizione <= year) {
          isEnrolled = true
        }
      }

      if (isEnrolled) enrolledSoci.push(socio)
    }

    // Calculate Stats
    const stats = {
      total: enrolledSoci.length,
      ageGroups: {
        'Under 18': 0,
        '18-35': 0,
        '36-50': 0,
        '51-65': 0,
        'Over 65': 0,
        'N/D': 0,
      },
      places: {},
    }

    enrolledSoci.forEach((socio) => {
      // Age Stats
      const age = calculateAgeInYear(socio.data_nascita, year)
      if (age >= 150) stats.ageGroups['N/D']++
      else if (isMinorenne(socio.data_nascita, year)) stats.ageGroups['Under 18']++
      else if (age <= 35) stats.ageGroups['18-35']++
      else if (age <= 50) stats.ageGroups['36-50']++
      else if (age <= 65) stats.ageGroups['51-65']++
      else stats.ageGroups['Over 65']++

      // Place Stats
      let place = socio.luogo_nascita ? socio.luogo_nascita.trim().toUpperCase() : 'NON SPECIFICATO'
      if (place === '') place = 'NON SPECIFICATO'
      stats.places[place] = (stats.places[place] || 0) + 1
    })

    // Sort Places (Top 10)
    const sortedPlaces = Object.entries(stats.places)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .reduce((obj, [key, val]) => {
        obj[key] = val
        return obj
      }, {})

    // Calculate "Altri"
    const topPlacesCount = Object.values(sortedPlaces).reduce((a, b) => a + b, 0)
    const otherCount = stats.total - topPlacesCount
    if (otherCount > 0) sortedPlaces['ALTRI'] = otherCount

    stats.places = sortedPlaces

    return stats
  } catch (error) {
    console.error('Error calculating demographic stats:', error)
    throw new Error('Errore calcolo statistiche demografiche')
  }
}

/**
 * Retrieves economic statistics for a specific year
 * @param {number} year - The reference year
 * @returns {Promise<Object>} Economic stats (totalRevenue, averageQuota, groupBreakdown)
 */
export async function getEconomicStats(year) {
  try {
    const tesseramenti = await db.tesseramenti.where({ anno: year }).toArray()
    const allSoci = await db.soci.toArray()
    const sociMap = new Map(allSoci.map((s) => [s.id, s]))

    const stats = {
      totalRevenue: 0,
      totalPayments: tesseramenti.length,
      totalStandardQuotas: 0,
      totalPenaltyQuotas: 0,
      otherQuotas: 0,
      averageQuota: 0,
      groupBreakdown: {},
    }

    tesseramenti.forEach((t) => {
      const quota = Number(t.quota_pagata) || 0
      stats.totalRevenue += quota

      // Logic for split quotas
      if (quota > 0 && quota <= 15) {
        stats.totalStandardQuotas += quota
      } else if (quota >= 25) {
        stats.totalPenaltyQuotas += quota
      } else if (quota > 0) {
        stats.otherQuotas += quota
      }

      const socio = sociMap.get(t.id_socio)
      if (socio) {
        const group = socio.gruppo_appartenenza || 'Non specificato'
        stats.groupBreakdown[group] = (stats.groupBreakdown[group] || 0) + quota
      }
    })

    stats.averageQuota =
      stats.totalPayments > 0 ? (stats.totalRevenue / stats.totalPayments).toFixed(2) : 0

    return stats
  } catch (error) {
    console.error('Error calculating economic stats:', error)
    throw new Error('Errore calcolo statistiche economiche')
  }
}

/** Ora di una riga del registro in millisecondi, anche se un ripristino l'ha resa testo. */
const oraRegistro = (ora) => {
  const numero = Number(ora)
  return ora !== null && ora !== '' && Number.isFinite(numero) ? numero : ora
}

/**
 * Returns a list of the most recent database activities
 * @param {number} limit - Max number of items
 * @returns {Promise<Array>} List of events {type, description, timestamp, socioName}
 */
export async function getRecentActivity(limit = 10) {
  try {
    // We'll look at the last N tesseramenti records as they represent "Success"
    // Alternatively, query local_changes for more variety (create soci, etc)
    // Per id, che cresce sempre: dopo un ripristino fatto prima di dicembre 2026 l'ora delle
    // righe e' testo, che nell'indice viene dopo ogni numero e copriva le modifiche nuove
    const changes = await db.local_changes.orderBy('id').reverse().limit(limit).toArray()
    // Di una cancellazione contano i dati di prima (dopo un ripristino new_data e' {})
    const datiDi = (c) =>
      String(c.change_type).toLowerCase() === 'delete' ? c.old_data : c.new_data
    const idSoci = changes
      .filter((c) => c.table_name === 'tesseramenti')
      .map((c) => Number(datiDi(c)?.id_socio))
      .filter(Number.isInteger)
    const nomi = await getNomiSoci(idSoci)
    const di = (c) => {
      const id = Number(datiDi(c)?.id_socio)
      // Il numero di un socio eliminato passa al prossimo nuovo: le righe piu' vecchie della
      // sua creazione sono di un'altra persona
      const diUnAltro = changes.some(
        (x) =>
          x.id > c.id &&
          x.table_name === 'soci' &&
          String(x.change_type).toLowerCase() === 'create' &&
          Number(x.record_id) === id,
      )
      const s = diUnAltro ? null : nomi.get(id)
      return s ? ` di ${[s.cognome, s.nome].filter(Boolean).join(' ')}` : ''
    }

    return changes.map((c) => {
      // Alcune funzioni scrivono il tipo in maiuscolo ('UPDATE', 'DELETE'): la descrizione
      // si sceglie dal tipo in minuscolo.
      const tipo = String(c.change_type || '').toLowerCase()
      let description = ''
      switch (c.table_name) {
        case 'soci':
          description =
            tipo === 'create'
              ? `Registrato nuovo socio: ${c.new_data?.cognome} ${c.new_data?.nome}`
              : tipo === 'delete'
                ? `Eliminato socio: ${c.old_data?.cognome} ${c.old_data?.nome}`
                : `Modificata anagrafica: ${c.new_data?.cognome} ${c.new_data?.nome}`
          break
        case 'tesseramenti':
          description =
            tipo === 'create'
              ? `Registrato pagamento ${c.new_data?.anno}${di(c)}`
              : tipo === 'update'
                ? `Modificata quota ${c.new_data?.anno ?? ''}${di(c)}`.trim()
                : `Cancellato pagamento ${c.old_data?.anno ?? ''}${di(c)}`.trim()
          break
        case 'settings':
          description =
            c.record_id === 'quotePerAnno' ? 'Quote per anno modificate' : 'Impostazioni modificate'
          break
        case 'blocchetti': {
          const verbo = { create: 'Assegnato', delete: 'Eliminato' }[tipo] || 'Modificato'
          description = `${verbo} blocchetto ${datiDi(c)?.numero_blocchetto ?? ''}`.trim()
          break
        }
        case 'manicchie':
          description = `Rinominata manicchia: ${c.old_data?.nome} in ${c.new_data?.nome}`
          break
        case 'correzione':
          description = `Corretti blocchetti e ricevute: ${c.new_data?.pagamenti} pagamenti, ${c.new_data?.blocchetti} blocchetti`
          break
        default:
          description = `${c.change_type} in ${c.table_name}`
      }

      return {
        id: c.id,
        type: tipo,
        timestamp: oraRegistro(c.timestamp),
        description: description,
        data: c.new_data,
      }
    })
  } catch (error) {
    console.error('Error fetching activity:', error)
    return []
  }
}

/**
 * Performs a data quality audit on the database
 * @returns {Promise<Object>} Audit results { summary, details }
 */
export async function getDataAuditStats() {
  try {
    const allSoci = await db.soci.toArray()
    const allTesseramenti = await db.tesseramenti.toArray()
    return controllaDati(allSoci, allTesseramenti, new Date().getFullYear())
  } catch (error) {
    console.error('Audit failed:', error)
    throw new Error('Errore durante il controllo qualità dati')
  }
}

/**
 * Import database from SQLite file, replacing current data
 * @param {File} file - The SQLite file to import
 * @returns {Promise<Object>} Result of import
 */
export async function importDatabaseFromSqlite(file) {
  try {
    const arrayBuffer = await file.arrayBuffer()
    const SQL = await caricaSqlJs()

    // Load DB from file
    const uInt8Array = new Uint8Array(arrayBuffer)
    const sqliteDb = new SQL.Database(uInt8Array)

    // Verify tables exist
    // Simple check
    let sociNelFile = 0
    try {
      sociNelFile = sqliteDb.exec('SELECT count(*) FROM Soci')[0].values[0][0]
    } catch {
      throw new Error('Il file non sembra essere un database valido o manca la tabella Soci.')
    }
    // Un file senza soci sostituirebbe l'archivio con il vuoto
    if (!sociNelFile) {
      throw new Error('Il file non contiene soci: i dati attuali restano come sono.')
    }
    // Un file rovinato a meta' si apre lo stesso: meglio saperlo prima di svuotare l'archivio
    let integro = false
    try {
      integro = sqliteDb.exec('PRAGMA integrity_check')[0]?.values[0]?.[0] === 'ok'
    } catch {
      // illeggibile: rovinato
    }
    if (!integro) {
      throw new Error(
        'Il file del backup è rovinato: i dati attuali restano come sono. Prova con la copia di un altro giorno.',
      )
    }
    // Tabelle che un file vecchio o un database iniziale non ha: quelle dell'app restano
    const haTabella = (nome) =>
      sqliteDb.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [nome])
        .length > 0
    const haImpostazioni = haTabella('Settings')

    // Check version if Metadata exists
    try {
      const res = sqliteDb.exec("SELECT value FROM Metadata WHERE key = 'schema_version'")
      if (res.length > 0 && res[0].values.length > 0) {
        console.log('Importing database schema version:', res[0].values[0][0])
      }
    } catch {
      console.log('No metadata table found, assuming legacy backup')
    }

    // Clear current Dexie DB
    await db.transaction(
      'rw',
      db.soci,
      db.tesseramenti,
      db.local_changes,
      db.settings,
      db.blocchetti,
      async () => {
        await db.soci.clear()
        await db.tesseramenti.clear()
        await db.local_changes.clear()
        // Senza la tabella Settings nel file le impostazioni (quote, sfondo della tessera,
        // manicchie) restano: prima venivano cancellate e non tornavano
        if (haImpostazioni) await db.settings.clear()

        // --- IMPORT SOCI ---
        const sociResult = sqliteDb.exec('SELECT * FROM Soci')
        if (sociResult.length > 0) {
          const columns = sociResult[0].columns
          const values = sociResult[0].values

          const sociObjects = values.map((row) => {
            const obj = {}
            columns.forEach((col, i) => {
              obj[col] = row[i]
            })
            return obj
          })

          await db.soci.bulkAdd(sociObjects)
        }

        // --- IMPORT TESSERAMENTI ---
        const tessResult = sqliteDb.exec('SELECT * FROM Tesseramenti')
        if (tessResult.length > 0) {
          const columns = tessResult[0].columns
          const values = tessResult[0].values

          const tessObjects = values.map((row) => {
            const obj = {}
            columns.forEach((col, i) => {
              obj[col] = row[i]
            })
            return obj
          })

          await db.tesseramenti.bulkAdd(tessObjects)
        }

        // Le tabelle che un backup vecchio non ha si saltano; se ci sono ma non si leggono,
        // l'errore annulla tutto e i dati di prima restano
        const righe = (tabella) => {
          const [risultato] = sqliteDb.exec(`SELECT * FROM ${tabella}`)
          if (!risultato) return []
          const { columns, values } = risultato
          return values.map((riga) => Object.fromEntries(columns.map((c, i) => [c, riga[i]])))
        }
        const daJson = (valore) => {
          if (!valore) return valore
          try {
            return JSON.parse(valore)
          } catch {
            return valore // testo semplice
          }
        }

        // --- IMPORT SETTINGS ---
        if (haImpostazioni) {
          await db.settings.bulkAdd(
            righe('Settings').map((r) => ({ ...r, value: daJson(r.value) })),
          )
        }

        // --- IMPORT BLOCCHETTI ---
        // Un backup vecchio senza la tabella lascia i blocchetti come sono
        if (haTabella('Blocchetti')) {
          await db.blocchetti.clear()
          await db.blocchetti.bulkAdd(righe('Blocchetti'))
        }

        // --- IMPORT LOCAL CHANGES ---
        if (haTabella('LocalChanges')) {
          await db.local_changes.bulkAdd(
            righe('LocalChanges').map((r) => ({
              ...r,
              timestamp: oraRegistro(r.timestamp),
              new_data: daJson(r.new_data),
              old_data: daJson(r.old_data),
            })),
          )
        }
      },
    )

    sqliteDb.close()

    return { success: true }
  } catch (error) {
    console.error('Import failed:', error)
    return { success: false, error: error.message }
  }
}

/**
 * Wipes the entire database (Factory Reset)
 * @returns {Promise<void>}
 */
export async function wipeDatabase() {
  try {
    await db.transaction(
      'rw',
      db.soci,
      db.tesseramenti,
      db.local_changes,
      db.settings,
      db.blocchetti,
      async () => {
        await db.soci.clear()
        await db.tesseramenti.clear()
        await db.local_changes.clear()
        await db.settings.clear()
        await db.blocchetti.clear()
      },
    )
    console.log('Database wiped successfully')
  } catch (error) {
    console.error('Error wiping database:', error)
    throw new Error('Errore durante il reset del database')
  }
}

/**
 * Reports: Get Churn List (Paid last year, not this year)
 */
export async function getChurnList(year) {
  const [soci, tesseramenti] = await Promise.all([db.soci.toArray(), db.tesseramenti.toArray()])
  return elencoRecupero(soci, tesseramenti, parseInt(year))
}

/**
 * Migrazione dati: normalizza tutti i tesseramenti invertendo numero_blocchetto
 * e numero_ricevuta laddove numero_blocchetto > numero_ricevuta (errore storico).
 * @returns {Promise<number>} numero di record corretti
 */
export async function normalizeDatabaseData() {
  try {
    const allTesseramenti = await db.tesseramenti.toArray()
    const recordsToFix = []

    for (const tess of allTesseramenti) {
      const bNum = Number(tess.numero_blocchetto) || 0
      const rNum = Number(tess.numero_ricevuta) || 0

      // Se entrambi sono validi e il blocchetto è maggiore della ricevuta,
      // significa che nel DB storico i campi sono stati inseriti al contrario.
      if (bNum > 0 && rNum > 0 && bNum > rNum) {
        recordsToFix.push({
          ...tess,
          numero_blocchetto: rNum, // Il più piccolo
          numero_ricevuta: bNum, // Il più grande
        })
      }
    }

    if (recordsToFix.length > 0) {
      await db.tesseramenti.bulkPut(recordsToFix)
      console.log(`Normalizzati ${recordsToFix.length} record in db.tesseramenti`)
    }

    // ORA FIXIAMO LA TABELLA BLOCCHETTI
    // Poiché i dati importati originali avevano il numero ricevuta salvato nel campo blocchetto,
    // la migrazione originale di importazione o l'utente potrebbe aver inserito nella tabella "Blocchetti"
    // dei numeri che in realtà sono Ricevute.
    // L'unica vera identità dei Blocchetti sani risiede nei Tesseramenti (ora guariti).

    const allBlocchettiDB = await db.blocchetti.toArray()
    const validBlocchettiKeys = new Set()

    // Per sapere quali sono i blocchetti VERI, scandagliamo i tesseramenti appena curati:
    const updatedTesseramenti = await db.tesseramenti.toArray()
    for (const t of updatedTesseramenti) {
      validBlocchettiKeys.add(Number(t.numero_blocchetto))
    }

    let deletedBlocchetti = 0

    // Rimuoviamo dalla tabella Blocchetti (fisica) quelli che NON esistono più come blocchetti
    // nei tesseramenti guariti (perché in realtà erano numeri di ricevuta storici).
    for (const b of allBlocchettiDB) {
      const bNum = Number(b.numero_blocchetto)
      // Solo quelli creati in automatico dallo storico: un blocchetto assegnato a mano e
      // ancora senza pagamenti (appena consegnato) non e' un falso e non si cancella
      if (b.assegnato_a === BLOCCHETTO_DA_STORICO && !validBlocchettiKeys.has(bNum)) {
        // Questo blocchetto non esiste nei pagamenti come numero piccolo.
        // Significa che era un falso storico (un record generato dal numero ricevuta alto).
        await db.blocchetti.delete(b.id || bNum)
        deletedBlocchetti++
      }
    }

    // (Opzionale ma utile): potremmo anche voler salvare i veri blocchetti per farli apparire "Assegnati allo storico"
    // Non tocco l'assegnazione per non rompere cose, si vede già dinamicamente nella BlocchettiView.

    console.log(
      `Pulizia Blocchetti Fantasma conclusa: eliminati ${deletedBlocchetti} falsi blocchetti generati dallo storico.`,
    )

    if (recordsToFix.length + deletedBlocchetti > 0) {
      await logLocalChange('correzione', 'blocchetti-ricevute', 'UPDATE', null, {
        pagamenti: recordsToFix.length,
        blocchetti: deletedBlocchetti,
        id_pagamenti: recordsToFix.map((t) => t.id_tesseramento),
      })
    }

    return recordsToFix.length + deletedBlocchetti
  } catch (error) {
    console.error('Errore durante la normalizzazione dati:', error)
    throw new Error(`Errore durante la normalizzazione: ${error.message}`)
  }
}

/**
 * Audit Quote (Rientri / Nuovi Iscritti)
 * Trova i soci che nell'anno richiesto hanno pagato meno della quota attesa (quotaPerAnno),
 * ma che in realtà sono nuovi iscritti oppure "rientri" (non hanno pagato l'anno precedente).
 * @param {number} targetYear L'anno da analizzare
 * @returns {Promise<Array>} Lista di anomalie trovate
 */
export async function getQuotaAuditList(targetYear) {
  try {
    const allSoci = await getAllSociWithTesseramenti()
    const quote = await getQuotePerAnno()
    const anomalies = []

    for (const socio of allSoci) {
      if (!socio.tesseramenti || socio.tesseramenti.length === 0) continue

      // Trova il pagamento per l'anno target
      const targetPayment = socio.tesseramenti.find((t) => t.anno === targetYear)
      if (!targetPayment) continue // Non ha pagato in questo anno

      // Nuovo iscritto o rientro: quota attesa per quell'anno da utils/payment.js
      // (quotaPerAnno). Se ha pagato quella quota (o piu'), va bene.
      const anniPagati = socio.tesseramenti.map((t) => t.anno)
      const tipo = tipoQuota(socio, anniPagati, targetYear)
      const expectedQuota = quotaPerAnno(socio, anniPagati, targetYear, quote)
      const quotaPagata = Number(targetPayment.quota_pagata) || 0
      if (expectedQuota === null || quotaPagata >= expectedQuota) continue

      if (tipo === 'nuovo') {
        anomalies.push({
          socio,
          tesseramento: targetPayment,
          expectedQuota,
          reason: 'Nuovo iscritto: primo pagamento registrato',
        })
      } else if (tipo === 'rientro') {
        anomalies.push({
          socio,
          tesseramento: targetPayment,
          expectedQuota,
          reason: `Rientro (nessun pagamento registrato e maggiorenne nel ${targetYear - 1})`,
        })
      }
    }

    // Ordina per cognome e nome
    return anomalies.sort((a, b) => confrontaNomi(a.socio, b.socio))
  } catch (error) {
    console.error("Errore durante l'Audit Quote:", error)
    throw new Error(`Impossibile generare l'audit delle quote: ${error.message}`)
  }
}

/**
 * Aggiorna la quota pagata per un singolo tesseramento.
 * @param {number|string} id_tesseramento - ID del tesseramento da modificare
 * @param {number} nuova_quota - Il nuovo importo in Euro
 * @returns {Promise<number>} numero di record aggiornati
 */
export async function updateTesseramentoQuota(id_tesseramento, nuova_quota) {
  try {
    let finalId = id_tesseramento
    if (typeof id_tesseramento === 'string' && !isNaN(Number(id_tesseramento))) {
      finalId = Number(id_tesseramento)
    }

    if (!finalId) throw new Error('ID tesseramento non valido')
    // Number('') e' 0: un campo lasciato vuoto non deve azzerare la quota. Lo 0 scritto
    // apposta resta valido.
    const vuota = nuova_quota === null || String(nuova_quota ?? '').trim() === ''
    if (vuota || !(Number(nuova_quota) >= 0)) {
      throw new Error("scrivi l'importo, da 0 in su")
    }

    // Un id di sole cifre puo' essere salvato come testo ("12") o come numero
    let prima = await db.tesseramenti.get(finalId)
    if (!prima && finalId !== id_tesseramento) {
      prima = await db.tesseramenti.get(id_tesseramento)
      if (prima) finalId = id_tesseramento
    }
    if (!prima) {
      throw new Error(`Tesseramento con ID ${finalId} non trovato`)
    }

    const updated = await db.tesseramenti.update(finalId, {
      quota_pagata: Number(nuova_quota),
    })

    // Nel registro delle modifiche, come le altre correzioni: prima non restava traccia
    if (prima.quota_pagata !== Number(nuova_quota)) {
      await logLocalChange('tesseramenti', finalId, 'update', prima, {
        ...prima,
        quota_pagata: Number(nuova_quota),
      })
    }

    return updated
  } catch (error) {
    console.error("Errore durante l'aggiornamento della quota:", error)
    throw new Error(`Impossibile aggiornare la quota: ${error.message}`)
  }
}

/**
 * Elimina un pagamento dalla scheda del socio e registra la modifica nel changelog,
 * come updateSocio e deleteSocio.
 * @param {number|string} id_tesseramento
 * @returns {Promise<void>}
 */
export async function deleteTesseramento(id_tesseramento) {
  const pagamento = await db.tesseramenti.get(id_tesseramento)
  if (!pagamento) {
    throw new Error('Pagamento non trovato: forse è già stato eliminato')
  }
  await db.tesseramenti.delete(id_tesseramento)
  await logLocalChange('tesseramenti', id_tesseramento, 'delete', pagamento, null)
}
