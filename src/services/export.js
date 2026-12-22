import jsPDF from 'jspdf'
import * as XLSX from 'xlsx'
import {
  caricaModelloTessera,
  creaPDFTessere,
  ordinePerTaglioAPila,
  testoStampabile,
} from './tessere'
import { db, updateSetting, exportAllSoci, exportAllTesseramenti } from './db'
import {
  calculateAgeInYear,
  calculatePaymentStatus,
  descriviArretrati,
  TESTI_STATO_ANNO,
  isMinorenne,
  statoAnno,
} from '@/utils/payment'
import { annoIscrizione, isNuovo } from '@/utils/iscrizione'
import { dataItaliana, giornoLocale } from '@/utils/data'
import { isDeceduto } from '@/utils/socio'
import { TESTI_DIRITTO_VOTO } from '@/utils/voto'
import { confrontaNomi, nomeCompleto } from '@/utils/testo'
import { VOCI_CONTROLLO } from '@/utils/controlliDati'
import logoUrl from '@/assets/logo_santantoniari.jpg'

/**
 * Carica un'immagine da URL e la converte in Base64
 * @param {string} url - URL dell'immagine
 * @returns {Promise<string>} Base64 Data URL
 */
export const loadImage = (url) => {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'Anonymous'
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      resolve(canvas.toDataURL('image/jpeg'))
    }
    img.onerror = reject
    img.src = url
  })
}

/**
 * Data salvata (AAAA-MM-GG) scritta come 01/09/1975: il formato sta in utils/data.js
 * @param {string} dateStr
 * @returns {string} Data formattata, '-' se manca
 */
export function formatDate(dateStr) {
  return dataItaliana(dateStr)
}

/**
 * Crea un documento PDF con configurazione base
 * @param {string} orientation - 'portrait' o 'landscape'
 * @param {string} format - Formato pagina ('a4', ecc.)
 * @returns {jsPDF} Istanza jsPDF configurata
 */
export function createPDFDocument(orientation = 'landscape', format = 'a4') {
  return new jsPDF({
    orientation,
    unit: 'mm',
    format,
  })
}

