/**
 * Testi a confronto, uguale in tutta l'app: ricerche, omonimi e ordine dei nomi.
 */

/**
 * Testo per le ricerche: minuscolo, senza accenti, senza apostrofi e senza spazi doppi.
 * "Nicolò", "Nicolo'" e "nicolo" diventano uguali.
 * @param {unknown} testo
 * @returns {string}
 */
export function normalizzaTesto(testo) {
  return String(testo ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’‘`´]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Cognome e nome di un socio come si scrivono negli elenchi; un dato che manca si salta.
 * @param {{ cognome?: string|null, nome?: string|null }} socio
 * @returns {string}
 */
export const nomeCompleto = (socio) => [socio.cognome, socio.nome].filter(Boolean).join(' ')

const italiano = new Intl.Collator('it', { sensitivity: 'base' })

/**
 * L'ordine alfabetico dei soci, uguale in tutta l'app e nei PDF: cognome, poi nome.
 * "Rossi Zeno" viene prima di "Rossini Anna"; un dato che manca non ferma l'elenco.
 * @param {{ cognome?: string|null, nome?: string|null }} a
 * @param {{ cognome?: string|null, nome?: string|null }} b
 * @returns {number}
 */
export const confrontaNomi = (a, b) =>
  italiano.compare(a.cognome ?? '', b.cognome ?? '') || italiano.compare(a.nome ?? '', b.nome ?? '')
