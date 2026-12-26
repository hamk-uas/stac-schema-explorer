import type { ValidateFunction } from 'ajv';

import { CONVENTION_KINDS, conventionOfSchema, DATA_FORMATS, type DataFormat } from './conventions';
import { describeUrl } from './extensions';
import { fieldDoc } from './field-docs';
import type { FieldSchemaRef } from './fields';
import { EMBEDDED_CONTAINERS, type Json, type JsonObject, type Placement, type PlacementKind, type SourceInfo } from './model';
import { getAt, joinPointer } from './pointer';
import { requirementOf } from './requirement';
import { FIELD_HINTS, Sampler } from './sampler';
import { formatErrors, type SchemaStore } from './schemas';

/** Members of a node whose entries are fields of their own: attributes (Zarr, netCDF), TIFF tags and GeoKeys. */
export const CONTAINERS = EMBEDDED_CONTAINERS;

/** One node type of one format, with every field of the selected schemas placed where they allow it. */
export interface NodeTemplate {
    key: string;
    format: string;
    formatTitle: string;
    nodeType: string;
    /** The extreme-case node: every placed field with an example value. */
    doc: JsonObject;
    placements: Placement[];
    /** Selected conventions of the format that place no field in this node type. */
    notApplicable: string[];
    valid: boolean;
    errors: string[];
}

export interface EmbeddedSourceInfo extends SourceInfo {
    /** `format` for a format schema (the counterpart of STAC core), else the convention kind. */
    kind: 'format' | (typeof CONVENTION_KINDS)[number]['kind'];
    /** The container (`attributes`, `tags`, `geo_keys`) of each field, or none for top-level keys of the node. */
    containers: Record<string, string | undefined>;
    /** Formats the schema applies to. */
    formats: string[];
    /** Specification URL declared by the convention schema, when present. */
    specification?: string;
}

export interface EmbeddedProbeResult {
    sources: EmbeddedSourceInfo[];
    nodes: NodeTemplate[];
}

/** Minimal valid nodes of each format and node type, into which fields are probed. */
const BASE_NODES: Record<string, Record<string, JsonObject>> = {
    'zarr-v3': {
        group: { zarr_format: 3, node_type: 'group', attributes: {} },
        array: {
            zarr_format: 3, node_type: 'array', shape: [180, 360], data_type: 'float32',
            chunk_grid: { name: 'regular', configuration: { chunk_shape: [90, 180] } },
            chunk_key_encoding: { name: 'default', configuration: { separator: '/' } },
            fill_value: 'NaN', codecs: [{ name: 'bytes', configuration: { endian: 'little' } }], dimension_names: ['y', 'x'], attributes: {},
        },
    },
    'zarr-v2': {
        group: { zarr_format: 2, node_type: 'group', attributes: {} },
        array: { zarr_format: 2, node_type: 'array', shape: [180, 360], chunks: [90, 180], dtype: '<f4', compressor: null, fill_value: 'NaN', order: 'C', filters: null, attributes: {} },
    },
    netcdf: {
        group: { node_type: 'group', name: '/', dimensions: { y: { size: 180 }, x: { size: 360 } }, attributes: {} },
        variable: { node_type: 'variable', name: 'temperature', data_type: 'float', dimensions: ['y', 'x'], shape: [180, 360], attributes: {} },
    },
    tiff: {
        file: { node_type: 'file', byte_order: 'little-endian', bigtiff: false, image_count: 1 },
        image: { node_type: 'image', index: 0, tags: { ImageWidth: 360, ImageLength: 180 } },
    },
};

