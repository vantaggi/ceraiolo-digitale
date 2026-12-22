import { describe, it, expect } from 'vitest'
import { dataItaliana, erroreDataPagamento, giornoLocale } from '../data'
import { formatDate } from '@/services/export'

describe('dataItaliana: 01/09/1975 ovunque', () => {
  it('scrive giorno/mese/anno con due cifre', () => {
    expect(dataItaliana('1975-09-01')).toBe('01/09/1975')
    expect(dataItaliana('2024-01-18T10:30:00')).toBe('18/01/2024')
  })

  it('una data mancante diventa il trattino, o il testo scelto', () => {
    expect(dataItaliana(null)).toBe('-')
    expect(dataItaliana('', '—')).toBe('—')
  })

  it('una data in un altro formato resta com e scritta', () => {
    expect(dataItaliana('18/01/2024')).toBe('18/01/2024')
  })

  it('formatDate dei PDF e delle viste usa lo stesso formato', () => {
    expect(formatDate('1975-09-01')).toBe('01/09/1975')
  })
})

describe('giornoLocale ed erroreDataPagamento', () => {
  it("il giorno e' quello dell'orologio del computer, anche subito dopo mezzanotte", () => {
    expect(giornoLocale(new Date(2027, 0, 1, 0, 30))).toBe('2027-01-01')
    expect(giornoLocale(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31')
  })

  it('accetta da 1950 a oggi', () => {
    expect(erroreDataPagamento('2026-12-22', '2026-12-22')).toBe('')
    expect(erroreDataPagamento('', '2026-12-22')).not.toBe('')
    expect(erroreDataPagamento('0026-12-22', '2026-12-22')).toContain('anno')
    expect(erroreDataPagamento('2026-12-23', '2026-12-22')).toContain('futuro')
  })
})
