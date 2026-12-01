<script setup lang="ts">
import { LAYERS, SCHEMA_ORIGINS, STALE_MONTHS } from '../lib/layers';
</script>

<template>
  <ul class="legend">
    <li><span class="doc">▯ Collection</span> STAC document: a separate JSON file</li>
    <li><span class="node">◫ Zarr v3 group</span> node of metadata embedded in a data file (Zarr, netCDF, TIFF), not STAC</li>
    <li><span class="glyph">{}</span> object inside a document <span class="glyph">[{}]</span> object in an array</li>
    <li><span class="geo">properties</span> GeoJSON Feature properties of an Item</li>
    <li><span class="chip">cube:*</span> fields validated there by the schema; <code>prefix:*</code> means all fields of that prefix, otherwise they are named</li>
    <li><span class="chip presence">cube:*</span> presence only: the value is not validated there, but counts towards the extension's “use at least one field” rule</li>
    <li><span class="chip possible">cf:*</span> allowed, not populated (explored URLs)</li>
    <li><span class="chip unexpected">foo:bar</span> populated, but no selected or declared schema places it there (declared: in <code>stac_extensions</code>, <code>zarr_conventions</code> or <code>Conventions</code>)</li>
    <li><span class="chip added">cube:dimensions ×</span> <span class="chip possible removed">sci:doi +</span> added or removed by a rewrite (explored URLs: + adds, − removes, × undoes)</li>
    <li><span class="chip">node_type*</span> <span class="chip">shape(*)</span> required where it is placed: <strong>*</strong> always, <strong>(*)</strong> when a condition holds (for example on Zarr arrays, not groups); the field's tooltip and information say which. Fields without a mark are optional.</li>
  </ul>
  <h3 class="layers-title">Schema sources</h3>
  <p class="note">Schemas shown here come from three kinds of sources (badged in the details panel):</p>
  <ul class="legend">
    <li v-for="(origin, key) in SCHEMA_ORIGINS" :key="key">
      <span class="origin-badge" :class="key">{{ origin.badge }}</span> {{ origin.about }}
    </li>
  </ul>
  <h3 class="layers-title">Layers</h3>
  <p class="note">Field and schema information say in which layer something is defined, contained, read or written:</p>
  <ul class="legend">
    <li v-for="(layer, key) in LAYERS" :key="key"><span class="layer-symbol" aria-hidden="true">{{ layer.symbol }}</span> <strong>{{ layer.title }}</strong>: {{ layer.about }}</li>
  </ul>
  <p class="note">
    Each says when we checked it and the latest release then; checks older than {{ STALE_MONTHS }} months are flagged as
    possibly outdated, and the latest releases of Python packages are looked up on PyPI.
  </p>
  <p class="note">
    Click a field to open its details and highlight it in the JSON panel, a field group to expand it and view schema
    details, an object to highlight it in the JSON panel, or a schema name in the sidebar to highlight its fields everywhere.
  </p>
</template>

<style scoped>
.legend {
  list-style: none;
  margin: 0;
  padding: 0;
  font-size: 12px;
  color: var(--slate-600);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.doc {
  display: inline-block;
  font: 700 11px var(--sans);
  color: var(--teal-700);
  border-radius: 4px;
  padding: 0 5px;
  background: var(--layer);
}
.glyph {
  font: 600 11px var(--mono);
  color: var(--slate-400);
}
.node {
  display: inline-block;
  font: 700 11px var(--sans);
  color: var(--slate-700);
  border-radius: 4px;
  padding: 0 5px;
  background: var(--layer);
}
.geo {
  font: 500 11px var(--mono);
  background: color-mix(in srgb, var(--green-100) 60%, transparent);
  border-radius: 4px;
  padding: 0 5px;
}
.chip {
  --c: var(--blue-600);
  display: inline-block;
  font: 500 11px var(--mono);
  padding: 0 6px;
  border-radius: 999px;
  border: 1.5px solid color-mix(in srgb, var(--c) var(--edge), transparent);
  color: color-mix(in srgb, var(--c) 80%, var(--ink));
  background: color-mix(in srgb, var(--c) 12%, var(--white));
}
.chip.presence {
  border-style: dashed;
}
.chip.possible {
  background: transparent;
  border-style: dotted;
  border-color: color-mix(in srgb, var(--c) calc(var(--edge) * 0.7), transparent);
  color: color-mix(in srgb, var(--c) 55%, var(--muted));
}
.chip.unexpected {
  border-color: var(--error-accent);
  background: var(--error-bg);
  color: var(--error);
  text-decoration: underline wavy var(--error-accent) 1px;
}
.chip.added,
.chip.removed {
  outline: 2px solid var(--warn-accent);
  outline-offset: 1px;
  margin: 2px 2px 2px 0;
}
.chip.removed {
  outline-style: dashed;
  text-decoration: line-through var(--warn);
}
.note {
  font-size: 11px;
  color: var(--muted);
  margin: 8px 0 0;
}
.layers-title {
  margin: 12px 0 0;
  font: 600 11px var(--sans);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--slate-600);
}
.layer-symbol {
  display: inline-block;
  width: 1.3em;
}
.origin-badge {
  display: inline-block;
  font: 600 10px var(--sans);
  border-radius: 4px;
  padding: 0 5px;
  margin-right: 4px;
}
.origin-badge.enriched {
  color: var(--teal-700);
  background: var(--teal-100);
}
.origin-badge.authored,
.origin-badge.remote {
  color: var(--warn);
  background: var(--warn-bg);
}
</style>