type Schema = Record<string, unknown>;
const isSchema = (value: unknown): value is Schema => typeof value === 'object' && value !== null && !Array.isArray(value);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Properties a node schema defines at one level, following `$ref`, `allOf`/`anyOf`/`oneOf` and `if`/`then`/`else`. */
function properties(store: SchemaStore, url: string, pointer: string, out = new Map<string, FieldSchemaRef[]>(), seen = new Set<string>()): Map<string, FieldSchemaRef[]> {
    const key = `${url}#${pointer}`;
    if (seen.has(key)) return out;
    seen.add(key);
    const node = store.resolveAt(url, pointer);
    if (!isSchema(node)) return out;
    if (isSchema(node.properties)) {
        for (const name of Object.keys(node.properties)) {
            const refs = out.get(name) ?? [];
            refs.push({ schemaUrl: url, pointer: joinPointer(pointer, 'properties', name) } as FieldSchemaRef);
            out.set(name, refs);
        }
    }
    if (typeof node.$ref === 'string') {
        const target = new URL(node.$ref, store.baseOf(url));
        const fragment = decodeURIComponent(target.hash.slice(1));
        target.hash = '';
        properties(store, target.toString(), fragment, out, seen);
    }
    for (const keyword of ['allOf', 'anyOf', 'oneOf']) {
        if (Array.isArray(node[keyword])) (node[keyword] as unknown[]).forEach((_, i) => properties(store, url, `${pointer}/${keyword}/${i}`, out, seen));
    }
    for (const keyword of ['then', 'else']) if (isSchema(node[keyword])) properties(store, url, `${pointer}/${keyword}`, out, seen);
    return out;
}

/** Schemas of the items of an array schema, following `$ref` and `allOf`/`anyOf`/`oneOf`. */
function itemsOf(store: SchemaStore, url: string, pointer: string, out: FieldSchemaRef[] = [], seen = new Set<string>()): FieldSchemaRef[] {
    const key = `${url}#${pointer}`;
    if (seen.has(key)) return out;
    seen.add(key);
    const node = store.resolveAt(url, pointer);
    if (!isSchema(node)) return out;
    if (isSchema(node.items)) out.push({ schemaUrl: url, pointer: joinPointer(pointer, 'items') } as FieldSchemaRef);
    if (typeof node.$ref === 'string') {
        const target = new URL(node.$ref, store.baseOf(url));
        const fragment = decodeURIComponent(target.hash.slice(1));
        target.hash = '';
        itemsOf(store, target.toString(), fragment, out, seen);
    }
    for (const keyword of ['allOf', 'anyOf', 'oneOf']) {
        if (Array.isArray(node[keyword])) (node[keyword] as unknown[]).forEach((_, i) => itemsOf(store, url, `${pointer}/${keyword}/${i}`, out, seen));
    }
    return out;
}

interface NodeField {
    name: string;
    container?: string;
    /**
     * For a field inside an object of a container entry, the keys from the container down to that object, `*` for any
     * array item or map entry: `['multiscales', 'layout', '*']` for `spatial:shape` of spatial (added inside an object of
     * another convention) and for `asset` of multiscales (inside its own field).
     */
    path?: string[];
    refs: FieldSchemaRef[];
}

const prefixOfKey = (key: string) => /^([a-z0-9_]+):/i.exec(key)?.[1];

/**
 * Fields a node schema defines: its top-level keys and the entries of its containers. As for STAC extensions, a schema
 * whose container entries have prefixes (`proj:`, `spatial:`) owns only those; its other entries (`multiscales` in the
 * spatial schema) are objects of other conventions, searched for the fields it adds inside them. With `ownValues`, a
 * schema without prefixes also owns the keys of objects within its own entries (`layout` and its items' `asset` in
 * multiscales); the unprefixed keys within a prefixed field's value (PROJJSON of `proj:projjson`) are that value, not fields.
 */
