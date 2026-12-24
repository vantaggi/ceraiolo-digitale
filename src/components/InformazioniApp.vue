<template>
  <section class="informazioni" aria-label="Informazioni">
    <span class="informazioni__marchio">
      <img :src="marchioChiaro" alt="Mad Town Apps" class="informazioni__chiaro" />
      <img :src="marchioScuro" alt="Mad Town Apps" class="informazioni__scuro" />
    </span>
    <p class="informazioni__nome">Ceraiolo Digitale</p>
  </section>
</template>

<script setup>
// Marchio "Mad Town Apps" nei crediti (scelta di Cioti del 24/12/2026: solo nelle informazioni,
// non all'avvio). In queste due app senza la firma «un'app di Cioti», tolta su sua richiesta.
// I file vengono dal kit del marchio e non si modificano:
// la versione chiara su fondo chiaro, quella "su scuro" con il tema scuro.
// Sono dentro l'app (Vite li copia nella build): funzionano senza internet.
import marchioChiaro from '@/assets/marchio/mad_town_apps.svg'
import marchioScuro from '@/assets/marchio/mad_town_apps_su_scuro.svg'
</script>

<style scoped>
.informazioni {
  display: flex;
  align-items: center;
  gap: var(--space-16);
  margin-top: var(--space-48);
  padding-top: var(--space-16);
  border-top: 1px solid var(--border-subtle);
}

/* Regole del kit: intorno almeno mezzo diametro della O; sotto i 90 px il sottotitolo
   non si legge. A 128 px di larghezza la O e' circa 31 px, il margine 16 px. */
.informazioni__marchio {
  display: block;
  flex: none;
  width: calc(var(--space-64) * 2);
  padding: var(--space-16);
}

.informazioni__marchio img {
  width: 100%;
  height: auto;
}

/* Una delle due versioni alla volta, secondo il tema (data-theme sta su <html>). */
.informazioni__chiaro {
  display: block;
}

.informazioni__scuro {
  display: none;
}

[data-theme='dark'] .informazioni__chiaro {
  display: none;
}

[data-theme='dark'] .informazioni__scuro {
  display: block;
}

.informazioni__nome {
  margin: 0;
  font-family: var(--font-family-heading);
  font-size: var(--font-size-body);
  color: var(--text-primary);
}
</style>
