<script setup lang="ts">
import { computed } from 'vue';

import { colorOf, sourceLabel } from '../lib/colors';
import { CONVENTION_KINDS, conventionOfSchema, DATA_FORMATS, formatOfSchema } from '../lib/conventions';
import type { EmbeddedSourceInfo } from '../lib/embedded-probe';
import { isHttpUrl, PREFIXES_WITHOUT_SCHEMA, repoUrl } from '../lib/extensions';
import { schemaLayer, schemaOrigin } from '../lib/layers';
import { inlineMarkdown } from '../lib/markdown';
import { CORE, coreSchemaUrl, type SourceInfo } from '../lib/model';
import { softwareFor } from '../lib/software';
import { isVendored } from '../lib/vendored';
import Checked from './Checked.vue';
import type { FieldPlace } from './FieldInfo.vue';
import LayerBadge from './LayerBadge.vue';
import SoftwareInfo from './SoftwareInfo.vue';

/** Information on a schema whose fields are grouped together: STAC core, an extension, a data format or a convention. */
const props = defineProps<{
    source: string;
    info?: SourceInfo | EmbeddedSourceInfo;
    sources: SourceInfo[];
    /** Object or node types where the schema places fields. */
    places: FieldPlace[];
    /** Fields of the schema in the clicked object (a grouped chip), listed first. */
    here: string[];
    /** The schema's fields are highlighted (others dimmed). */
    focused: boolean;
}>();
const emit = defineEmits<{ close: []; field: [name: string]; place: [place: FieldPlace]; focus: [] }>();

const format = computed(() => formatOfSchema(props.source));
const known = computed(() => conventionOfSchema(props.source));
const embedded = computed(() => !!format.value || !!known.value || (!!props.info && 'kind' in props.info));
const origin = computed(() => schemaOrigin(props.source, isVendored(props.source)));
const unknown = computed(() => props.source.startsWith('?'));
/** A prefix that another specification defines without a STAC extension schema (openEO's `openeo:`). */
const withoutSchema = computed(() => (unknown.value ? PREFIXES_WITHOUT_SCHEMA[props.source.slice(1)] : undefined));

const kind = computed(() => {
    if (props.source === CORE) return 'STAC core';
    if (unknown.value) return 'Unknown';
    if (format.value || (props.info && 'kind' in props.info && props.info.kind === 'format')) return 'Data format';
    const conventionKind = known.value?.convention.kind ?? (props.info && 'kind' in props.info ? props.info.kind : undefined);
    if (conventionKind) return CONVENTION_KINDS.find((k) => k.kind === conventionKind)?.title.replace(/s$/, '') ?? 'Data convention';
    return 'STAC extension';
});
/** The layer the schema belongs to, its version and maturity, and how current our information about it is. */
const layer = computed(() => {
    const found = schemaLayer(props.source, props.info?.version);
    if (found) return found;
    return unknown.value ? undefined : { layer: (format.value ? 'format' : 'convention') as 'format' | 'convention', kind: kind.value };
});

const description = computed(() => {
    if (props.source === CORE) {
        return 'The fields the STAC specification itself defines for Catalogs, Collections and Items (GeoJSON Features), including Common Metadata, links and assets.';
    }
    return props.info?.description ?? known.value?.convention.description ?? format.value?.description;
});

const formats = computed(() => {
    if (format.value || !props.info || !('formats' in props.info)) return [];
    return props.info.formats.map((id) => DATA_FORMATS.find((f) => f.id === id)?.title ?? id);
});

