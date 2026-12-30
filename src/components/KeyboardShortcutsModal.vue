<template>
  <BaseModal :open="isVisible" title="Scorciatoie da tastiera" size="lg" @close="$emit('close')">
    <div class="shortcuts-grid">
      <!-- Global -->
      <div class="shortcut-group">
        <h4>Globali</h4>
        <ul class="shortcut-list">
          <li>
            <span class="key">Ctrl</span> + <span class="key">K</span>
            <span class="desc">Ricerca Globale</span>
          </li>
          <li>
            <span class="key">?</span>
            <span class="desc">Mostra questa guida</span>
          </li>
        </ul>
      </div>

      <!-- Home / Lists (Implied general nav) -->
      <div class="shortcut-group">
        <h4>Liste / Ricerca</h4>
        <ul class="shortcut-list">
          <li>
            <span class="key">↑</span> / <span class="key">↓</span>
            <span class="desc">Seleziona socio</span>
          </li>
          <li>
            <span class="key">Invio</span>
            <span class="desc">Apri dettaglio</span>
          </li>
        </ul>
      </div>

      <!-- Detail View -->
      <div class="shortcut-group">
        <h4>Dettaglio Socio</h4>
        <ul class="shortcut-list">
          <li>
            <span class="key">J</span> / <span class="key">→</span>
            <span class="desc">Socio successivo</span>
          </li>
          <li>
            <span class="key">K</span> / <span class="key">←</span>
            <span class="desc">Socio precedente</span>
          </li>
          <li>
            <span class="key">Ctrl</span> + <span class="key">E</span>
            <span class="desc">Modifica</span>
          </li>
          <li>
            <span class="key">Ctrl</span> + <span class="key">S</span>
            <span class="desc">Salva</span>
          </li>
        </ul>
      </div>

      <!-- Batch Entry -->
      <div class="shortcut-group">
        <h4>Registra ricevute</h4>
        <ul class="shortcut-list">
          <li>
            <span class="key">Invio</span>
            <span class="desc">Registra il socio scelto</span>
          </li>
          <li>
            <span class="key">Ctrl</span> + <span class="key">Invio</span>
            <span class="desc">Ricevuta successiva</span>
          </li>
          <li>
            <span class="key">Esc</span>
            <span class="desc">Svuota la ricerca</span>
          </li>
          <li>
            <span class="key">←</span> / <span class="key">→</span>
            <span class="desc">Cambia ricevuta (ricerca vuota)</span>
          </li>
        </ul>
      </div>
    </div>
  </BaseModal>
</template>

<script setup>
import BaseModal from '@/components/base/BaseModal.vue'

defineProps({
  isVisible: {
    type: Boolean,
    default: false,
  },
})

defineEmits(['close'])
</script>

<style scoped>
.shortcuts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  gap: var(--space-32);
}

.shortcut-group h4 {
  color: var(--color-accent);
  margin-bottom: var(--space-16);
  font-size: var(--font-size-body);
  border-bottom: 1px solid var(--color-border);
  padding-bottom: var(--space-8);
}

.shortcut-list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.shortcut-list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--space-12);
}

.key {
  display: inline-block;
  background-color: var(--color-background);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  padding: 0 var(--space-4);
  font-family: monospace;
  font-weight: 600;
  font-size: var(--font-size-label);
  color: var(--color-text-primary);
  box-shadow: var(--shadow-sm);
}

.desc {
  color: var(--color-text-secondary);
  font-size: var(--font-size-label);
}
</style>
