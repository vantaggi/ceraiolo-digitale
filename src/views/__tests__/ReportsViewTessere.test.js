import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { generateAllCardsPDF } from '@/services/export'
import { getAllSociWithTesseramenti, updateSetting } from '@/services/db'
import ReportsView from '../ReportsView.vue'

// 13 soci inventati, tutti con il pagamento di quest'anno
const ANNO = new Date().getFullYear()
const soci = Array.from({ length: 13 }, (_, i) => ({
  id: i + 1,
  cognome: `Cognome${i}`,
  nome: 'Nome',
  data_nascita: '1980-01-01',
  tesseramenti: [{ anno: ANNO }],
}))
let impostazioni = {}

vi.mock('@/services/db', () => ({
  getAllSociWithTesseramenti: vi.fn(async () => soci),
  getNewMembersByYear: vi.fn(),
  getCompletePaymentList: vi.fn(),
  getMembersByGroup: vi.fn(),
  getUniqueGroups: vi.fn(async () => []),
  getGroupCountsForYear: vi.fn(),
  getChurnList: vi.fn(),
  getActiveMembersLast5Years: vi.fn(),
  getSetting: vi.fn(async (chiave, predefinito) => impostazioni[chiave] ?? predefinito),
  updateSetting: vi.fn(async (chiave, valore) => {
    impostazioni[chiave] = valore
  }),
}))
vi.mock('@/services/export', () => ({
  generateRenewalListPDF: vi.fn(),
  generateAllCardsPDF: vi.fn(async () => [{ blob: new Blob(), filename: 't.pdf', count: 13 }]),
  generateNewMembersPDF: vi.fn(),
  generateCompletePaymentListPDF: vi.fn(),
  generateMembersByGroupPDF: vi.fn(),
  generateGroupCountsPDF: vi.fn(),
  generateChurnPDF: vi.fn(),
  generateAventiDirittoPDF: vi.fn(),
  generateActiveMembersPDF: vi.fn(),
}))
vi.mock('@/services/exportBeta', () => ({ generateBetaDynamicPDF: vi.fn() }))
vi.mock('@/utils/scarica', () => ({ scaricaBlob: vi.fn() }))
vi.mock('vue-toastification', () => ({
  useToast: () => ({ success() {}, error() {}, info() {}, warning() {} }),
}))

const RouterLink = { props: ['to'], template: '<a><slot /></a>' }

const monta = async () => {
  const wrapper = mount(ReportsView, {
    attachTo: document.body,
    global: { stubs: { RouterLink, AppIcon: true, ControlloQuote: true } },
  })
  await flushPromises()
  return wrapper
}

const pulsanteGenera = (wrapper) =>
  wrapper.findAll('button').find((b) => b.text().includes('Genera tessere'))
const finestra = () => document.querySelector('[role="dialog"]')
const conferma = async () => {
  finestra().querySelector('form').dispatchEvent(new Event('submit'))
  await flushPromises()
}

describe('Genera tessere: finestra per i fogli impilati', () => {
  beforeEach(() => {
    impostazioni = {}
    vi.clearAllMocks()
    document.body.innerHTML = ''
  })

  it('con nessun socio non esce un PDF vuoto', async () => {
    getAllSociWithTesseramenti.mockResolvedValue([])
    const wrapper = await monta()
    await pulsanteGenera(wrapper).trigger('click')
    await conferma()
    expect(generateAllCardsPDF).not.toHaveBeenCalled()
    getAllSociWithTesseramenti.mockResolvedValue(soci)
  })

  it('il pulsante apre la finestra e non genera subito', async () => {
    const wrapper = await monta()
    await pulsanteGenera(wrapper).trigger('click')
    expect(finestra()).not.toBeNull()
    expect(finestra().textContent).toContain('13 tessere, una per pagina')
    expect(generateAllCardsPDF).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('senza la spunta le tessere sono in ordine semplice', async () => {
    const wrapper = await monta()
    await pulsanteGenera(wrapper).trigger('click')
    await conferma()
    expect(generateAllCardsPDF).toHaveBeenCalledTimes(1)
    expect(generateAllCardsPDF.mock.lastCall[3]).toBe(0)
    expect(finestra()).toBeNull()
    wrapper.unmount()
  })

  it('con la spunta e 6 per pagina: ordine per i fogli impilati, la scelta si ricorda', async () => {
    const wrapper = await monta()
    await pulsanteGenera(wrapper).trigger('click')
    const spunta = finestra().querySelector('input[type="checkbox"]')
    spunta.checked = true
    spunta.dispatchEvent(new Event('change'))
    await flushPromises()
    expect(finestra().textContent).toContain('3 fogli')
    await conferma()
    expect(generateAllCardsPDF.mock.lastCall[3]).toBe(6)
    expect(updateSetting).toHaveBeenCalledWith('tesserePerFoglio', 6)
    wrapper.unmount()

    // Riaperta la pagina, la spunta e il numero sono quelli di prima
    const di_nuovo = await monta()
    await pulsanteGenera(di_nuovo).trigger('click')
    expect(finestra().querySelector('input[type="checkbox"]').checked).toBe(true)
    expect(finestra().querySelector('input[type="number"]').value).toBe('6')
    di_nuovo.unmount()
  })

  it('un numero fuori da 2-24 blocca la generazione e lo dice', async () => {
    impostazioni = { tesserePerFoglio: 6 }
    const wrapper = await monta()
    await pulsanteGenera(wrapper).trigger('click')
    const numero = finestra().querySelector('input[type="number"]')
    numero.value = '1'
    numero.dispatchEvent(new Event('input'))
    await flushPromises()
    expect(finestra().textContent).toContain('Scrivi un numero da 2 a 24')
    await conferma()
    expect(generateAllCardsPDF).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