const links = computed(() => {
    const out: { label: string; href: string; title: string }[] = [];
    if (unknown.value) return out;
    if (props.source === CORE) {
        const version = props.info?.version;
        out.push({ label: 'specification ↗', href: `https://github.com/radiantearth/stac-spec/tree/${version ? `v${version}` : 'master'}`, title: 'Open the STAC specification in a new tab' });
        if (version) {
            out.push(
                { label: 'Catalog schema ↗', href: coreSchemaUrl('Catalog', version), title: `Open the published STAC ${version} Catalog JSON Schema in a new tab` },
                { label: 'Collection schema ↗', href: coreSchemaUrl('Collection', version), title: `Open the published STAC ${version} Collection JSON Schema in a new tab` },
                { label: 'Item schema ↗', href: coreSchemaUrl('Feature', version), title: `Open the published STAC ${version} Item JSON Schema in a new tab` },
            );
            if (isVendored(coreSchemaUrl('Feature', version))) {
                out.push({
                    label: 'documented copies ↗',
                    href: `https://github.com/hamk-uas/stac-schema-explorer/tree/main/schemas/schemas.stacspec.org/v${version}`,
                    title: 'Open the enriched STAC core schemas with titles and descriptions on GitHub in a new tab',
                });
            }
        }
        return out;
    }
    const specification = known.value?.convention.versions.find((v) => v.version === known.value?.version)?.specification
        ?? known.value?.convention.specification ?? format.value?.specification
        ?? (props.info && 'specification' in props.info ? props.info.specification : undefined);
    if (isHttpUrl(specification)) out.push({ label: 'specification ↗', href: specification, title: 'Open the specification in a new tab' });
    const repo = repoUrl(props.source);
    if (isHttpUrl(repo) && repo !== specification) out.push({ label: 'site ↗', href: repo, title: 'Open the repository (README) in a new tab' });
    if (isHttpUrl(props.source)) out.push({ label: 'schema ↗', href: props.source, title: 'Open the published JSON Schema in a new tab' });
    if (isVendored(props.source) && isHttpUrl(props.source)) {
        const { host, pathname } = new URL(props.source);
        out.push({ label: 'documented copy ↗', href: `https://github.com/hamk-uas/stac-schema-explorer/blob/main/schemas/${host}${pathname}`, title: 'Open the enriched copy with titles and descriptions on GitHub in a new tab' });
    }
    return out;
});

const hereSet = computed(() => new Set(props.here));
const software = computed(() => softwareFor(props.source));
const fields = computed(() => props.info?.fields ?? []);
const fieldTitle = (name: string) => {
    const doc = props.info?.docs[name];
    return [doc?.title, doc?.type, 'Click to open field details and highlight it in the JSON panel.'].filter(Boolean).join('\n');
};
const placeTitle = (place: FieldPlace) => [...place.locations.filter(Boolean), 'Click to jump to this location in the example JSON.'].join('\n');
</script>

<template>
  <section class="schema-info" :style="{ '--c': colorOf(source) }" aria-label="Schema information">
    <header>
      <span class="marker" :class="{ square: embedded }" aria-hidden="true" />
      <span class="title">{{ sourceLabel(source, info ? [info, ...sources] : sources) }}</span>
      <LayerBadge v-if="layer" :layer="layer.layer" :label="kind" />
      <span v-else class="kind">{{ kind }}</span>
      <span v-if="origin" class="origin-badge" :class="origin.kind" :title="origin.summary">{{ origin.badge }}</span>
      <span v-if="layer && 'maturity' in layer && layer.maturity" class="maturity" title="Maturity the convention states">{{ layer.maturity }}</span>
      <button type="button" class="close" title="Click to close schema information" aria-label="Close schema information" @click="emit('close')">×</button>
    </header>
    <p v-if="layer && 'checked' in layer && layer.checked" class="currency">
      <Checked
        :date="layer.checked.date"
        :latest="layer.checked.latest"
        :version="'version' in layer ? layer.version : undefined"
        :source="layer.checked.source"
      />
      <span v-if="layer.checked.note" class="note">{{ layer.checked.note }}</span>
    </p>
    <p v-if="links.length || info?.prefixes.length" class="links">
      <code v-for="p in info?.prefixes ?? []" :key="p" class="prefix">{{ p }}:</code>
      <a v-for="link in links" :key="link.label" :href="link.href" target="_blank" rel="noopener" :title="link.title">{{ link.label }}</a>
    </p>
    <!-- v-html is safe: inlineMarkdown escapes everything except the code spans and links it creates. -->
    <p v-if="description" class="description" v-html="inlineMarkdown(description)" />
    <template v-else-if="withoutSchema">
      <!-- v-html is safe: inlineMarkdown escapes everything except the code spans and links it creates. -->
      <p class="description"><strong>{{ withoutSchema.title }}.</strong> <span v-html="inlineMarkdown(withoutSchema.description)" /></p>
      <p class="links"><a :href="withoutSchema.url" target="_blank" rel="noopener">specification ↗</a></p>
    </template>
    <p v-else-if="unknown && source !== '?'" class="missing">
      The document uses fields with the prefix <code>{{ source.slice(1) }}:</code>, but no selected or declared extension defines them.
    </p>
    <p v-else-if="unknown" class="missing">Fields that no selected or declared schema defines.</p>
    <p v-else class="missing">The schema has no description of itself.</p>
    <p v-if="info?.error" class="error">{{ info.error }}</p>
    <p v-if="formats.length" class="row"><LayerBadge layer="format" :label="formats.length === 1 ? 'Format' : 'Formats'" /> {{ formats.join(', ') }}</p>
    <div v-if="places.length" class="places">
      <span class="label">Fields allowed in</span>
      <ul>
        <li v-for="place in places" :key="`${place.type} ${place.label}`">
          <button
            type="button"
            :class="place.kind"
            :title="placeTitle(place)"
            @click="emit('place', place)"
          >{{ place.label }}</button>
        </li>
      </ul>
    </div>
    <div v-if="here.length" class="fields">
      <span class="label">Here ({{ here.length }})</span>
      <ul>
        <li v-for="name in here" :key="name">
          <button type="button" :title="fieldTitle(name)" @click="emit('field', name)">{{ name }}</button>
        </li>
      </ul>
    </div>
    <details v-if="fields.length > here.length" class="fields" :open="!here.length">
      <summary title="Click to expand or collapse all fields defined by this schema"><span class="label">All fields ({{ fields.length }})</span></summary>
      <ul>
        <li v-for="name in fields" :key="name">
          <button type="button" :class="{ here: hereSet.has(name) }" :title="fieldTitle(name)" @click="emit('field', name)">{{ name }}</button>
        </li>
      </ul>
    </details>
    <p v-if="info?.unsampled.length" class="missing">No valid example value could be generated for: {{ info.unsampled.join(', ') }}</p>
    <SoftwareInfo :uses="software" />
    <p class="actions">
      <button
        type="button"
        class="toggle"
        :aria-pressed="focused"
        :title="focused ? 'Click to clear highlighting and show all schemas at full contrast' : 'Click to highlight this schema\'s fields and dim all others'"
        @click="emit('focus')"
      >
        {{ focused ? 'Stop highlighting its fields' : 'Highlight its fields' }}
      </button>
    </p>
  </section>