// Helvetica ha le lettere dell'Europa occidentale (Windows-1252): le altre (ř, Ș) uscivano
// come segni a caso. Come sulle tessere, diventano la lettera semplice.
const siScrive = (carattere) => /[ -~\u00a0-\u00ff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/.test(carattere)

/** Testo per i PDF a tabella; gli a capo scritti nel dato restano. */
const perPDF = (testo) =>
  String(testo ?? '')
    .split(/\r\n?|\n/)
    .map((riga) => testoStampabile(riga, siScrive).testo)
    .filter(Boolean)
    .join('\n')

// Impaginazione comune dei PDF (mm). I margini valgono sia in verticale sia in orizzontale.
const MARGINE = 12
const MARGINE_BASSO = 14 // spazio lasciato al numero di pagina
const FONT_TABELLA = 10 // 07-output: testo delle tabelle stampate almeno 10 pt (scelta di Cioti, 1 novembre 2026)
// Titolo e data scritti da addPDFHeader, ripetuti nel piede da addPDFFooter
const piediPDF = new WeakMap()
const INTERLINEA = (FONT_TABELLA * 1.15 * 25.4) / 72 // altezza di una riga di testo della tabella

/**
 * Aggiunge header standard al PDF, centrato sulla larghezza della pagina
 * @param {jsPDF} doc - Documento PDF
 * @param {string} titolo - Titolo principale
 * @param {string} sottotitolo - Sottotitolo (opzionale)
 * @param {string} riassunto - Testo riassuntivo (opzionale)
 * @param {string} logoData - Dati Base64 del logo (opzionale)
 * @returns {number} Posizione Y dopo l'header
 */
export function addPDFHeader(doc, titolo, sottotitolo = '', riassunto = '', logoData = null) {
  const [title, subtitle, summary] = [titolo, sottotitolo, riassunto].map(perPDF)
  const larghezzaPagina = doc.internal.pageSize.getWidth()
  const centro = larghezzaPagina / 2
  // Il testo resta fuori dalla fascia del logo, a sinistra, e dal suo riflesso a destra
  const larghezzaTesto = larghezzaPagina - 2 * 36
  let currentY = 18

  if (logoData) {
    try {
      doc.addImage(logoData, 'JPEG', 10, 8, 22, 22)
    } catch (e) {
      console.error('Errore aggiunta logo al PDF', e)
    }
  }

  doc.setTextColor(0, 0, 0)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(16)
  const righeTitolo = doc.splitTextToSize(title, larghezzaTesto)
  doc.text(righeTitolo, centro, currentY, { align: 'center' })
  currentY += righeTitolo.length * 7

  doc.setFont('helvetica', 'normal')
  if (subtitle) {
    doc.setFontSize(11)
    const righe = doc.splitTextToSize(subtitle, larghezzaTesto)
    doc.text(righe, centro, currentY, { align: 'center' })
    currentY += righe.length * 5.5
  }

  if (summary) {
    doc.setFontSize(11)
    doc.setFont('helvetica', 'bold')
    doc.text(summary, centro, currentY, { align: 'center' })
    doc.setFont('helvetica', 'normal')
    currentY += 5.5
  }

  const generationDate = new Date().toLocaleDateString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  doc.setFontSize(8)
  doc.setTextColor(110, 110, 110)
  doc.text(`Generato il: ${generationDate}`, centro, currentY, { align: 'center' })
  doc.setTextColor(0, 0, 0)
  currentY += 4

  // Il piede di ogni pagina ripete titolo e data (07-output): un foglio staccato si
  // riconosce anche senza la prima pagina.
  piediPDF.set(doc, { titolo: String(title).replace(/\s+/g, ' ').trim(), data: generationDate })

  return logoData ? Math.max(currentY, 32) : currentY
}

/**
 * Adatta le larghezze delle colonne allo spazio disponibile, in proporzione
 * @param {Array<{width: number}>} headers
 * @param {number} larghezzaDisponibile - in mm
 * @returns {Array<number>} larghezze in mm
 */
export function adattaColonne(headers, larghezzaDisponibile) {
  const totale = headers.reduce((somma, h) => somma + h.width, 0)
  return headers.map((h) => (h.width * larghezzaDisponibile) / totale)
}

/**
 * Crea una tabella PDF con intestazione e righe, larga quanto la pagina.
 * Le righe crescono se un testo va a capo; l'intestazione si ripete su ogni pagina.
 * @param {jsPDF} doc - Documento PDF
 * @param {Array} headers - Array di oggetti header {text, width, align?, orientation?}
 * @param {Array} rows - Array di righe (ogni riga è un array di valori o {text, color})
 * @param {number} startY - Posizione Y iniziale
 * @param {number} rowHeight - Altezza minima delle righe
 * @returns {number} Posizione Y dopo la tabella
 */
export function createPDFTable(doc, headers, rows, startY, rowHeight = 7) {
  const startX = MARGINE
  const altezzaPagina = doc.internal.pageSize.getHeight()
  const larghezze = adattaColonne(headers, doc.internal.pageSize.getWidth() - 2 * MARGINE)
  const tableWidth = larghezze.reduce((a, b) => a + b, 0)
  const colPositions = [startX]
  larghezze.forEach((w, i) => colPositions.push(colPositions[i] + w))
  // L'allineamento dipende dalla larghezza dichiarata, non da quella adattata
  const allineamento = headers.map((h) => h.align || (h.width <= 25 ? 'center' : 'left'))
  const xTesto = (i) =>
    allineamento[i] === 'center' ? colPositions[i] + larghezze[i] / 2 : colPositions[i] + 2

  let currentY = startY

  let headerRowHeight = rowHeight + 1
  doc.setFontSize(FONT_TABELLA)
  doc.setFont('helvetica', 'bold')
  headers.forEach((h) => {
    if (h.orientation === 'vertical') {
      const textW = (doc.getStringUnitWidth(h.text) * FONT_TABELLA) / doc.internal.scaleFactor
      if (textW + 4 > headerRowHeight) headerRowHeight = textW + 4
    }
  })
  // Un'intestazione piu' larga della sua colonna va a capo, non finisce sopra quella accanto
  const intestazioni = headers.map((h, i) => {
    if (h.orientation === 'vertical' || doc.getTextWidth(h.text) <= larghezze[i] - 3) return h.text
    const righe = doc.splitTextToSize(h.text, larghezze[i] - 3)
    headerRowHeight = Math.max(headerRowHeight, righe.length * INTERLINEA + 3)
    return righe
  })

  const drawHeader = () => {
    doc.setFillColor(183, 28, 28) // Rosso scuro
    doc.setTextColor(255)
    doc.setFontSize(FONT_TABELLA)
    doc.setFont('helvetica', 'bold')
    doc.rect(startX, currentY, tableWidth, headerRowHeight, 'F')
    doc.setDrawColor(100, 100, 100)
    doc.setLineWidth(0.3)
    doc.rect(startX, currentY, tableWidth, headerRowHeight)

    headers.forEach((header, index) => {
      if (header.orientation === 'vertical') {
        const x = colPositions[index] + larghezze[index] / 2 + 1.2
        doc.text(header.text, x, currentY + headerRowHeight - 2, { angle: 90 })
      } else {
        const righe = [].concat(intestazioni[index]).length
        const y = currentY + (headerRowHeight - (righe - 1) * INTERLINEA) / 2 + 1.2
        doc.text(intestazioni[index], xTesto(index), y, { align: allineamento[index] })
      }
    })
    currentY += headerRowHeight
    doc.setTextColor(0)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(FONT_TABELLA)
  }

  drawHeader()

  rows.forEach((row, rowIndex) => {
    // Testo di ogni cella, a capo solo se non entra nella colonna
    const celle = row.map((cellValue, i) => {
      const isObject = typeof cellValue === 'object' && cellValue !== null
      const text = perPDF(isObject ? cellValue.text : cellValue)
      const color = isObject ? cellValue.color : null
      const maxWidth = larghezze[i] - 3
      // Una parola sola si spezza solo se uscirebbe da una colonna di testo (note, nomi): date
      // ed eta', centrate in colonne strette, si leggono meglio intere
      const limite = text.includes(' ')
        ? maxWidth
        : allineamento[i] === 'left'
          ? larghezze[i] - 1
          : Infinity
      const vaACapo = text.includes('\n') || doc.getTextWidth(text) > limite
      const lines = vaACapo ? doc.splitTextToSize(text, maxWidth).filter((l) => l !== '') : [text]
      return { lines, color }
    })
    const maxLines = Math.max(1, ...celle.map((c) => c.lines.length))
    const altezza = Math.max(rowHeight, maxLines * INTERLINEA + 3)

    // Nuova pagina prima di una riga che non entra
    if (currentY + altezza > altezzaPagina - MARGINE_BASSO) {
      doc.addPage()
      currentY = MARGINE
      drawHeader()
    }

    const fillColor = rowIndex % 2 === 0 ? [248, 248, 248] : [255, 255, 255]
    doc.setFillColor(fillColor[0], fillColor[1], fillColor[2])
    doc.rect(startX, currentY, tableWidth, altezza, 'F')
    doc.setDrawColor(220, 220, 220)
    doc.setLineWidth(0.3)
    colPositions.forEach((x) => doc.line(x, currentY, x, currentY + altezza))
    doc.rect(startX, currentY, tableWidth, altezza)

    celle.forEach(({ lines, color }, i) => {
      if (color) doc.setTextColor(color[0], color[1], color[2])
      else doc.setTextColor(0, 0, 0)
      // Blocco di testo centrato in verticale nella riga
      const primaRiga = currentY + (altezza - (lines.length - 1) * INTERLINEA) / 2 + 1.2
      doc.text(lines, xTesto(i), primaRiga, { align: allineamento[i] })
    })
    doc.setTextColor(0, 0, 0)

    currentY += altezza
  })

  return currentY
}

/**
 * Aggiunge footer standard al PDF con numeri di pagina
 * @param {jsPDF} doc - Documento PDF
 */
export function addPDFFooter(doc) {
  const pageHeight = doc.internal.pageSize.getHeight()
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageCount = doc.internal.getNumberOfPages()
  const piede = piediPDF.get(doc)

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i)
    doc.setFontSize(8)
    doc.setFont('helvetica', 'normal')
    doc.setTextColor(110, 110, 110)
    const numero = `Pagina ${i} di ${pageCount}`
    doc.text(numero, pageWidth - MARGINE, pageHeight - 7, { align: 'right' })
    if (piede) {
      // Titolo e data a sinistra; un titolo lungo si accorcia prima del numero di pagina
      const spazio = pageWidth - 2 * MARGINE - doc.getTextWidth(numero) - 6
      const coda = ` · Generato il ${piede.data}`
      let testo = `${piede.titolo}${coda}`
      let titolo = piede.titolo
      while (titolo.length > 1 && doc.getTextWidth(testo) > spazio) {
        titolo = titolo.slice(0, -1)
        testo = `${titolo.trimEnd()}...${coda}`
      }
      doc.text(testo, MARGINE, pageHeight - 7)
    }
    doc.setTextColor(0, 0, 0)
  }
}