function nodeFields(store: SchemaStore, url: string, ownValues = false): NodeField[] {
    const top = properties(store, url, '');
    const out: NodeField[] = [];
    const nested: NodeField[] = [];
    for (const [name, refs] of top) {
        if (!(CONTAINERS as readonly string[]).includes(name)) {
            out.push({ name, refs });
            continue;
        }
        const children = new Map<string, FieldSchemaRef[]>();
        for (const ref of refs) properties(store, ref.schemaUrl, ref.pointer, children);
        const prefixes = new Set([...children.keys()].map(prefixOfKey).filter((p): p is string => !!p));
        const own = (key: string) => prefixes.size === 0 || prefixes.has(prefixOfKey(key) ?? '');
        const descend = ownValues && prefixes.size === 0;
        const seen = new Set<string>();
        // The schema's own document is searched, and the documents of other conventions it composes (the ref objects of
        // geolocation arrays). Keys of any other document it `$ref`s are fields where they are, but are not searched
        // within (PROJJSON); nor are prefixed keys, whose values belong to their convention (`proj:projjson`).
        const ownDocument = (refs: FieldSchemaRef[]) => refs.filter((r) => r.schemaUrl === url);
        const searchable = (schemaUrl: string) => schemaUrl === url || !!conventionOfSchema(schemaUrl);
        const visit = (ref: FieldSchemaRef, path: string[]) => {
            // Per path: the same definition can hold fields in several places (CRS objects of a coordinate set and of a group).
            const key = `${ref.schemaUrl}#${ref.pointer}|${path.join('/')}`;
            if (seen.has(key) || path.length > 10 || !searchable(ref.schemaUrl)) return;
            seen.add(key);
            for (const [child, allRefs] of properties(store, ref.schemaUrl, ref.pointer)) {
                const childRefs = ownDocument(allRefs).length ? ownDocument(allRefs) : allRefs;
                if (own(child)) {
                    const existing = nested.find((f) => f.name === child && f.path!.join('/') === path.join('/'));
                    if (existing) existing.refs.push(...childRefs);
                    else nested.push({ name: child, container: name, path, refs: [...childRefs] });
                }
                if (!own(child) || (descend && !prefixOfKey(child))) childRefs.forEach((r) => visit(r, [...path, child]));
            }
            for (const item of itemsOf(store, ref.schemaUrl, ref.pointer)) visit(item, [...path, '*']);
            // Entries of a map keyed by name (`axes` keyed by dimension name, `crs` objects of a group keyed by CRS name).
            const node = store.resolveAt(ref.schemaUrl, ref.pointer);
            if (isSchema(node) && isSchema(node.additionalProperties)) {
                visit({ schemaUrl: ref.schemaUrl, pointer: joinPointer(ref.pointer, 'additionalProperties') } as FieldSchemaRef, [...path, '*']);
            }
        };
        for (const [child, childRefs] of children) {
            if (own(child)) out.push({ name: child, container: name, refs: childRefs });
            // The declaration of Zarr conventions is structure, not a value of the convention's fields.
            if (!own(child) || (descend && child !== 'zarr_conventions')) childRefs.forEach((r) => visit(r, [child]));
        }
    }
    return [...out, ...nested];
}

/** Pointers of the objects at `path` below `base` (`*` for every array item or map entry). */
function expand(doc: JsonObject, base: string, path: string[]): string[] {
    let pointers = [base];
    for (const segment of path) {
        pointers = pointers.flatMap((pointer) => {
            const value = getAt(doc, pointer);
            if (segment === '*') {
                if (Array.isArray(value)) return value.map((_, i) => joinPointer(pointer, i));
                return isSchema(value) ? Object.keys(value).map((key) => joinPointer(pointer, key)) : [];
            }
            return isSchema(value) && segment in value ? [joinPointer(pointer, segment)] : [];
        });
    }
    return pointers.filter((pointer) => isSchema(getAt(doc, pointer)));
}

/** A copy of `node` with `name` set to `value` in the object at `pointer`. */
function setAt(node: JsonObject, pointer: string, name: string, value: Json): JsonObject {
    const out = clone(node);
    (getAt(out, pointer) as JsonObject)[name] = value;
    return out;
}

/** The `zarr_conventions` entries a Zarr convention schema requires: its own CMO and any composed convention's CMO. */
function conventionMetadata(store: SchemaStore, url: string): JsonObject[] {
    const defs = [
        store.resolveAt(url, '/$defs/conventionMetadata/properties'),
        store.resolveAt(url, '/$defs/convention_metadata/properties'),
        store.resolveAt(url, '/definitions/conventionMetadata/properties'),
        store.resolveAt(url, '/$defs/refConventionMetadata/properties'),
    ];
    const out: JsonObject[] = [];
    for (const definition of defs) {
        if (!isSchema(definition)) continue;
        const entry: JsonObject = {};
        for (const [key, value] of Object.entries(definition)) if (isSchema(value) && 'const' in value) entry[key] = value.const as Json;
        if (Object.keys(entry).length > 0 && !out.some((existing) => (entry.uuid && existing.uuid === entry.uuid) || JSON.stringify(existing) === JSON.stringify(entry))) {
            out.push(entry);
        }
    }
    return out;
}