</template>

<style scoped>
.schema-info {
  padding: 10px 14px 12px;
  background: var(--layer);
  max-height: 45vh;
  overflow: auto;
  font-size: 13px;
}
header {
  display: flex;
  align-items: center;
  gap: 8px;
}
.marker {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--c);
  flex: none;
}
.marker.square {
  border-radius: 2px;
}
.title {
  font: 600 14px var(--sans);
  color: var(--slate-800);
}
.kind {
  font: 500 10px var(--sans);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--slate-600);
  background: var(--field);
  border-radius: 4px;
  padding: 1px 5px;
}
.maturity,
.origin-badge {
  font: 600 10px var(--sans);
  border-radius: 4px;
  padding: 1px 5px;
}
.maturity,
.origin-badge.authored,
.origin-badge.remote {
  color: var(--warn);
  background: var(--warn-bg);
}
.origin-badge.enriched {
  color: var(--teal-700);
  background: var(--teal-100);
}
.currency {
  margin: 2px 0 6px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: baseline;
}
.currency .note {
  font-size: 11px;
  color: var(--slate-500);
}
.close {
  margin-left: auto;
  border: 0;
  background: none;
  font-size: 18px;
  cursor: pointer;
  color: var(--slate-500);
}
.links {
  margin: 4px 0 8px;
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 12px;
  flex-wrap: wrap;
}
.links a {
  color: var(--indigo-600);
}
.prefix {
  font-size: 11px;
}
.label {
  font: 600 11px var(--sans);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--slate-500);
  margin-right: 6px;
}
.description {
  margin: 0 0 8px;
  line-height: 1.5;
  color: var(--slate-800);
}
.missing {
  color: var(--amber-700);
  font-size: 12px;
}
.error {
  color: var(--red-700);
  font-size: 12px;
}
.row {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--slate-700);
}
.places,
.fields {
  margin-bottom: 8px;
}
.fields summary {
  cursor: pointer;
}
.places ul,
.fields ul {
  list-style: none;
  padding: 0;
  margin: 4px 0 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.places button,
.fields button {
  font: 500 11px var(--sans);
  border: 1.5px solid color-mix(in srgb, var(--c) var(--edge), transparent);
  border-radius: 999px;
  background: var(--bg);
  padding: 1px 8px;
  cursor: pointer;
  color: var(--slate-700);
}
.fields button {
  font-family: var(--mono);
}
.fields button.here {
  background: color-mix(in srgb, var(--c) 14%, var(--bg));
}
.places button.presence {
  border-style: dashed;
}
.actions {
  margin: 4px 0 0;
}
.toggle {
  font: 500 12px var(--sans);
  border: 0;
  border-radius: 6px;
  background: var(--field);
  padding: 3px 10px;
  cursor: pointer;
  color: var(--slate-700);
}
.toggle[aria-pressed='true'] {
  font-weight: 600;
  background: color-mix(in srgb, var(--c) 20%, transparent);
  color: color-mix(in srgb, var(--c) 75%, var(--ink));
}
:deep(code) {
  font-family: var(--mono);
  background: var(--field);
  border-radius: 3px;
  padding: 0 3px;
}
</style>