/**
 * Genera un nome file PDF standardizzato
 * @param {string} baseName - Nome base del file
 * @param {Object} params - Parametri aggiuntivi per il nome file
 * @returns {string} Nome file sanitizzato
 */
export function generatePDFFilename(baseName, params = {}) {
  const parts = [baseName]

  // Aggiungi parametri se presenti
  Object.values(params).forEach((param) => {
    if (param && param !== 'tutti' && param !== 'Tutti') {
      parts.push(String(param).toLowerCase().replace(/\s+/g, '_'))
    }
  })

  // Aggiungi data
  parts.push(giornoLocale())

  return sanitizeFilename(`${parts.join('_')}.pdf`)
}

/**
 * Sanitizes a filename by removing or replacing invalid characters
 * @param {string} filename - The filename to sanitize
 * @returns {string} The sanitized filename
 */
function sanitizeFilename(filename) {
  return filename
    .replace(/[<>:"/\\|?*]/g, '_') // Replace invalid characters with underscore
    .replace(/\s+/g, '_') // Replace spaces with underscore
    .replace(/_+/g, '_') // Replace multiple underscores with single
    .replace(/^_+|_+$/g, '') // Remove leading/trailing underscores
    .substring(0, 255) // Limit length
}

/** Colonne della Lista rinnovi e del PDF della pagina Soci. */
const colonneRinnovo = (anno) => [
  { text: 'Cognome e nome', width: 60 },
  { text: 'Manicchia', width: 30 },
  { text: 'Da pagare per rinnovare', width: 55 },
  { text: `Pagato ${anno}`, width: 35 },
]

/**
 * Riga di quelle due liste. L'ultima casella e' vuota solo per chi deve ancora pagare, da
 * segnare a mano; per gli altri dice gia' com'e' (Cioti, 22 dicembre 2026). Chi quell'anno
 * non era ancora iscritto e non deve niente ha "Non iscritto".
 */
export const rigaRinnovo = (socio, anno) => {
  const anniPagati = (socio.tesseramenti || []).map((t) => Number(t.anno))
  const pagamento = calculatePaymentStatus(socio, anniPagati, anno)
  const stato = statoAnno(socio, anniPagati, anno)
  const devePagare = pagamento.daReiscrivere || pagamento.arretrati.length > 0
  const casella = stato === 'V' ? 'Già pagato' : devePagare ? '' : TESTI_STATO_ANNO[stato]
  return [
    nomeCompleto(socio),
    socio.gruppo_appartenenza || '-',
    descriviArretrati(pagamento),
    { text: casella },
  ]
}

/**
 * Generates a PDF with a table of members from the provided search results
 * @param {Array} sociList - Array of member objects from search results
 * @param {number} renewalYear - The year for renewal
 * @returns {Object} Result object with success status and blob or error
 */
export async function generateSociPDF(sociList, renewalYear) {
  try {
    if (!sociList || sociList.length === 0) {
      throw new Error('Nessun dato da esportare')
    }

    // Crea documento PDF proporzionalmente ai contenuti
    const doc = createPDFDocument('portrait')

    // Carica Logo
    let logoData = null
    try {
      logoData = await loadImage(logoUrl)
    } catch (e) {
      console.warn('Impossibile caricare il logo per il PDF', e)
    }

    // Header
    // Il nome della manicchia solo se e' la stessa per tutti: un elenco misto e' "Tutti"
    const manicchie = new Set(sociList.map((s) => s.gruppo_appartenenza || ''))
    const gruppoNome = (manicchie.size === 1 && [...manicchie][0]) || 'Tutti'
    const headerY = addPDFHeader(
      doc,
      `Elenco ${gruppoNome}`,
      `Anno ${renewalYear}`,
      `Totale soci: ${sociList.length}`,
      logoData,
    )

    // Prepara i dati per la tabella
    const tableData = sociList.sort(confrontaNomi).map((socio) => rigaRinnovo(socio, renewalYear))

    // Configurazione tabella
    const headers = colonneRinnovo(renewalYear)

    // Crea tabella
    createPDFTable(doc, headers, tableData, headerY + 10)

    // Footer
    addPDFFooter(doc)

    // Genera filename e output
    const filename = generatePDFFilename('elenco', { gruppoNome, renewalYear })

    return {
      success: true,
      blob: doc.output('blob'),
      filename,
      totalSoci: sociList.length,
    }
  } catch (error) {
    console.error('Errore nella generazione del PDF:', error)
    return {
      success: false,
      error: error.message,
    }
  }
}

/**
 * Triggers download of the generated PDF blob
 * @param {Object} result - Result from generateSociPDF
 * @returns {boolean} Success status
 */
export function downloadSociPDF(result) {
  if (result.success && result.blob) {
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
  return false
}

/**
 * Generates and downloads PDF in one call
 * @param {Array} sociList - Array of member objects
 * @returns {Promise<boolean>} Success status
 */
export async function generateAndDownloadSociPDF(sociList) {
  const renewalYear = new Date().getFullYear()
  const result = await generateSociPDF(sociList, renewalYear)

  if (result.success) {
    return downloadSociPDF(result)
  }

  throw new Error(result.error || 'Errore nella generazione del PDF')
}

/**
 * Generates a PDF with the renewal list table
 * @param {Array} soci - Array of member objects with tesseramenti
 * @param {number} renewalYear - The year for renewal
 * @returns {Promise<void>}
 */
export async function generateRenewalListPDF(soci, renewalYear) {
  // Crea documento PDF
  const doc = createPDFDocument('portrait')

  // Carica Logo
  let logoData = null
  try {
    logoData = await loadImage(logoUrl)
  } catch (e) {
    console.warn('Impossibile caricare il logo per il PDF', e)
  }

  // Header
  const headerY = addPDFHeader(
    doc,
    `Lista rinnovi ${renewalYear}`,
    'La casella vuota a destra si segna quando il socio paga',
    '',
    logoData,
  )

  // Prepara i dati per la tabella
  const tableData = soci.sort(confrontaNomi).map((socio) => rigaRinnovo(socio, renewalYear))

  // Configurazione tabella
  const headers = colonneRinnovo(renewalYear)

  // Crea tabella
  createPDFTable(doc, headers, tableData, headerY + 10)

  // Footer
  addPDFFooter(doc)

  // Salva il PDF
  const filename = generatePDFFilename('lista_rinnovi', { renewalYear })
  doc.save(filename)
}

/**
 * Colori (RGB) dei 4 stati degli anni nei PDF: la regola sta in statoAnno (utils/payment.js)
 */
export const COLORI_STATO_ANNO = {
  '-': [0, 100, 200],
  V: [0, 150, 0],
  O: [217, 119, 6],
  X: [200, 50, 50],
}

/**
 * Cella PDF con lo stato di un anno (V, X, O, -) e il suo colore
 */
export const cellaStatoAnno = (socio, anniPagati, anno) => {
  const stato = statoAnno(socio, anniPagati, anno)
  return { text: stato, color: COLORI_STATO_ANNO[stato] }
}

/**
 * Aggiunge la legenda dei 4 stati per gli anni al PDF
 */
export function addStatusLegend(doc, startY) {
  let currentX = MARGINE
  doc.setFontSize(8)
  doc.setTextColor(100, 100, 100)
  doc.text('Le lettere sotto gli anni: ', currentX, startY)
  currentX += doc.getTextWidth('Le lettere sotto gli anni: ') + 2

  doc.setTextColor(0, 150, 0)
  doc.text('V', currentX, startY)
  currentX += doc.getTextWidth('V') + 1
  doc.setTextColor(100, 100, 100)
  doc.text('= Pagato    ', currentX, startY)
  currentX += doc.getTextWidth('= Pagato    ')

  doc.setTextColor(200, 50, 50)
  doc.text('X', currentX, startY)
  currentX += doc.getTextWidth('X') + 1
  doc.setTextColor(100, 100, 100)
  doc.text('= Non pagato    ', currentX, startY)
  currentX += doc.getTextWidth('= Non pagato    ')

  doc.setTextColor(217, 119, 6)
  doc.text('O', currentX, startY)
  currentX += doc.getTextWidth('O') + 1
  doc.setTextColor(100, 100, 100)
  doc.text('= Minorenne, non paga    ', currentX, startY)
  currentX += doc.getTextWidth('= Minorenne, non paga    ')

  doc.setTextColor(0, 100, 200)
  doc.text('-', currentX, startY)
  currentX += doc.getTextWidth('-') + 1
  doc.setTextColor(100, 100, 100)
  doc.text('= Non ancora iscritto', currentX, startY)

  doc.setTextColor(0, 0, 0)
  return startY + 8
}

/** Colori (RGB) del diritto di voto nei PDF; le parole stanno in utils/voto.js */
const COLORI_DIRITTO_VOTO = { si: [0, 150, 0], regolarizza: [217, 119, 6], no: [200, 50, 50] }

const descriviTotali = (t) => {
  const parti = [`Possono votare: ${t.si}`, `Solo se pagano: ${t.regolarizza}`]
  if (t.no > 0) parti.push(`Non possono votare: ${t.no}`)
  if (t.quoteMancanti > 0) parti.push(`Quote da pagare: ${t.quoteMancanti}`)
  return parti.join(' · ')
}

/**
 * PDF "Aventi diritto al voto e arretrati" (elenco da elencoAventiDiritto in utils/aventiDiritto.js)
 * @param {{ gruppi: Array, totali: object }} elenco
 * @param {number} annoElezione
 * @param {object} [opzioni]
 * @param {boolean} [opzioni.perManicchia] - una sezione per manicchia, ognuna da pagina nuova
 */
export async function generateAventiDirittoPDF(elenco, annoElezione, opzioni = {}) {
  const { perManicchia = false } = opzioni
  const doc = createPDFDocument('landscape')

  let logoData = null
  try {
    logoData = await loadImage(logoUrl)
  } catch (e) {
    console.warn('Impossibile caricare il logo per il PDF', e)
  }

  const anni = [4, 3, 2, 1, 0].map((d) => annoElezione - d)
  const titolo = `Aventi diritto al voto e arretrati - Elezioni ${annoElezione}`

  const colonne = (conManicchia) => [
    { text: 'Socio', width: conManicchia ? 70 : 90 },
    ...(conManicchia ? [{ text: 'Manicchia', width: 45 }] : []),
    { text: 'Nascita', width: 22 },
    ...anni.map((a) => ({ text: String(a), width: 8, orientation: 'vertical' })),
    { text: 'Può votare?', width: 28, align: 'center' },
    { text: 'Perché', width: conManicchia ? 62 : 85 },
  ]

  const riga = (r, conManicchia) => {
    return [
      nomeCompleto(r.socio),
      ...(conManicchia ? [r.socio.gruppo_appartenenza || '-'] : []),
      formatDate(r.socio.data_nascita),
      ...anni.map((a) => cellaStatoAnno(r.socio, r.anniPagati, a)),
      { text: TESTI_DIRITTO_VOTO[r.stato], color: COLORI_DIRITTO_VOTO[r.stato] },
      r.motivo || '',
    ]
  }

  const intestazione = (sottotitolo, totali) => {
    const y = addPDFHeader(doc, titolo, sottotitolo, descriviTotali(totali), logoData)
    return addStatusLegend(doc, y + 2) + 4
  }

  if (perManicchia) {
    elenco.gruppi.forEach((gruppo, i) => {
      if (i > 0) doc.addPage()
      const y = intestazione(`Manicchia: ${gruppo.manicchia}`, gruppo.totali)
      createPDFTable(
        doc,
        colonne(false),
        gruppo.righe.map((r) => riga(r, false)),
        y,
      )
    })
  } else {
    const sottotitolo =
      elenco.gruppi.length === 1 ? `Manicchia: ${elenco.gruppi[0].manicchia}` : 'Tutte le manicchie'
    const y = intestazione(sottotitolo, elenco.totali)
    const conManicchia = elenco.gruppi.length > 1
    const righe = elenco.gruppi.flatMap((g) => g.righe.map((r) => riga(r, conManicchia)))
    createPDFTable(doc, colonne(conManicchia), righe, y)
  }

  addPDFFooter(doc)
  const quale =
    elenco.gruppi.length === 1 ? elenco.gruppi[0].manicchia : perManicchia ? 'per_manicchia' : ''
  doc.save(generatePDFFilename('aventi_diritto', { annoElezione, quale }))
}

/**
 * Generates a PDF list of active members (last 5 years)
 * @param {Array} soci - Array of active members
 * @param {number} targetYear - The reference year
 * @returns {Promise<void>}
 */
export async function generateActiveMembersPDF(soci, targetYear) {
  // Crea documento PDF per incassi
  const doc = createPDFDocument('portrait')

  // Carica Logo
  let logoData = null
  try {
    logoData = await loadImage(logoUrl)
  } catch (e) {
    console.warn('Impossibile caricare il logo per il PDF', e)
  }

  const startYear = targetYear - 4

  // Header
  let headerY = addPDFHeader(
    doc,
    'Soci attivi negli ultimi 5 anni',
    `In regola almeno un anno dal ${startYear} al ${targetYear}`,
    `Totale soci attivi: ${soci.length}`,
    logoData,
  )

  // Aggiungi Legenda
  headerY = addStatusLegend(doc, headerY + 6) + 4

  // Prepara i dati per la tabella
  const tableData = soci.map((socio) => {
    const birthDateStr = formatDate(socio.data_nascita)

    const paidYears = socio.tesseramenti ? socio.tesseramenti.map((t) => t.anno) : []
    const history = socio.paymentHistory || {}

    // Anni pagati: dal tesseramento o dallo storico calcolato da db.js
    const anniPagati = [
      ...new Set([
        ...paidYears,
        ...Object.keys(history)
          .filter((y) => history[y])
          .map(Number),
      ]),
    ]
    const getStatus = (year) => cellaStatoAnno(socio, anniPagati, year)

    return [
      nomeCompleto(socio),
      socio.gruppo_appartenenza || '-',
      birthDateStr,
      getStatus(targetYear - 5),
      getStatus(targetYear - 4),
      getStatus(targetYear - 3),
      getStatus(targetYear - 2),
      getStatus(targetYear - 1),
      getStatus(targetYear),
    ]
  })

  // Configurazione tabella
  const headers = [
    { text: 'Cognome e nome', width: 85 },
    { text: 'Manicchia', width: 37 },
    { text: 'Nascita', width: 20 },
    { text: String(targetYear - 5), width: 6, orientation: 'vertical' },
    { text: String(targetYear - 4), width: 6, orientation: 'vertical' },
    { text: String(targetYear - 3), width: 6, orientation: 'vertical' },
    { text: String(targetYear - 2), width: 6, orientation: 'vertical' },
    { text: String(targetYear - 1), width: 6, orientation: 'vertical' },
    { text: String(targetYear), width: 6, orientation: 'vertical' },
  ]

  // Crea tabella
  createPDFTable(doc, headers, tableData, headerY + 10)

  // Footer
  addPDFFooter(doc)

  // Salva il PDF
  const filename = generatePDFFilename('lista_attivi_5anni', { targetYear })
  doc.save(filename)
}

/**
 * Scarica il PDF della tessera di un socio (stessa impaginazione dell'anteprima)
 * @param {Object} socio - Member object
 * @param {number} renewalYear - The year for the card
 * @returns {Promise<void>}
 */
export async function generateSingleCardPDF(socio, renewalYear) {
  const modello = await caricaModelloTessera()
  const pdfBytes = await creaPDFTessere([socio], modello)
  const blob = new Blob([pdfBytes], { type: 'application/pdf' })

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = sanitizeFilename(`tessera_${nomeCompleto(socio)}_${renewalYear}.pdf`)
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/**
 * Generates a SINGLE PDF with all member cards alphabetically
 * @param {Array} soci - Array of member objects
 * @param {number} renewalYear - The year for the cards
 * @param {Function} onProgress - Callback function for progress updates
 * @param {number} [perFoglio] - tessere per foglio della tipografia: con 2 o piu' le pagine
 *   sono nell'ordine per il taglio a pila (ordinePerTaglioAPila); 0 = ordine semplice
 * @returns {Promise<Array>} Array with single PDF result containing filename and blob
 */
export async function generateAllCardsPDF(soci, renewalYear, onProgress = () => {}, perFoglio = 0) {
  const modello = await caricaModelloTessera()
  const sociOrdinati = [...soci].sort(confrontaNomi)
  const pagine = ordinePerTaglioAPila(sociOrdinati, perFoglio)
  // Con un foglio solo (o meno) l'ordine resta quello di cognome
  const impilati = pagine.some((socio, i) => socio !== sociOrdinati[i])
  // Nomi con lettere che il carattere della tessera non ha (scritte con la lettera semplice)
  const nomiCambiati = []
  const pdfBytes = await creaPDFTessere(pagine, modello, onProgress, (socio) =>
    nomiCambiati.push(nomeCompleto(socio)),
  )
  const blob = new Blob([pdfBytes], { type: 'application/pdf' })

  const fileName = sanitizeFilename(
    // Nel nome si vede che le pagine non sono in ordine di cognome, e per quanti per foglio
    `tessere_complete_${renewalYear}_${giornoLocale()}${impilati ? `_fogli_impilati_${perFoglio}_per_foglio` : ''}.pdf`,
  )

  // Ritorna un array con un solo elemento (per compatibilità)
  return [
    {
      letter: 'ALL',
      filename: fileName,
      blob: blob,
      count: sociOrdinati.length,
      nomiCambiati,
    },
  ]
}

/**
 * Generates a PDF with new members list for a specific year
 * @param {Array} newMembers - Array of new members
 * @param {number} year - The year for the report
 * @param {string} ageCategory - The age category filter applied
 * @returns {Promise<Object>} Result object with success status and blob or error
 */
export async function generateNewMembersPDF(newMembers, year, ageCategory = 'tutti') {
  try {
    if (!newMembers || newMembers.length === 0) {
      throw new Error('No new members to export')
    }

    // Crea documento PDF
    const doc = createPDFDocument('portrait')

    let logoData = null
    try {
      logoData = await loadImage(logoUrl)
    } catch (e) {
      console.warn('Impossibile caricare il logo', e)
    }

    // Header
    const ageCategoryText =
      {
        tutti: 'Tutte le età',
        maggiorenni: 'Maggiorenni',
        minorenni: 'Minorenni',
      }[ageCategory] || 'Tutte le età'

    const headerY = addPDFHeader(
      doc,
      `Nuovi iscritti ${year}`,
      ageCategoryText,
      `Totale nuovi iscritti: ${newMembers.length}`,
      logoData,
    )

    // Prepara i dati per la tabella
    const tableData = newMembers
      .sort(confrontaNomi)
      .map((member) => [
        nomeCompleto(member),
        formatDate(member.data_nascita),
        member.gruppo_appartenenza || '-',
        member.primo_anno,
      ])

    // Configurazione tabella
    const headers = [
      { text: 'Cognome e nome', width: 70 },
      { text: 'Nascita', width: 40 },
      { text: 'Manicchia', width: 40 },
      { text: 'Iscritto dal', width: 30 },
    ]

    // Crea tabella
    createPDFTable(doc, headers, tableData, headerY + 10)

    // Footer
    addPDFFooter(doc)

    // Genera filename e output
    const filename = generatePDFFilename('nuovi_soci', { year, ageCategory })

    doc.save(filename)

    return {
      success: true,
      blob: doc.output('blob'),
      filename,
      totalMembers: newMembers.length,
    }
  } catch (error) {
    console.error('Error generating new members PDF:', error)
    return {
      success: false,
      error: error.message,
    }
  }
}

/**
 * Generates a PDF with complete payment list
 * @param {Array} payments - Array of payments with member info
 * @param {string} ageCategory - The age category filter applied
 * @returns {Promise<Object>} Result object with success status and blob or error
 */
export async function generateCompletePaymentListPDF(payments, ageCategory = 'tutti') {
  try {
    if (!payments || payments.length === 0) {
      throw new Error('Nessun pagamento da esportare')
    }

    // Crea documento PDF
    const doc = createPDFDocument('portrait')

    let logoData = null
    try {
      logoData = await loadImage(logoUrl)
    } catch (e) {
      console.warn('Impossibile caricare il logo', e)
    }

    // Header
    const ageCategoryText =
      {
        tutti: 'Tutte le età',
        maggiorenni: 'Maggiorenni',
        minorenni: 'Minorenni',
      }[ageCategory] || 'Tutte le età'

    const headerY = addPDFHeader(
      doc,
      'Pagamenti registrati',
      ageCategoryText,
      `Totale pagamenti: ${payments.length}`,
      logoData,
    )

    // Prepara i dati per la tabella
    const tableData = payments.map((payment) => [
      nomeCompleto(payment.socio),
      payment.anno.toString(),
      formatDate(payment.data_pagamento),
      payment.quota_pagata ? `€ ${Number(payment.quota_pagata).toFixed(2)}` : '-',
      payment.numero_ricevuta?.toString() || '-',
      payment.numero_blocchetto?.toString() || '-',
    ])

    // Configurazione tabella (compattata per portrait)
    const headers = [
      { text: 'Socio', width: 60 },
      { text: 'Anno', width: 16 },
      { text: 'Pagato il', width: 25 },
      { text: 'Quota', width: 20 },
      { text: 'Ricevuta', width: 20 },
      { text: 'Blocchetto', width: 22 },
    ]

    // Crea tabella
    createPDFTable(doc, headers, tableData, headerY + 10, 7)

    // Footer
    addPDFFooter(doc)

    // Genera filename e output
    const filename = generatePDFFilename('lista_completa_pagamenti', { ageCategory })

    doc.save(filename)

    return {
      success: true,
      blob: doc.output('blob'),
      filename,
      totalPayments: payments.length,
    }
  } catch (error) {
    console.error('Errore nella generazione del PDF lista completa pagamenti:', error)
    return {
      success: false,
      error: error.message,
    }
  }
}

/** Quota di un anno in parole, per una riga di getMembersByGroup. */
export const cellaQuota = (member, anno) => {
  const stato = statoAnno(member, (member.anni_pagati || []).map(Number), anno)
  return { text: TESTI_STATO_ANNO[stato], color: COLORI_STATO_ANNO[stato] }
}

/**
 * Generates a PDF with members by group
 * @param {Array} members - Array of members by group
 * @param {string} gruppo - The group filter applied
 * @param {string} ageCategory - The age category filter applied
 * @param {string} paymentStatus - The payment status filter applied
 * @param {number} [year] - The reference year for payment status
 * @returns {Promise<Object>} Result object with success status and blob or error
 */
export async function generateMembersByGroupPDF(
  members,
  gruppo,
  ageCategory,
  paymentStatus,
  year = null,
) {
  try {
    if (!members || members.length === 0) {
      throw new Error('Nessun socio da esportare')
    }

    const annoDiOggi = new Date().getFullYear()
    // Crea documento PDF
    const doc = createPDFDocument()

    let logoData = null
    try {
      logoData = await loadImage(logoUrl)
    } catch (e) {
      console.warn('Impossibile caricare il logo', e)
    }

    // Header
    const groupText = gruppo && gruppo !== 'Tutti' ? gruppo : 'tutte'
    const ageText =
      {
        tutti: 'Tutte le età',
        maggiorenni: 'Maggiorenni',
        minorenni: 'Minorenni',
      }[ageCategory] || 'Tutte le età'
    const statusText =
      {
        tutti: 'Pagato o no',
        in_regola: 'Solo chi è in regola',
        non_in_regola: 'Solo chi non è in regola',
      }[paymentStatus] || 'Pagato o no'

    const yearText = year ? ` - ${year}` : ''
    const headerY = addPDFHeader(
      doc,
      `Soci per manicchia: ${groupText}${yearText}`,
      `${ageText} · ${statusText}`,
      `Totale soci: ${members.length}`,
      logoData,
    )

    // Prepara i dati per la tabella
    const tableData = members.map((member) => {
      const statusCell = cellaQuota(member, year || annoDiOggi)

      return [
        nomeCompleto(member),
        member.gruppo_appartenenza || '-',
        formatDate(member.data_nascita),
        // Show only last 5 years to save space
        member.anni_pagati?.slice(-5).join(', ') || '-',
        statusCell,
      ]
    })

    // Configurazione tabella (adattata a portrait)
    const headers = [
      { text: 'Socio', width: 55 },
      { text: 'Manicchia', width: 30 },
      { text: 'Nascita', width: 22 },
      { text: 'Ultimi anni pagati', width: 44 },
      { text: `Quota ${year || annoDiOggi}`, width: 25 },
    ]

    // Crea tabella
    createPDFTable(doc, headers, tableData, headerY + 10, 7)

    // Footer
    addPDFFooter(doc)

    // Genera filename e output
    const filename = generatePDFFilename('soci_per_gruppo', {
      gruppo: gruppo || 'tutti',
      ageCategory,
      paymentStatus,
      year,
    })

    // === MODIFICA: AGGIUNTO IL COMANDO DI SALVATAGGIO ===
    // Questo forza il browser a scaricare il file
    doc.save(filename)
    // ====================================================

    return {
      success: true,
      blob: doc.output('blob'),
      filename,
      totalMembers: members.length,
    }
  } catch (error) {
    console.error('Errore nella generazione del PDF soci per gruppo:', error)
    return {
      success: false,
      error: error.message,
    }
  }
}

/**
 * Generates a PDF with the count of members by group for a specific year
 * @param {Array} countsData - Array of { group, count } objects
 * @param {number} year - The year for the report
 * @returns {Promise<Object>} Result object with success status and blob or error
 */
export async function generateGroupCountsPDF(countsData, year) {
  try {
    if (!countsData || countsData.length === 0) {
      throw new Error('Nessun dato da esportare')
    }

    // Crea documento PDF
    const doc = createPDFDocument('landscape')

    let logoData = null
    try {
      logoData = await loadImage(logoUrl)
    } catch (e) {
      console.warn('Impossibile caricare il logo', e)
    }

    // Calcola totale
    const totalMembers = countsData.reduce((sum, item) => sum + item.count, 0)

    // Header
    const headerY = addPDFHeader(
      doc,
      'Quanti iscritti ha ogni manicchia',
      `Anno ${year}`,
      `Totale iscritti: ${totalMembers}`,
      logoData,
    )

    // Configurazione tabella multi-colonna per risparmiare spazio verticale
    // Dividiamo i dati in 3 colonne
    const itemsPerColumn = Math.ceil(countsData.length / 3)
    const col1Data = countsData.slice(0, itemsPerColumn)
    const col2Data = countsData.slice(itemsPerColumn, itemsPerColumn * 2)
    const col3Data = countsData.slice(itemsPerColumn * 2)

    // Normalizziamo le righe per avere la stessa lunghezza
    const rows = []
    for (let i = 0; i < itemsPerColumn; i++) {
      const row = []

      // Colonna 1
      if (col1Data[i]) {
        row.push(col1Data[i].group)
        row.push(col1Data[i].count.toString())
      } else {
        row.push('')
        row.push('')
      }

      // Colonna 2
      if (col2Data[i]) {
        row.push(col2Data[i].group)
        row.push(col2Data[i].count.toString())
      } else {
        row.push('')
        row.push('')
      }

      // Colonna 3
      if (col3Data[i]) {
        row.push(col3Data[i].group)
        row.push(col3Data[i].count.toString())
      } else {
        row.push('')
        row.push('')
      }

      rows.push(row)
    }

    const headers = [
      { text: 'Manicchia', width: 50 },
      { text: 'Iscritti', width: 16 },
      { text: 'Manicchia', width: 50 },
      { text: 'Iscritti', width: 16 },
      { text: 'Manicchia', width: 50 },
      { text: 'Iscritti', width: 16 },
    ]

    // Crea tabella compatta
    createPDFTable(doc, headers, rows, headerY + 10, 7) // 7mm row height for compactness

    // Footer
    addPDFFooter(doc)

    // Genera filename e output
    const filename = generatePDFFilename('riepilogo_gruppi', { year })

    doc.save(filename)

    return {
      success: true,
      blob: doc.output('blob'),
      filename,
      totalGroups: countsData.length,
    }
  } catch (error) {
    console.error('Errore nella generazione del PDF riepilogo gruppi:', error)
    return {
      success: false,
      error: error.message,
    }
  }
}

/**
 * Export all data to Excel format with multiple worksheets
 * @returns {Promise<void>}
 */
export async function exportDataToExcel() {
  try {
    // Recupera tutti i dati
    const [soci, tesseramenti] = await Promise.all([exportAllSoci(), exportAllTesseramenti()])

    const currentYear = new Date().getFullYear()

    // Crea mappe per lookup efficiente
    const tesseramentiBySocio = tesseramenti.reduce((acc, tess) => {
      if (!acc[tess.id_socio]) acc[tess.id_socio] = []
      acc[tess.id_socio].push(tess)
      return acc
    }, {})

    // Eta' nell'anno in corso dal solo anno di nascita (regola in utils/payment.js)
    const calculateAge = (birthDateString) => {
      if (!birthDateString || isNaN(new Date(birthDateString))) return null
      return calculateAgeInYear(birthDateString, currentYear)
    }

    // Prepara i dati per ogni foglio
    const sheetsData = {
      Maggiorenni: [],
      Minorenni: [],
      'Nuovi Maggiorenni': [],
      'Nuovi Minorenni': [],
    }

    soci.forEach((socio) => {
      const tessSocio = tesseramentiBySocio[socio.id] || []
      const eta = calculateAge(socio.data_nascita)
      // Anno di iscrizione e "nuovo" con le definizioni del glossario (utils/iscrizione.js)
      const anniSocio = tessSocio.map((t) => Number(t.anno))
      const primoAnno = annoIscrizione(socio, anniSocio)
      const nuovo = isNuovo(socio, anniSocio, currentYear)

      const socioData = {
        Cognome: socio.cognome || '',
        Nome: socio.nome || '',
        'Data Nascita': socio.data_nascita || '',
        'Luogo Nascita': socio.luogo_nascita || '',
        Età: eta,
        Manicchia: socio.gruppo_appartenenza || '',
        'Primo Anno': primoAnno,
        'Anni Tesseramento': tessSocio
          .map((t) => t.anno)
          .sort()
          .join(', '),
        'Totale Pagamenti': tessSocio.length,
        Deceduto: isDeceduto(socio) ? 'Deceduto' : '',
      }

      if (!isMinorenne(socio.data_nascita, currentYear)) {
        if (nuovo) {
          sheetsData['Nuovi Maggiorenni'].push(socioData)
        } else {
          sheetsData['Maggiorenni'].push(socioData)
        }
      } else {
        if (nuovo) {
          sheetsData['Nuovi Minorenni'].push(socioData)
        } else {
          sheetsData['Minorenni'].push(socioData)
        }
      }
    })

    // Crea il workbook
    const workbook = XLSX.utils.book_new()

    // Aggiungi ogni foglio
    Object.entries(sheetsData).forEach(([sheetName, data]) => {
      if (data.length > 0) {
        const worksheet = XLSX.utils.json_to_sheet(data)
        XLSX.utils.book_append_sheet(workbook, worksheet, sheetName)
      }
    })

    // Genera il file e avvia il download
    const timestamp = giornoLocale()
    const filename = `ceraiolo_dati_${timestamp}.xlsx`
    XLSX.writeFile(workbook, filename)
  } catch (error) {
    console.error('Errore esportazione Excel:', error)
    throw new Error(`Errore durante l'esportazione Excel: ${error.message}`)
  }
}
/**
 * Riepilogo per voce del Controllo qualita' dei dati, per il sottotitolo del PDF.
 * @param {Record<string, number>} summary
 * @returns {string}
 */
function riepilogoControlli(summary) {
  return Object.entries(VOCI_CONTROLLO)
    .filter(([chiave]) => summary[chiave] > 0)
    .map(([chiave, testo]) => `${testo}: ${summary[chiave]}`)
    .join(' · ')
}

/**
 * Generates a PDF for the "Churn" list (Recupero Crediti)
 * @param {Array} soci - Array of churned members
 * @param {number} year - The current year (target of recovery)
 * @returns {Promise<Object>} Result object
 */
export async function generateChurnPDF(soci, year) {
  try {
    if (!soci || soci.length === 0) {
      throw new Error('Nessun socio da recuperare trovato.')
    }

    // Crea documento PDF
    const doc = createPDFDocument('portrait')

    // Carica Logo
    let logoData = null
    try {
      logoData = await loadImage(logoUrl)
    } catch (e) {
      console.warn('Impossibile caricare il logo per il PDF', e)
    }

    // Header
    const headerY = addPDFHeader(
      doc,
      `Soci che non hanno rinnovato il ${year}`,
      `Erano iscritti nel ${year - 1}`,
      `Totale da contattare: ${soci.length}`,
      logoData,
    )

    // Prepara i dati per la tabella
    const tableData = soci.map((socio) => {
      // Find last payment year for context
      const tesseramenti = socio.tesseramenti || []
      const lastPayment = tesseramenti.length > 0 ? Math.max(...tesseramenti.map((t) => t.anno)) : 0
      const lastPaymentStr = lastPayment > 0 ? String(lastPayment) : 'Mai'

      return [
        nomeCompleto(socio),
        socio.gruppo_appartenenza || '-',
        lastPaymentStr,
        socio.note || '', // lo schema non ha il telefono: le note sono l'unico recapito
        // We can put blank or look at notes? Standard schema: 'note'.
        '', // Checkbox / Notes manual
      ]
    })

    // Configurazione tabella (compatta per portrait)
    const headers = [
      { text: 'Cognome e nome', width: 60 },
      { text: 'Manicchia', width: 35 },
      { text: 'Ultimo anno pagato', width: 38, align: 'center' },
      { text: 'Note e recapito', width: 40 },
      { text: 'Esito', width: 20 },
    ]

    // Crea tabella
    createPDFTable(doc, headers, tableData, headerY + 10)

    // Footer
    addPDFFooter(doc)

    // Genera filename
    const filename = generatePDFFilename('lista_recupero', { year })

    // === FIX: Force Download ===
    doc.save(filename)

    return {
      success: true,
      blob: doc.output('blob'),
      filename,
      count: soci.length,
    }
  } catch (error) {
    console.error('Errore generazione PDF Rec:', error)
    return {
      success: false,
      error: error.message,
    }
  }
}

/**
 * Generates a PDF report for data audit results
 * @param {Object} auditData - The audit results object
 * @returns {Promise<Object>} Result object
 */
export async function generateAuditPDF(auditData) {
  try {
    if (!auditData || auditData.details.length === 0) {
      throw new Error('Nessuna anomalia da esportare.')
    }

    const doc = createPDFDocument('portrait') // Portrait is better for audit lists

    // Carica Logo
    let logoData = null
    try {
      logoData = await loadImage(logoUrl)
    } catch (e) {
      console.warn('Impossibile caricare il logo', e)
    }

    const headerY = addPDFHeader(
      doc,
      'Controllo qualità dei dati',
      riepilogoControlli(auditData.summary),
      `Soci con dati da controllare: ${auditData.summary.total_issues}`,
      logoData,
    )

    // Prepara i dati per la tabella
    const tableData = auditData.details.map((item) => {
      return [nomeCompleto(item), item.issues.join(', ')]
    })

    // Configurazione tabella
    const headers = [
      { text: 'Socio', width: 60 },
      { text: 'Cosa manca o non torna', width: 120 },
    ]

    createPDFTable(doc, headers, tableData, headerY + 10)
    addPDFFooter(doc)

    const filename = generatePDFFilename('audit_report', {})

    return {
      success: true,
      blob: doc.output('blob'),
      filename,
    }
  } catch (error) {
    console.error('Audit PDF Error:', error)
    return { success: false, error: error.message }
  }
}

/**
 * Export only settings to a JSON file
 * @returns {Promise<boolean>} Success status
 */
export async function exportSettingsToJson() {
  try {
    const settings = await db.settings.toArray()
    const settingsObj = {}
    settings.forEach((s) => {
      settingsObj[s.key] = s.value
    })

    const timestamp = giornoLocale()
    const filename = `ceraiolo_settings_${timestamp}.json`

    const jsonStr = JSON.stringify(settingsObj, null, 2)
    const blob = new Blob([jsonStr], { type: 'application/json' })

    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)

    return true
  } catch (error) {
    console.error('Error exporting settings:', error)
    throw new Error('Errore durante esportazione configurazione')
  }
}

/** Le chiavi della tabella impostazioni scritte dall'app (un test le confronta col codice). */
export const CHIAVI_IMPOSTAZIONI = [
  'cardBackground',
  'cardHeight',
  'cardTemplatePDF',
  'cardWidth',
  'defaultCity',
  'defaultQuota',
  'defined_groups',
  'newMemberQuota',
  'quotePerAnno',
  'receiptsPerBlock',
  'tesserePerFoglio',
]

/**
 * Import settings from a JSON file object
 * @param {File} file - The JSON file
 * @returns {Promise<Object>} Result { success, count }
 */
export async function importSettingsFromJson(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = async (e) => {
      try {
        const json = JSON.parse(e.target.result)
        // Solo le impostazioni dell'app: un altro file .json non ne ha nessuna
        const keys = Object.keys(json || {}).filter((k) => CHIAVI_IMPOSTAZIONI.includes(k))
        if (keys.length === 0) throw new Error('nessuna impostazione nel file')

        // Update settings in transaction
        await db.transaction('rw', db.settings, async () => {
          for (const key of keys) {
            await updateSetting(key, json[key])
          }
        })

        resolve({ success: true, count: keys.length })
      } catch (error) {
        console.error('Error importing settings:', error)
        reject(new Error('File non valido o corrotto'))
      }
    }
    reader.onerror = () => reject(new Error('Errore lettura file'))
    reader.readAsText(file)
  })
}

/**
 * Report PDF delle quote Rientri/Nuovi (Audit Quote)
 */
export async function generateAuditQuotaPDF(auditResults, year) {
  try {
    const doc = createPDFDocument('portrait')

    let logoData = null
    try {
      logoData = await loadImage(logoUrl)
    } catch (e) {
      console.warn('Impossibile caricare il logo per il PDF', e)
    }

    const headerY = addPDFHeader(
      doc,
      'Controllo quote: nuovi e rientri',
      `Anno ${year}`,
      `Righe trovate: ${auditResults.length}`,
      logoData,
    )

    const tableData = auditResults.map((item) => {
      const quota = Number(item.tesseramento.quota_pagata || 0).toFixed(2)
      return [
        nomeCompleto(item.socio),
        item.tesseramento.anno.toString(),
        { text: `€ ${quota}`, color: [200, 50, 50] }, // Red for highlight
        `${item.tesseramento.numero_ricevuta || '-'} / ${item.tesseramento.numero_blocchetto || '-'}`,
        item.reason,
      ]
    })

    const headers = [
      { text: 'Socio', width: 45 },
      { text: 'Anno', width: 15 },
      { text: 'Quota', width: 20 },
      { text: 'Ricevuta / blocchetto', width: 42, align: 'center' },
      { text: 'Perché', width: 68 },
    ]

    createPDFTable(doc, headers, tableData, headerY + 10)
    addPDFFooter(doc)

    const filename = `Audit_Quote_Rientri_${year}_${giornoLocale()}.pdf`

    return {
      success: true,
      blob: doc.output('blob'),
      filename,
    }
  } catch (error) {
    console.error('Errore generazione PDF audit quote:', error)
    return {
      success: false,
      error: error.message,
    }
  }
}