function invalidCandidates(sample: Json): Json[] {
    const all: Json[] = [{ invalid: true }, 'invalid', 12345, true, [true]];
    return all.filter((value) => typeof value !== typeof sample || Array.isArray(value) !== Array.isArray(sample));
}

function set(node: JsonObject, field: NodeField, value: Json | undefined): JsonObject {
    const out = clone(node);
    const target = field.container ? ((out[field.container] ??= {}) as JsonObject) : out;
    if (value === undefined) delete target[field.name];
    else target[field.name] = value;
    // Every Zarr and netCDF node has attributes; other containers exist only when they hold something.
    if (field.container && field.container !== 'attributes' && Object.keys(target).length === 0) delete out[field.container];
    return out;
}

/**
 * Where each field of the selected convention schemas, and of the formats they apply to (and the `formats` given), can go:
 * probed like STAC placements, by placing every field with an example value into a minimal node of each node type and
 * dropping those the schemas reject. A field is `validated` where an invalid value makes the node fail, `presence` where any
 * value passes.
 */
export async function probeEmbedded(store: SchemaStore, conventionUrls: readonly string[], formatIds: readonly string[] = []): Promise<EmbeddedProbeResult> {
    const sampler = new Sampler(store);
    const conventions: { url: string; formats: string[] }[] = [];
    const sources: EmbeddedSourceInfo[] = [];
    for (const url of conventionUrls) {
        const known = conventionOfSchema(url);
        const parsed = describeUrl(url);
        try {
            await store.validator(url);
            const fields = nodeFields(store, url, true);
            const schemaDoc = store.getDocument(url) as { title?: unknown } | undefined;
            const schemaTitle = typeof schemaDoc?.title === 'string' && schemaDoc.title.trim()
                ? schemaDoc.title.trim().replace(/ Convention$/i, '')
                : parsed.name;
            const cmoSpec = conventionMetadata(store, url).map((c) => c.spec_url).find((s): s is string => typeof s === 'string');
            const initialFormats = known?.convention.formats ?? DATA_FORMATS.map((f) => f.id);
            conventions.push({ url, formats: initialFormats });
            sources.push({
                ...describe(store, url, fields, known?.convention.kind ?? 'zarr-convention', initialFormats,
                    known ? known.convention.title : schemaTitle, (known?.version ?? parsed.version)?.replace(/^v/, '')),
                specification: cmoSpec,
            });
        } catch (error) {
            sources.push({ key: url, url, title: known?.convention.title ?? parsed.name, version: (known?.version ?? parsed.version)?.replace(/^v/, ''),
                prefixes: [], fields: [], unsampled: [], docs: {}, kind: known?.convention.kind ?? 'zarr-convention',
                containers: {}, formats: known?.convention.formats ?? [], error: error instanceof Error ? error.message : String(error) });
        }
    }
    const formats = DATA_FORMATS.filter((format) => formatIds.includes(format.id) || conventions.some((c) => c.formats.includes(format.id)));
    // Every format's containers are needed to tell which container a convention field belongs to.
    for (const format of DATA_FORMATS) await store.validator(format.schema);
    const formatFields = new Map<string, NodeField[]>();
    for (const format of formats) {
        await store.validator(format.schema);
        const fields = nodeFields(store, format.schema);
        formatFields.set(format.id, fields);
        sources.unshift(describe(store, format.schema, fields, 'format', [format.id], format.title));
    }
    // Keys every format schema defines at the top level only wire a convention's fields into the node.
    const wiring = new Set(formats.flatMap((format) => formatFields.get(format.id)!.filter((f) => !f.container).map((f) => f.name)));
    for (const source of sources) {
        if (source.kind === 'format') continue;
        source.fields = source.fields.filter((name) => source.containers[name] !== undefined || !wiring.has(name));
        source.fields = source.fields.filter((name) => name !== 'zarr_conventions');
    }

    const probedNodes: NodeTemplate[] = [];
    for (const format of formats) {
        for (const nodeType of format.nodeTypes) {
            probedNodes.push(await probeNode(store, sampler, format, nodeType, formatFields.get(format.id)!, conventions.filter((c) => c.formats.includes(format.id)), sources));
        }
    }
    // Narrow unknown external convention schemas to the formats whose node types actually accept them.
    for (const source of sources) {
        if (source.kind === 'format' || conventionOfSchema(source.url) || source.error) continue;
        const matched = formats.map((f) => f.id).filter((id) => probedNodes.some((n) => n.format === id && !n.notApplicable.includes(source.url)));
        if (matched.length > 0) source.formats = matched;
    }
    const activeFormats = new Set([
        ...formatIds,
        ...sources.filter((s) => s.kind !== 'format').flatMap((s) => s.formats),
    ]);
    const nodes = probedNodes.filter((n) => activeFormats.has(n.format));
    return {
        sources: sources.filter((s) => s.kind !== 'format' || activeFormats.has(s.formats[0]!)),
        nodes,
    };
}

