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
