/**
 * Date mostrate in tutta l'app e nei PDF: giorno/mese/anno con due cifre, 01/09/1975
 * (scelta di Cioti, 1 novembre 2026). Un solo posto per il formato: le viste e i PDF
 * passano da qui.
 */

/**
 * @param {string|null|undefined} iso - data salvata, "AAAA-MM-GG" (anche seguita dall'ora)
 * @param {string} [vuota='-'] - testo se la data manca
 * @returns {string} "GG/MM/AAAA"; una data in un altro formato torna com'e'
 */
export function dataItaliana(iso, vuota = '-') {
  if (!iso) return vuota
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso))
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso)
}

/**
 * Il giorno di oggi (o di una data) sull'orologio del computer, "AAAA-MM-GG".
 * toISOString() da' il giorno di Greenwich: tra mezzanotte e l'una (le due d'estate)
 * in Italia e' ancora quello di ieri.
 * @param {Date} [data]
 * @returns {string}
 */
export function giornoLocale(data = new Date()) {
  const due = (n) => String(n).padStart(2, '0')
  return `${String(data.getFullYear()).padStart(4, '0')}-${due(data.getMonth() + 1)}-${due(data.getDate())}`
}

/** Data piu' vecchia accettata per un pagamento: sotto c'e' solo un anno scritto a meta'. */
export const PRIMA_DATA_PAGAMENTO = '1950-01-01'

/**
 * Controlla la data di un pagamento.
 * @param {string} iso - "AAAA-MM-GG"
 * @param {string} [oggi]
 * @returns {string} l'errore a parole, o ''
 */
export function erroreDataPagamento(iso, oggi = giornoLocale()) {
  if (!iso) return 'Data pagamento obbligatoria'
  if (iso < PRIMA_DATA_PAGAMENTO) return "Data pagamento: controlla l'anno"
  if (iso.length > 10 || iso > oggi) return 'Data pagamento nel futuro'
  return ''
}
