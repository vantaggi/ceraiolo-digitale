import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

// Solo dati inventati
const SOCIO = { id: 1, cognome: 'Rossi', nome: 'Mario' }
const indirizzo = vi.hoisted(() => ({ query: {}, push: vi.fn() }))
vi.mock('@/services/db', () => ({
  db: {
    soci: {
      count: async () => 1,
      where: () => ({ anyOf: () => ({ toArray: async () => [SOCIO] }) }),
    },
    tesseramenti: { where: () => ({ equals: () => ({ count: async () => 0 }) }) },
  },
  getAllSociWithTesseramenti: vi.fn(async () => []),
  addTesseramenti: vi.fn(),
  applyFiltersAndSearch: vi.fn(async () => [SOCIO]),
  getAnniPagatiDiSoci: async () => new Map(),
  getRecentActivity: vi.fn(async () => []),
  getUniqueGroups: async () => [],
}))
vi.mock('@/services/export', () => ({
  generateAndDownloadSociPDF: vi.fn(),
  generateSingleCardPDF: vi.fn(),
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: indirizzo.query }),
  useRouter: () => ({ push: indirizzo.push, replace: vi.fn() }),
  RouterLink: { template: '<a><slot /></a>' },
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('vue-toastification', () => ({ useToast: () => toast }))

const { addTesseramenti, applyFiltersAndSearch, getAllSociWithTesseramenti, getRecentActivity } =
  await import('@/services/db')
const { generateAndDownloadSociPDF } = await import('@/services/export')
const { default: HomeView } = await import('../HomeView.vue')

const aggiorna = vi.fn()
const monta = async () => {
  const wrapper = mount(HomeView, {
    attachTo: document.body,
    global: {
      stubs: {
        RouterLink: { template: '<a><slot /></a>' },
        AppIcon: true,
        AddPaymentModal: true,
        ElencoSoci: { name: 'ElencoSoci', template: '<div />' },
        AndamentoTesseramento: { template: '<div />', methods: { aggiorna } },
      },
    },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  localStorage.clear()
  indirizzo.query = {}
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('Home: ricerca e pagamento', () => {
  it("la ricerca ricordata e' selezionata: scrivendo si sostituisce", async () => {
    sessionStorage.setItem('ricerca_soci', JSON.stringify({ searchTerm: 'rossi' }))
    const wrapper = await monta()
    const campo = wrapper.get('input[type="text"], input[type="search"]').element
    expect(campo.value).toBe('rossi')
    const tutto = () => [campo.selectionStart, campo.selectionEnd]
    expect(tutto()).toEqual([0, 5])
    campo.setSelectionRange(5, 5)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))
    expect(tutto()).toEqual([0, 5])
  })

  it("dopo un pagamento ricalcola l'andamento, e un doppio clic salva una volta", async () => {
    localStorage.setItem('recent_members', '[1]')
    const wrapper = await monta()
    wrapper.getComponent({ name: 'ElencoSoci' }).vm.$emit('paga', SOCIO)
    await flushPromises()
    const modale = wrapper.getComponent({ name: 'AddPaymentModal' })
    const dati = { details: { quota_pagata: 10 }, years: [2026], socioId: '1' }
    modale.vm.$emit('payments-saved', dati)
    modale.vm.$emit('payments-saved', dati)
    await flushPromises()
    expect(addTesseramenti).toHaveBeenCalledTimes(1)
    expect(aggiorna).toHaveBeenCalledTimes(1)
  })

  it('il PDF della pagina Soci lascia fuori i deceduti e lo dice', async () => {
    sessionStorage.setItem('ricerca_soci', JSON.stringify({ searchTerm: 'rossi' }))
    const deceduto = { id: 2, cognome: 'Rossi', nome: 'Aldo', deceduto: true }
    applyFiltersAndSearch.mockResolvedValue([SOCIO, deceduto])
    getAllSociWithTesseramenti.mockResolvedValueOnce([SOCIO, deceduto])
    const wrapper = await monta()
    await new Promise((r) => setTimeout(r, 320))
    const esporta = () =>
      wrapper.findAll('button').find((b) => b.text().includes('Esporta PDF')).trigger('click')
    await esporta()
    await flushPromises()
    expect(generateAndDownloadSociPDF).toHaveBeenCalledWith([SOCIO])
    expect(toast.success).toHaveBeenCalledWith('PDF generato: 1 deceduto escluso')
    getAllSociWithTesseramenti.mockResolvedValueOnce([deceduto])
    await esporta()
    await flushPromises()
    expect(generateAndDownloadSociPDF).toHaveBeenCalledTimes(1)
    expect(toast.info).toHaveBeenCalledTimes(1)
    applyFiltersAndSearch.mockResolvedValue([SOCIO])
  })

  it("le modifiche di oggi mostrano l'ora, quelle di prima anche il giorno", async () => {
    const oggi = new Date()
    oggi.setHours(9, 5)
    const voce = (id, ora) => ({ id, type: 'soci', description: `M${id}`, timestamp: ora })
    getRecentActivity.mockResolvedValueOnce([
      voce(2, oggi.getTime()),
      voce(1, new Date(2025, 11, 3, 18, 40).getTime()),
    ])
    const wrapper = await monta()
    expect(wrapper.findAll('.activity-time').map((e) => e.text())).toEqual([
      '09:05',
      '03/12, 18:40',
    ])
  })

  it("Ctrl+K da un'altra pagina: quello che si scrive subito non si perde", async () => {
    indirizzo.query = { action: 'search' }
    const wrapper = await monta()
    const campo = wrapper.get('#cerca-socio')
    await campo.setValue('v')
    campo.element.setSelectionRange(1, 1)
    await new Promise((r) => setTimeout(r, 130))
    expect(document.activeElement).toBe(campo.element)
    expect([campo.element.selectionStart, campo.element.selectionEnd]).toEqual([1, 1])
  })

  it('Invio durante una ricerca nuova non apre il socio di quella vecchia', async () => {
    let finisci
    // Solo questa ricerca: quelle rimandate dai test di prima non la prendono
    applyFiltersAndSearch.mockImplementation((filtri) =>
      filtri.searchTerm === 'rossi m' && !finisci
        ? new Promise((r) => (finisci = () => r([SOCIO])))
        : Promise.resolve([SOCIO]),
    )
    const wrapper = await monta()
    const campo = wrapper.get('#cerca-socio')
    await campo.setValue('rossi m')
    await new Promise((r) => setTimeout(r, 320))
    await campo.setValue('zorro') // la prima ricerca non e' ancora finita
    finisci()
    await flushPromises()
    await campo.trigger('keydown', { key: 'Enter' })
    expect(indirizzo.push).not.toHaveBeenCalled()
  })
})
