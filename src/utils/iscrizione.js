/**
 * Iscritto, nuovo, rientro e non rinnovato: le parole di docs/GLOSSARIO.md, una funzione
 * ciascuna. Andamento del tesseramento, report e scheda socio usano queste e non una
 * copia della regola. Eta', esenzione e arretrati stanno in payment.js, il voto in voto.js.
 */
import { annoIscrizione, calculatePaymentStatus, statoAnno } from './payment'

export { annoIscrizione }

/**
 * Iscritto in un anno: socio in regola, cioe' ha pagato oppure e' minorenne ed esente,
 * dall'anno di iscrizione in poi (stato V oppure O di statoAnno).
 * @param {object} socio - con data_nascita e data_prima_iscrizione
 * @param {Array<number>} anniPagati
 * @param {number} anno
 * @returns {boolean}
 */
export function isIscritto(socio, anniPagati, anno) {
  const stato = statoAnno(socio, anniPagati, anno)
  return stato === 'V' || stato === 'O'
}

/**
 * In regola o no in un anno, per i filtri dei report. Chi quell'anno non era ancora
 * iscritto, o non lo e' mai stato (nessun anno dichiarato, nessun pagamento), resta fuori
 * da tutti e due gli elenchi (Cioti, 22 dicembre 2026).
 * @param {object} socio
 * @param {Array<number>} anniPagati
 * @param {number} anno
 * @returns {boolean|null} true in regola, false non in regola, null non ancora iscritto
 */
export function inRegolaNellAnno(socio, anniPagati, anno) {
  if (isIscritto(socio, anniPagati, anno)) return true
  if (annoIscrizione(socio, anniPagati) === null) return null
  return calculatePaymentStatus(socio, anniPagati, anno).inRegola ? null : false
}

/**
 * Iscritto in almeno un anno della finestra da `primo` ad `ultimo` compresi. Gli anni da
 * minorenne esente contano come pagati (Cioti, 10 novembre 2026): e' la regola di
 * "Soci attivi" e del filtro delle tessere "chi non paga da piu' di N anni".
 * @param {object} socio - con data_nascita e data_prima_iscrizione
 * @param {Array<number|string>} anniPagati
 * @param {number} primo
 * @param {number} ultimo
 * @returns {boolean}
 */
export function iscrittoTraAnni(socio, anniPagati, primo, ultimo) {
  const anni = anniPagati.map(Number)
  for (let anno = primo; anno <= ultimo; anno++) {
    if (isIscritto(socio, anni, anno)) return true
  }
  return false
}

/**
 * Nuovo in un anno: iscritto, ed e' il suo anno di iscrizione (il primo tra l'anno
 * dichiarato e il primo pagamento). Chi viene inserito a fine anno e paga dall'anno dopo
 * e' nuovo nell'anno che paga (Cioti, 22 dicembre 2026). Solo l'anno subito dopo: un anno
 * dichiarato piu' vecchio e' di chi c'era gia', con i primi pagamenti non registrati.
 * @param {object} socio
 * @param {Array<number>} anniPagati
 * @param {number} anno
 * @returns {boolean}
 */
export function isNuovo(socio, anniPagati, anno) {
  if (!isIscritto(socio, anniPagati, anno)) return false
  const iscrizione = annoIscrizione(socio, anniPagati)
  return iscrizione === anno || (iscrizione === anno - 1 && !isIscritto(socio, anniPagati, anno - 1))
}

/**
 * Che cosa e' successo a un socio in un anno, rispetto all'anno prima.
 * - 'nuovo': primo anno di iscrizione (isNuovo).
 * - 'rientro': iscritto dopo almeno un anno fuori (anche chi era da reiscrivere).
 * - 'confermato': iscritto anche l'anno prima.
 * - 'non-rinnovato': iscritto l'anno prima ma non in questo.
 * - null: non iscritto ne' quest'anno ne' l'anno prima.
 * @param {object} socio
 * @param {Array<number>} anniPagati
 * @param {number} anno
 * @returns {'nuovo'|'rientro'|'confermato'|'non-rinnovato'|null}
 */
export function movimentoAnno(socio, anniPagati, anno) {
  const prima = isIscritto(socio, anniPagati, anno - 1)
  if (!isIscritto(socio, anniPagati, anno)) return prima ? 'non-rinnovato' : null
  if (isNuovo(socio, anniPagati, anno)) return 'nuovo'
  return prima ? 'confermato' : 'rientro'
}
