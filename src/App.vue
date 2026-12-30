<script setup>
import { useThemeStore } from './stores/theme'
import logoSantantoniari from '@/assets/logo_santantoniari.jpg'
import { useRoute, useRouter } from 'vue-router'
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import KeyboardShortcutsModal from '@/components/KeyboardShortcutsModal.vue'
import AppDialog from '@/components/AppDialog.vue'
import AppIcon from '@/components/base/AppIcon.vue'
import BackupStatus from '@/components/BackupStatus.vue'
import AggiornamentoPronto from '@/components/AggiornamentoPronto.vue'
import MenuTema from '@/components/MenuTema.vue'
import { SEZIONI, sezioneDi } from '@/router/sezioni'

const themeStore = useThemeStore()
const router = useRouter()
const route = useRoute()
const sezioneAttiva = computed(() => sezioneDi(route.path))
const showShortcutsModal = ref(false)

const handleGlobalKeydown = (e) => {
  // Ignore if typing in input/textarea (unless it involves modifiers checking context?)
  // But ? is printable, so checks are needed.
  const isTyping = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA'

  // Ctrl+K -> Global Search (Go to Home)
  if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
    e.preventDefault()
    router.push({ path: '/', query: { action: 'search', t: Date.now() } })
    return
  }

  // ? -> Toggle Help (Shift + /)
  if (e.key === '?' && !isTyping) {
    e.preventDefault()
    showShortcutsModal.value = !showShortcutsModal.value
    return
  }

  // Esc -> Close Modal if open
  if (e.key === 'Escape' && showShortcutsModal.value) {
    showShortcutsModal.value = false
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <div id="app-layout">
    <header class="app-header">
      <div class="logo-container">
        <img
          :src="logoSantantoniari"
          alt="Logo Santantoniari"
          class="logo app-logo"
          :class="{ 'logo-dark': themeStore.currentTheme === 'dark' }"
        />
        <div class="app-identity">
          <h1 class="app-title">Ceraiolo Digitale</h1>
          <div class="app-stato">
            <BackupStatus />
            <AggiornamentoPronto />
          </div>
        </div>
      </div>
      <nav>
        <RouterLink
          v-for="sezione in SEZIONI"
          :key="sezione.nome"
          :to="sezione.to"
          class="nav-link"
          :class="{ 'nav-link--active': sezioneAttiva === sezione.nome }"
          :aria-current="sezioneAttiva === sezione.nome ? 'page' : undefined"
          ><AppIcon :name="sezione.icona" /> {{ sezione.nome }}</RouterLink
        >
        <span class="nav-hint" title="Cerca un socio da qualsiasi pagina"><kbd>Ctrl</kbd>+<kbd>K</kbd> cerca</span>
        <MenuTema />
      </nav>
    </header>
    <main class="app-content">
      <RouterView />
    </main>
    <KeyboardShortcutsModal :isVisible="showShortcutsModal" @close="showShortcutsModal = false" />
    <AppDialog />
  </div>
</template>

<style scoped>
#app-layout {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  background-color: var(--color-background);
  color: var(--color-text-primary);
}
.app-header {
  display: flex;
  flex-wrap: wrap; /* a finestra stretta il menu va sotto il titolo, non fuori dallo schermo */
  align-items: center;
  justify-content: space-between;
  gap: var(--space-16);
  padding: var(--space-16) var(--space-32);
  background-color: var(--color-surface);
  box-shadow: var(--shadow-md);
  border-bottom: 3px solid var(--color-accent);
  transition:
    background-color var(--duration-base) var(--ease-standard),
    border-color var(--duration-base) var(--ease-standard);
}
.logo-container {
  display: flex;
  align-items: center;
  gap: var(--space-16);
}
.logo {
  height: 50px;
  width: auto;
  /* Blend mode to make white background transparent */
  mix-blend-mode: multiply;
  border-radius: var(--radius-control);
}

.app-logo {
  mix-blend-mode: multiply;
  transition: all var(--duration-base) var(--ease-standard);
}

/*
  In Dark Mode:
  1. Invert colors: Black logo -> White logo, White BG -> Black BG
  2. Switch blend mode to SCREEN: Black BG becomes transparent, White logo remains visible
*/
.logo-dark {
  filter: invert(1) grayscale(100%);
  mix-blend-mode: screen;
}

.app-identity {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-4);
}
.app-stato {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-8);
}
.app-title {
  font-size: 1.5rem;
  margin-bottom: 0;
  color: var(--color-text-primary);
  font-weight: 700;
}
.app-content {
  flex-grow: 1;
  padding: var(--space-32);
}

nav {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-16);
  align-items: center;
}

/* Sugli schermi larghi il menu non si stringe: quando compare un secondo stato (Nuova
   versione pronta) va a capo la riga di stato sotto il titolo, non le voci del menu. */
@media (min-width: 1200px) {
  nav {
    flex-shrink: 0;
  }
}

.nav-link {
  padding: var(--space-12) var(--space-24);
  background-color: transparent;
  color: var(--color-text-primary);
  text-decoration: none;
  border-radius: var(--radius-control);
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid transparent;
  transition: all var(--duration-base) var(--ease-standard);
}

.nav-link:hover {
  background-color: var(--color-surface-hover);
  color: var(--color-accent);
  border-color: var(--color-border);
  transform: translateY(-1px);
}

.nav-link.nav-link--active {
  background-color: var(--color-accent);
  color: var(--on-accent);
  border-color: var(--color-accent);
}

.nav-hint {
  font-size: var(--font-size-caption);
  color: var(--color-text-secondary);
  white-space: nowrap;
}

.nav-hint kbd {
  font-family: inherit;
  padding: 0 var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  background-color: var(--color-surface);
}

/* Sotto i 900 px il suggerimento Ctrl+K lascia il posto al menu su una riga sola */
@media (max-width: 899px) {
  .nav-hint {
    display: none;
  }
}

/* Responsive Mobile */
@media (max-width: 768px) {
  .app-header {
    flex-direction: column;
    padding: var(--space-16);
    gap: var(--space-16);
  }

  nav {
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--space-8);
    width: 100%;
  }

  .nav-hint {
    display: none;
  }

  .nav-link {
    flex: 1 1 calc(50% - 1rem);
    text-align: center;
    padding: var(--space-8);
    font-size: var(--font-size-label);
  }

  .app-content {
    padding: var(--space-16);
  }
}
</style>