function describe(store: SchemaStore, url: string, fields: NodeField[], kind: EmbeddedSourceInfo['kind'], formats: string[], title: string, version?: string): EmbeddedSourceInfo {
    const docs: SourceInfo['docs'] = {};
    const containers: Record<string, string | undefined> = {};
    for (const field of fields) {
        const doc = fieldDoc(store, field.refs);
        if (doc && !docs[field.name]) docs[field.name] = doc;
        if (!(field.name in containers)) containers[field.name] = field.container;
    }
    const names = [...new Set(fields.map((f) => f.name))];
    // Prefixes are those of the schema's own entries: keys within its values may be another's (`proj:code` in a coordinate set).
    const prefixes = [...new Set(fields.filter((f) => !f.path).map((f) => /^([a-z0-9_]+):/i.exec(f.name)?.[1]).filter((p): p is string => !!p))];
    const schema = store.getDocument(url) as { description?: unknown } | undefined;
    const description = typeof schema?.description === 'string' ? schema.description : undefined;
    return { key: url, url, title, version, description, prefixes, fields: names, unsampled: [], docs, kind, containers, formats };
}

async function probeNode(store: SchemaStore, sampler: Sampler, format: DataFormat, nodeType: string, formatFields: NodeField[],
    conventions: { url: string }[], sources: EmbeddedSourceInfo[]): Promise<NodeTemplate> {
    const formatValidate = await store.validator(format.schema);
    const containersOf = (schema: string) => new Set([...properties(store, schema, '').keys()].filter((key) => (CONTAINERS as readonly string[]).includes(key)));
    const ownContainers = containersOf(format.schema);
    const allContainers = new Set(DATA_FORMATS.flatMap((f) => (store.getDocument(f.schema) ? [...containersOf(f.schema)] : [])));
    const base = clone(BASE_NODES[format.id]![nodeType]!);
    const placements: Placement[] = [];
    const notApplicable: string[] = [];
    const sample = (field: NodeField): Json[] => [
        ...(FIELD_HINTS[field.name] ?? []),
        ...field.refs.flatMap((ref) => sampler.samplesAt(ref.schemaUrl, ref.pointer)),
    ].slice(0, 6);
    const location = (field: NodeField) => (field.container ? joinPointer('', field.container) : '');
    const classify = (node: JsonObject, field: NodeField, value: Json, validators: ValidateFunction[]): PlacementKind =>
        invalidCandidates(value).some((invalid) => validators.some((validate) => !validate(set(node, field, invalid)))) ? 'validated' : 'presence';

    // The format's own fields, one by one: none of them depends on another.
    let template = clone(base);
    for (const field of formatFields) {
        const present = field.container ? (template[field.container] as JsonObject | undefined)?.[field.name] : template[field.name];
        const candidates = present !== undefined ? [present as Json] : sample(field);
        const value = candidates.find((candidate) => formatValidate(set(template, field, candidate)));
        if (value === undefined) continue;
        if (present === undefined) template = set(template, field, value);
        placements.push({ source: format.schema, field: field.name, location: location(field), kind: classify(template, field, value, [formatValidate]) });
    }
    // Each convention's fields, then all of them in one example node.
    let combined = clone(template);
    const applied: ValidateFunction[] = [];
    const containerVariants: JsonObject[] = [];
    for (const { url } of conventions) {
        const validate = await store.validator(url);
        const source = sources.find((s) => s.key === url)!;
        const fields = nodeFields(store, url, true).filter((field) => !field.path && source.fields.includes(field.name) && source.containers[field.name] === field.container
            // A container of another format (`attributes` of Zarr and netCDF, `tags` of TIFF) is not where this format keeps fields.
            && (!field.container || ownContainers.has(field.container) || !allContainers.has(field.container)));
        let clean = clone(base);
        const cmos = format.id.startsWith('zarr') ? conventionMetadata(store, url) : [];
        if (cmos.length > 0) clean = set(clean, { name: 'zarr_conventions', container: 'attributes', refs: [] }, cmos);
        const ownNodeFields = nodeFields(store, url, true);
        const constrainedTopFields = ownNodeFields.filter((f) => !f.container && !f.path && formatFields.some((ff) => !ff.container && ff.name === f.name));
        let node = clone(clean);
        // Fields are added one by one, each kept unless it adds errors: required companions (spatial:dimensions of an array)
        // are kept whatever their order, and a convention that cannot apply here (multiscales in an array) keeps its errors.
        const failures = (candidate: JsonObject) => [validate, formatValidate].reduce((count, v) => count + (v(candidate) ? 0 : v.errors?.length ?? 1), 0);
        const values = new Map<NodeField, Json>();
        // A field the convention only accepts together with others it then reports missing (UNC's coverage_interval and
        // coverage_probability, each requiring the other) or with a specific top-level format value (`data_type: "string"` for
        // object-reference arrays) is added with them, as long as they are its own fields or valid format fields.
        const withCompanions = (start: JsonObject, field: NodeField, value: Json, before: number): { added: [NodeField, Json][]; topOverrides: [NodeField, Json][] } | undefined => {
            const added: [NodeField, Json][] = [[field, value]];
            const topOverrides: [NodeField, Json][] = [];
            const improved = (count: number) => (before === 0 ? count === 0 : count < before);
            let trial = set(start, field, value);
            for (let depth = 0; depth < fields.length + 2; depth++) {
                if (improved(failures(trial))) return { added, topOverrides };
                const errors = validate.errors ?? [];
                const missing = errors.filter((e) => e.keyword === 'required' && e.instancePath === location(field))
                    .map((e) => fields.find((f) => f.name === (e.params as { missingProperty?: string }).missingProperty && f.container === field.container))
                    .find((f): f is NodeField => !!f && !values.has(f) && !added.some(([a]) => a === f))
                    ?? (errors.some((e) => e.keyword === 'dependentSchemas' || e.keyword === 'if' || e.keyword === 'not')
                        ? fields.find((f) => f.container === field.container && !values.has(f) && !added.some(([a]) => a === f)
                            && sample(f)[0] !== undefined && failures(set(trial, f, sample(f)[0])) < failures(trial))
                        : undefined);
                if (missing) {
                    const companion = sample(missing)[0];
                    if (companion === undefined) return undefined;
                    trial = set(trial, missing, companion);
                    added.push([missing, companion]);
                    continue;
                }
                const topError = errors.find((e) => /^\/[^/]+$/.test(e.instancePath))?.instancePath.slice(1);
                const topField = topError ? constrainedTopFields.find((f) => f.name === topError && !topOverrides.some(([t]) => t.name === f.name)) : undefined;
                const topCandidate = topField ? sample(topField).find((c) => formatValidate(set(trial, topField, c))) : undefined;
                if (!topField || topCandidate === undefined) return undefined;
                trial = set(trial, topField, topCandidate);
                topOverrides.push([topField, topCandidate]);
            }
            return improved(failures(trial)) ? { added, topOverrides } : undefined;
        };
        for (const field of fields) {
            if (values.has(field)) continue;
            const before = failures(node);
            for (const value of sample(field)) {
                const match = withCompanions(node, field, value, before);
                if (!match) continue;
                for (const [tf, tv] of match.topOverrides) {
                    node = set(node, tf, tv);
                    clean = set(clean, tf, tv);
                }
                for (const [f, v] of match.added) {
                    node = set(node, f, v);
                    values.set(f, v);
                }
                break;
            }
        }
        if ((!values.size && fields.length > 0) || failures(node) > 0) {
            notApplicable.push(url);
            continue;
        }
        // Mutually exclusive alternatives at container level (such as the four `stac:*` fields, where `oneOf` allows only one):
        // tried on a clean node without the convention's already-placed fields, and kept as variants for required/inner checks.
        for (const field of fields) {
            if (values.has(field)) continue;
            const before = failures(clean);
            for (const value of sample(field)) {
                const match = withCompanions(clean, field, value, before);
                if (!match) continue;
                let variant = clone(clean);
                for (const [tf, tv] of match.topOverrides) variant = set(variant, tf, tv);
                for (const [f, v] of match.added) variant = set(variant, f, v);
                if (failures(variant) > 0) continue;
                placements.push({ source: url, field: field.name, location: location(field), kind: classify(variant, field, value, [validate]) });
                containerVariants.push(variant);
                break;
            }
        }
        if (cmos.length > 0) {
            const declared = [...(((combined.attributes as JsonObject).zarr_conventions as Json[] | undefined) ?? [])];
            for (const cmo of cmos) {
                if (!declared.some((d) => isSchema(d) && ((cmo.uuid && d.uuid === cmo.uuid) || JSON.stringify(d) === JSON.stringify(cmo)))) declared.push(cmo);
            }
            combined = set(combined, { name: 'zarr_conventions', container: 'attributes', refs: [] }, declared);
        }
        for (const tf of constrainedTopFields) {
            if (node[tf.name] !== base[tf.name] && [...applied, validate, formatValidate].every((v) => v(set(combined, tf, node[tf.name] as Json)))) {
                combined = set(combined, tf, node[tf.name] as Json);
            }
        }
        for (const [field, value] of values) {
            const kind = classify(node, field, value, [validate]) === 'validated'
                || (validate(set(clean, field, value)) && classify(set(clean, field, value), field, value, [validate]) === 'validated')
                ? 'validated' : 'presence';
            placements.push({ source: url, field: field.name, location: location(field), kind });
            // A field two conventions define (spatial's additions to multiscales) keeps an example value both accept.
            const existing = field.container ? (combined[field.container] as JsonObject | undefined)?.[field.name] : combined[field.name];
            if (existing === undefined) combined = set(combined, field, value);
            else {
                const trial = set(combined, field, value);
                if ([...applied, validate].every((v) => v(trial))) combined = trial;
            }
        }
        applied.push(validate);
    }
    // Fields within the objects of a container entry: a convention's own (`asset` in the `layout` of multiscales) and those it
    // adds inside the objects of another (spatial's `spatial:shape` there), placed only where a selected convention supplies
    // such an object, never on their own. Rounds place fields that need company (`derived_from` requires `transform`).
    const allValidators = [formatValidate, ...applied];
    const failures = (candidate: JsonObject) => allValidators.reduce((count, v) => count + (v(candidate) ? 0 : v.errors?.length ?? 1), 0);
    const inner: { url: string; validate: ValidateFunction; fields: NodeField[] }[] = [];
    for (const { url } of conventions) {
        if (notApplicable.includes(url)) continue;
        const source = sources.find((s) => s.key === url)!;
        const fields = nodeFields(store, url, true).filter((f) => f.path && f.container && ownContainers.has(f.container) && source.fields.includes(f.name));
        if (fields.length) inner.push({ url, validate: await store.validator(url), fields });
    }
    const placed = new Set<string>();
    // The example node first, then variants holding alternatives the example cannot (`external` coordinate values where
    // the example has `regular` ones), which are searched further for the fields inside them (its `ref`).
    const docs: JsonObject[] = [combined, ...containerVariants];
    const MAX_VARIANTS = 16;
    for (let round = 0, changed = true; changed && round < 4; round++) {
        changed = false;
        for (const { url, validate, fields } of inner) {
            for (const field of fields) {
                for (let d = 0; d < docs.length; d++) {
                    for (const location of expand(docs[d], joinPointer('', field.container!), field.path!)) {
                        const key = `${url}|${location}|${field.name}`;
                        if (placed.has(key)) continue;
                        const doc = docs[d];
                        const before = failures(doc);
                        const present = (getAt(doc, location) as JsonObject)[field.name];
                        const candidates = present !== undefined ? [present, ...sample(field)] : sample(field);
                        const value = candidates.find((candidate) => failures(setAt(doc, location, field.name, candidate)) <= before);
                        if (value !== undefined) {
                            docs[d] = setAt(doc, location, field.name, value);
                            const validated = invalidCandidates(value).some((invalid) => !validate(setAt(docs[d], location, field.name, invalid)));
                            placements.push({ source: url, field: field.name, location, kind: validated ? 'validated' : 'presence' });
                            placed.add(key);
                            changed = true;
                            continue;
                        }
                        // An alternative of what is placed here (`regular` coordinate values where `explicit` ones are: exactly
                        // one is allowed) is placed in a variant without the fields placed here.
                        if (docs.length >= MAX_VARIANTS) continue;
                        const variant = clone(doc);
                        const holder = getAt(variant, location) as JsonObject;
                        for (const p of placements) if (p.location === location) delete holder[p.field];
                        const alternative = candidates.find((candidate) => failures(setAt(variant, location, field.name, candidate)) <= before);
                        if (alternative === undefined) continue;
                        const withAlternative = setAt(variant, location, field.name, alternative);
                        const validated = invalidCandidates(alternative).some((invalid) => !validate(setAt(variant, location, field.name, invalid)));
                        placements.push({ source: url, field: field.name, location, kind: validated ? 'validated' : 'presence' });
                        placed.add(key);
                        docs.push(withAlternative);
                        changed = true;
                    }
                }
            }
        }
    }
    combined = docs[0];
    // A field is required where removing it makes its schema, which accepts the example, report it missing.
    const validatorOf = async (url: string) => (url === format.schema ? formatValidate : store.validator(url));
    for (const placement of placements) {
        const validate = await validatorOf(placement.source);
        const doc = docs.find((d) => {
            const holder = getAt(d, placement.location);
            return isSchema(holder) && placement.field in holder && validate(d);
        });
        if (!doc) continue;
        const required = requirementOf(store, placement.source, validate, doc, placement.location, placement.field);
        if (required) placement.required = required;
    }
    const errors: string[] = [];
    if (!formatValidate(combined)) errors.push(...formatErrors(formatValidate.errors, format.title));
    for (const { url } of conventions) {
        if (notApplicable.includes(url)) continue;
        const validate = await store.validator(url);
        if (!validate(combined)) errors.push(...formatErrors(validate.errors, url));
    }
    return { key: `${format.id}:${nodeType}`, format: format.id, formatTitle: format.title, nodeType, doc: combined, placements, notApplicable, valid: errors.length === 0, errors };
}

/** Validates a node of embedded metadata against its format schema and the given convention schemas. */
export async function validateNode(store: SchemaStore, node: JsonObject, formatSchema: string, conventionUrls: readonly string[]): Promise<string[]> {
    const errors: string[] = [];
    for (const url of [formatSchema, ...conventionUrls]) {
        try {
            const validate = await store.validator(url);
            if (!validate(node)) errors.push(...formatErrors(validate.errors, url));
        } catch (error) {
            errors.push(`${url}: schema could not be loaded (${error instanceof Error ? error.message : String(error)})`);
        }
    }
    return errors;
}
