import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// Constitution, accento contenuto: un solo pulsante rosso per regione (scelta 2A, 30/12/2026).
// Nella pagina Report PDF resta rosso solo "Genera PDF" degli aventi diritto al voto;
// la finestra delle tessere e' una regione a parte e tiene il suo.
const sorgente = fs.readFileSync(path.resolve(__dirname, '../ReportsView.vue'), 'utf8')
const pagina = sorgente.slice(0, sorgente.indexOf('<BaseModal'))

describe('Report PDF: rossi', () => {
  it('nella pagina c e un solo pulsante primario, quello delle votazioni', () => {
    const primari = [...pagina.matchAll(/variant="primary"[\s\S]*?@click="(\w+)"/g)].map((m) => m[1])
    expect(primari).toEqual(['generaAventiDiritto'])
  })

  it('i link Personalizza e Report su misura non sono rossi', () => {
    const stile = sorgente.slice(sorgente.indexOf('<style'))
    const regola = (sel) => stile.slice(stile.indexOf(`${sel} {`), stile.indexOf('}', stile.indexOf(`${sel} {`)))
    expect(regola('.link-azione')).not.toMatch(/accent/)
    expect(regola('.link-azione--primario')).not.toMatch(/accent/)
  })
})
