import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';

import { AUTHORED_BASE, localPath } from '../scripts/manifest.mjs';
import { documentation, documentationSites, getPointer, inCondition, valueList, walkSchemas } from '../scripts/schema-tools.mjs';
import { authoredUrls, vendoredUrls } from '../scripts/vendored.mjs';
import { fixtureStore } from './helpers';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (url: string) => JSON.parse(readFileSync(join(root, 'schemas', localPath(url)), 'utf8'));
const fixture = (name: string) => JSON.parse(readFileSync(join(root, 'test', 'fixtures', 'embedded', name), 'utf8'));
const authored: string[] = authoredUrls();
const schemaUrls = authored.filter((url) => url.endsWith('/schema.json'));
const known = new Set<string>([...authored, ...vendoredUrls('schemas')]);
const resolve = (url: string) => (known.has(url) ? read(url) : undefined);

type Schema = Record<string, unknown>;
interface Registry {
    formats: { id: string; schema: string; mediaTypes: string[]; nodeTypes: string[] }[];
    conventions: {
        id: string; kind: string; formats: string[]; authored: boolean;
        declaration?: { zarrConventions?: { uuid: string }; conventionsAttribute?: string };
        detection?: string[][];
        versions: { version: string; schema: string; declaredSchema?: string; detection?: string[][] }[];
    }[];
}
interface CrosswalkEntry {
    id: string;
    embedded: { schema: string; path: string[]; nodes: string | string[] };
    stac: { schema?: string; paths: (string | number)[][]; in: string[] };
    relation: 'same' | 'converted' | 'related';
    conversion?: string;
}
const registry: Registry = read(`${AUTHORED_BASE}registry.json`);
const crosswalk: { entries: CrosswalkEntry[] } = read(`${AUTHORED_BASE}crosswalk.json`);

/** The node itself and the nodes its `$ref`s and `allOf`/`anyOf`/`oneOf` branches lead to, within one document. */
function alternatives(node: unknown, doc: Schema, seen = new Set<unknown>()): Schema[] {
    if (!node || typeof node !== 'object' || seen.has(node)) return [];
    seen.add(node);
    const schema = node as Schema;
    const out = [schema];
    if (typeof schema.$ref === 'string' && schema.$ref.startsWith('#')) out.push(...alternatives(getPointer(doc, schema.$ref.slice(1)), doc, seen));
    for (const keyword of ['allOf', 'anyOf', 'oneOf']) {
        if (Array.isArray(schema[keyword])) for (const branch of schema[keyword] as unknown[]) out.push(...alternatives(branch, doc, seen));
    }
    return out;
}

/** Schema nodes that a path into an instance reaches; `*` stands for any key or index. */
function nodesAt(doc: Schema, path: readonly string[]): Schema[] {
    let nodes = alternatives(doc, doc);
    for (const segment of path) {
        const next: Schema[] = [];
        for (const node of nodes) {
            const properties = node.properties as Record<string, unknown> | undefined;
            if (segment !== '*' && properties?.[segment]) next.push(...alternatives(properties[segment], doc));
            if (segment === '*' || /^\d+$/.test(segment)) {
                if (node.items && typeof node.items === 'object') next.push(...alternatives(node.items, doc));
            }
            if (segment === '*' && node.additionalProperties && typeof node.additionalProperties === 'object') {
                next.push(...alternatives(node.additionalProperties, doc));
            }
        }
        nodes = next;
    }
    return nodes;
}

describe('authored format and convention schemas', () => {
    it('are published under the authored base URL', () => {
        expect(schemaUrls.length).toBeGreaterThan(5);
        for (const url of authored) expect(url.startsWith(AUTHORED_BASE)).toBe(true);
    });

    it.each(schemaUrls)('%s has its URL as $id and says that it is unofficial', (url) => {
        const schema = read(url);
        expect(schema.$id).toBe(url);
        expect(schema.description).toMatch(/Unofficial JSON Schema/);
    });

    it.each(schemaUrls)('%s compiles', async (url) => {
        await expect(fixtureStore().validator(url)).resolves.toBeTypeOf('function');
    });

    it.each(schemaUrls)('%s documents every field', (url) => {
        const missing = documentationSites(read(url), { core: true })
            .filter((site: { node: object }) => {
                const docs = documentation(site.node, url, resolve);
                return !docs.title || !docs.description;
            })
            .map((site: { pointer: string }) => site.pointer);
        expect(missing).toEqual([]);
    });

    it.each(schemaUrls)('%s lists allowed values as titled constants', (url) => {
        const problems: string[] = [];
        const ajv = new Ajv({ strict: false });
        walkSchemas(read(url), (node: Record<string, unknown>, pointer: string, context: unknown) => {
            if (Array.isArray(node.enum) && !inCondition(context)) problems.push(`${pointer}: enum`);
            const list = valueList(node);
            if (!list) return;
            const validate = ajv.compile({ [list.keyword]: list.values });
            for (const value of list.values) {
                if (!value.title) problems.push(`${pointer}: ${JSON.stringify(value.const)} has no title`);
                if (!validate(value.const)) problems.push(`${pointer}: ${JSON.stringify(value.const)} is listed more than once`);
            }
        });
        expect(problems).toEqual([]);
    });
});

describe('registry', () => {
    const formatIds = registry.formats.map((format) => format.id);

    it('has unique identifiers', () => {
        expect(new Set(formatIds).size).toBe(formatIds.length);
        const ids = registry.conventions.map((convention) => convention.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('refers to vendored or authored schemas', () => {
        for (const format of registry.formats) expect(known.has(format.schema), format.schema).toBe(true);
        for (const convention of registry.conventions) {
            for (const version of convention.versions) expect(known.has(version.schema), version.schema).toBe(true);
            expect(convention.versions.every((version) => version.schema.startsWith(AUTHORED_BASE)), convention.id).toBe(convention.authored);
        }
    });

    it('applies each convention to known formats, by declaration or detection', () => {
        for (const convention of registry.conventions) {
            expect(convention.formats.every((format) => formatIds.includes(format)), convention.id).toBe(true);
            expect(Boolean(convention.declaration) !== Boolean(convention.detection), convention.id).toBe(true);
            if (convention.declaration?.conventionsAttribute) expect(() => new RegExp(convention.declaration!.conventionsAttribute!)).not.toThrow();
            // The convention's detection recognises its current version; an older version with other fields has its own.
            convention.versions.forEach((version, index) => {
                const paths = version.detection ?? (index === 0 ? convention.detection ?? [] : []);
                if (version.detection) expect(convention.detection, `${convention.id} ${version.version}`).toBeDefined();
                for (const path of paths) {
                    expect(nodesAt(read(version.schema), path).length, `${convention.id} ${version.version}: ${path.join('/')}`).toBeGreaterThan(0);
                }
            });
        }
    });

    const cmoProperty = (schema: Schema, path: string) =>
        getPointer(schema, `/$defs/conventionMetadata/properties/${path}`)
        ?? getPointer(schema, `/$defs/convention_metadata/properties/${path}`)
        ?? getPointer(schema, `/definitions/conventionMetadata/properties/${path}`);

    it('identifies Zarr conventions by the UUID their schema declares', () => {
        for (const convention of registry.conventions.filter((c) => c.kind === 'zarr-convention')) {
            const schema = read(convention.versions[0]!.schema);
            expect(cmoProperty(schema, 'uuid/const')).toBe(convention.declaration?.zarrConventions?.uuid);
        }
    });

    it('maps the schema URL each Zarr convention version declares for itself to its vendored copy', () => {
        for (const convention of registry.conventions.filter((c) => c.kind === 'zarr-convention')) {
            for (const version of convention.versions) {
                const schema = read(version.schema);
                const expected = version.declaredSchema ?? version.schema;
                const declared = cmoProperty(schema, 'schema_url/const');
                // A schema declares its URL as a constant, as a pattern of its releases (R-CF conventions), or leaves schema_url unconstrained (bytes-attributes, non-finite-attributes).
                const pattern = cmoProperty(schema, 'schema_url/pattern');
                if (declared !== undefined) expect(declared, `${convention.id} ${version.version}`).toBe(expected);
                else if (pattern !== undefined) expect(new RegExp(pattern as string).test(expected), `${convention.id} ${version.version}`).toBe(true);
                else expect(cmoProperty(schema, 'schema_url/type'), `${convention.id} ${version.version}`).toBe('string');
            }
        }
    });

    it('records when every format and convention was checked, and stated maturities', () => {
        const all = [...registry.formats, ...registry.conventions] as { id: string; checked?: { date: string; source?: string }; maturity?: string }[];
        for (const entry of all) {
            expect(entry.checked?.date, entry.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
            expect(entry.checked?.source, entry.id).toMatch(/^https:\/\//);
            if (entry.maturity) expect(['Proposal', 'Pilot', 'Candidate', 'Stable', 'Deprecated'], entry.id).toContain(entry.maturity);
        }
    });
});

describe('STAC crosswalk', () => {
    const coreFields = new Set<string>();
    for (const url of vendoredUrls('schemas').filter((u: string) => u.startsWith('https://schemas.stacspec.org/v1.1.0/'))) {
        walkSchemas(read(url), (node: Record<string, unknown>) => {
            if (node.properties && typeof node.properties === 'object') Object.keys(node.properties).forEach((key) => coreFields.add(key));
        });
    }

    it('has unique identifiers', () => {
        const ids = crosswalk.entries.map((entry) => entry.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it.each(crosswalk.entries.map((entry) => [entry.id, entry] as const))('%s points to a documented embedded field', (_id, entry) => {
        expect(known.has(entry.embedded.schema), entry.embedded.schema).toBe(true);
        const nodes = nodesAt(read(entry.embedded.schema), entry.embedded.path);
        expect(nodes.some((node) => typeof node.title === 'string' && typeof node.description === 'string')).toBe(true);
    });

    it.each(crosswalk.entries.map((entry) => [entry.id, entry] as const))('%s points to a STAC field', (_id, entry) => {
        if (entry.stac.schema) expect(known.has(entry.stac.schema), entry.stac.schema).toBe(true);
        const extensionFields = new Set<string>();
        if (entry.stac.schema) {
            walkSchemas(read(entry.stac.schema), (node: Record<string, unknown>) => {
                if (node.properties && typeof node.properties === 'object') Object.keys(node.properties).forEach((key) => extensionFields.add(key));
            });
        }
        for (const path of entry.stac.paths) {
            if (path.length === 0) continue;
            const field = String(path[0]);
            expect(coreFields.has(field) || extensionFields.has(field), field).toBe(true);
        }
        expect(entry.relation === 'converted').toBe(Boolean(entry.conversion));
    });
});

interface Target { convention?: string; format?: string; stac?: string; fields?: string[][]; formats?: string[]; versions?: string[] }
interface SoftwareEntry {
    id: string; title: string; layer: string; url: string; description: string; partOf?: string; extends?: string[]; uses?: string[];
    pypi?: string; checked?: { date: string; release?: string; source?: string };
    supports: (Target & { read?: string; write?: string; source: string })[];
    precedence?: { topic: string; order: (Target & { label: string })[]; ignores?: (Target & { label: string })[]; source: string }[];
}

describe('software list', () => {
    const software: SoftwareEntry[] = read(`${AUTHORED_BASE}software.json`).software;
    const ids = software.map((s) => s.id);
    const formatIds = registry.formats.map((format) => format.id);
    const stacFields = (name: string) => {
        const fields = new Set<string>();
        const prefix = name === 'core' ? 'https://schemas.stacspec.org/v1.1.0/' : `https://stac-extensions.github.io/${name}/`;
        for (const url of vendoredUrls('schemas').filter((u: string) => u.startsWith(prefix))) {
            walkSchemas(read(url), (node: Record<string, unknown>) => {
                if (node.properties && typeof node.properties === 'object') Object.keys(node.properties).forEach((key) => fields.add(key));
            });
        }
        return fields;
    };
    const targets = software.flatMap((s) => [
        ...s.supports.map((t) => [`${s.id}: ${JSON.stringify(t).slice(0, 80)}`, t] as const),
        ...(s.precedence ?? []).flatMap((rule) => [...rule.order, ...(rule.ignores ?? [])])
            .filter((t) => t.convention || t.format || t.stac).map((t) => [`${s.id}: ${t.label}`, t] as const),
    ]);

    it('has unique identifiers and builds only on listed software', () => {
        expect(new Set(ids).size).toBe(ids.length);
        for (const s of software) {
            for (const other of [...(s.extends ?? []), ...(s.uses ?? []), ...(s.partOf ? [s.partOf] : [])]) expect(ids, `${s.id} → ${other}`).toContain(other);
        }
    });

    it('places every program in a layer, drivers in a library, and dates what it says', () => {
        const date = /^\d{4}-\d{2}-\d{2}$/;
        for (const s of software) {
            expect(['driver', 'library', 'package'], s.id).toContain(s.layer);
            expect(Boolean(s.partOf), s.id).toBe(s.layer === 'driver');
            if (s.partOf) expect(software.find((p) => p.id === s.partOf)?.layer, s.id).toBe('library');
            // Drivers share their library's check and package.
            if (s.layer === 'driver') expect(s.checked ?? s.pypi, s.id).toBeUndefined();
            else {
                expect(s.checked?.date, s.id).toMatch(date);
                expect(s.checked?.release, s.id).toBeTruthy();
            }
        }
    });

    it('cites a source for every claim', () => {
        for (const s of software) {
            for (const claim of [...s.supports, ...(s.precedence ?? [])]) expect(claim.source, s.id).toMatch(/^https:\/\//);
            expect(s.url).toMatch(/^https:\/\//);
        }
    });

    it.each(targets)('%s names a known schema and existing fields', (_name, target) => {
        expect([target.convention, target.format, target.stac].filter(Boolean)).toHaveLength(1);
        for (const format of target.formats ?? []) expect(formatIds).toContain(format);
        if (target.stac) {
            const fields = stacFields(target.stac);
            expect(fields.size, target.stac).toBeGreaterThan(0);
            const prefixes = new Set([...fields].map((f) => f.split(':')[0]));
            // Fields of older extension versions than the vendored one (proj:epsg, raster:bands) share its prefix.
            for (const [field] of target.fields ?? []) expect(fields.has(field) || prefixes.has(field.split(':')[0]), field).toBe(true);
            return;
        }
        const convention = registry.conventions.find((c) => c.id === target.convention);
        if (target.versions) {
            expect(convention, 'versions are of conventions').toBeDefined();
            for (const version of target.versions) expect(convention!.versions.map((v) => v.version)).toContain(version);
        }
        // A claim's fields exist in the versions it names, or in the current version.
        const schemas = target.format
            ? [registry.formats.find((format) => format.id === target.format)?.schema]
            : (target.versions ?? [convention?.versions[0]?.version]).map((v) => convention?.versions.find((cv) => cv.version === v)?.schema);
        for (const schema of schemas) {
            expect(schema, target.format ?? target.convention).toBeDefined();
            for (const path of target.fields ?? []) expect(nodesAt(read(schema!), path).length, path.join('/')).toBeGreaterThan(0);
        }
    });
});

describe('embedded metadata of the lab catalogs', () => {
    const zarrNodes = (doc: Schema): Schema[] => {
        const nested = (doc.consolidated_metadata as { metadata?: Record<string, Schema> } | undefined)?.metadata ?? {};
        return [doc, ...Object.values(nested)];
    };
    const valid = async (url: string, node: unknown) => {
        const validate = await fixtureStore().validator(url);
        return validate(node) ? [] : validate.errors;
    };
    const conventionSchemas = (node: Schema) => ((node.attributes as Schema | undefined)?.zarr_conventions as { schema_url: string }[] | undefined ?? [])
        .map((declared) => declared.schema_url);

    it.each(['arctic-ch4.zarr.json', 'blue-marble.zarr.json', 'tessera.zarr.json'])('%s nodes are valid Zarr v3', async (name) => {
        for (const node of zarrNodes(fixture(name))) expect(await valid(`${AUTHORED_BASE}zarr/v3/schema.json`, node)).toEqual([]);
    });

    it.each(['arctic-ch4.zarr.json', 'blue-marble.zarr.json'])('%s nodes are valid against their declared Zarr conventions', async (name) => {
        for (const node of zarrNodes(fixture(name))) {
            for (const url of conventionSchemas(node)) expect(await valid(url, node), url).toEqual([]);
        }
    });

    it('arctic-ch4 attributes are valid CF and ACDD', async () => {
        for (const node of zarrNodes(fixture('arctic-ch4.zarr.json'))) {
            expect(await valid(`${AUTHORED_BASE}cf/v1.13/schema.json`, node)).toEqual([]);
            expect(await valid(`${AUTHORED_BASE}acdd/v1.3/schema.json`, node)).toEqual([]);
            expect(await valid(`${AUTHORED_BASE}gdal/v0.1.0/schema.json`, node)).toEqual([]);
        }
    });

    it('EOPF nodes are valid Zarr v2 with xarray, CF and EOPF attributes', async () => {
        for (const { node } of fixture('eopf-nodes.json')) {
            for (const schema of ['zarr/v2', 'xarray/v0.1.0', 'cf/v1.13', 'eopf/v0.1.0']) {
                expect(await valid(`${AUTHORED_BASE}${schema}/schema.json`, node), schema).toEqual([]);
            }
        }
    });

    it('Earth Genome COG nodes are valid TIFF with GeoTIFF and GDAL metadata', async () => {
        for (const { node } of fixture('earth-genome-b04.tiff.json')) {
            for (const schema of ['tiff/v0.1.0', 'geotiff/v1.1', 'gdal/v0.1.0']) {
                expect(await valid(`${AUTHORED_BASE}${schema}/schema.json`, node), schema).toEqual([]);
            }
        }
    });

    it('UNC netCDF nodes are valid netCDF with CF and UNC attributes, and UNC rules are checked', async () => {
        const UNC = `${AUTHORED_BASE}unc/draft-v0.2/schema.json`;
        for (const { node } of fixture('unc-sst.netcdf.json')) {
            for (const schema of ['netcdf/v0.1.0', 'cf/v1.13', 'unc/draft-v0.2']) {
                expect(await valid(`${AUTHORED_BASE}${schema}/schema.json`, node), `${schema} ${node.name}`).toEqual([]);
            }
        }
        const variable = (attributes: Record<string, unknown>) => ({ node_type: 'variable', name: 'u', attributes });
        const uncertainty = { coverage_interval: 'half_width', coverage_probability: 0.95 };
        const rejects = async (node: unknown, why: string) => expect(await valid(UNC, node), why).not.toEqual([]);
        await rejects(variable({ coverage_interval: 'half_width' }), 'coverage_probability is required');
        await rejects(variable({ uncertainty_component: 'noise' }), 'an uncertainty variable needs its coverage interval');
        await rejects(variable({ coverage_interval: 'standard_deviation', coverage_probability: 0.6827 }), 'standard_deviation requires a distribution');
        await rejects(variable({ ...uncertainty, coverage_factor: 2 }), 'coverage_factor only with standard_deviation');
        await rejects(variable({ ...uncertainty, coverage_probability: 1.5 }), 'probability out of range');
        await rejects(variable({ ...uncertainty, uncertainty_representation: 'relative_difference', standard_name: 'sea_surface_temperature' }), 'relative differences have no standard_name');
        await rejects(variable({ ...uncertainty, probability_distribution: 'cauchy' }), 'unknown distribution');
        await rejects(variable({ ...uncertainty, probability_distribution: 'skewed_gaussian (shape: s)' }), 'unknown distribution parameter');
        await rejects(variable({ ...uncertainty, uncertainty_evaluation: 'type_a' }), 'unknown evaluation');
        await rejects(variable({ ...uncertainty, error_correlation: 'independent' }), 'error_correlation names dimensions');
        await rejects({ node_type: 'group', name: '/', attributes: uncertainty }, 'not on groups');
        // Forms of error_correlation from the specification, and the multi-line values of its examples.
        for (const form of ['lat: correlations', 'lat: lon: correlations (length scale = 100 km)', 'time: independent (comment: grid spacing exceeds it)',
            'lon: triangular (localization_radius: 15)', 'time: (time scale = 1 day)\n  lat: lon: (length scale = 100 km)']) {
            expect(await valid(UNC, variable({ ...uncertainty, error_correlation: form })), form).toEqual([]);
        }
    });

    it('obsarray UNC v0.1 nodes are valid netCDF and Zarr v3 with UNC v0.1 attributes, and UNC v0.1 rules are checked', async () => {
        const UNC = `${AUTHORED_BASE}unc/v0.1/schema.json`;
        for (const { node } of fixture('obsarray-unc-v0.1.netcdf.json')) {
            for (const url of [`${AUTHORED_BASE}netcdf/v0.1.0/schema.json`, UNC]) expect(await valid(url, node), `${url} ${node.name}`).toEqual([]);
        }
        for (const node of zarrNodes(fixture('obsarray-unc-v0.1.zarr.json'))) {
            for (const url of [`${AUTHORED_BASE}zarr/v3/schema.json`, UNC]) expect(await valid(url, node), url).toEqual([]);
        }
        const variable = (attributes: Record<string, unknown>) => ({ node_type: 'variable', name: 'u', attributes });
        const rejects = async (node: unknown, why: string) => expect(await valid(UNC, node), why).not.toEqual([]);
        await rejects(variable({ err_corr_1_form: 'random', err_corr_1_params: [], err_corr_1_units: [] }), 'a form needs its dimensions');
        await rejects(variable({ err_corr_2_dim: 'time' }), 'dimensions need their form');
        const systematic = { err_corr_1_dim: 'time', err_corr_1_form: 'systematic', err_corr_1_params: [], err_corr_1_units: [] };
        expect(await valid(UNC, variable(systematic))).toEqual([]);
        await rejects(variable({ ...systematic, err_corr_2_params: ['m'] }), 'parameters belong to a form');
        // obsarray and punpy read all four attributes for every form, so parameters and units are present even when empty.
        await rejects(variable({ err_corr_1_dim: 'time', err_corr_1_form: 'random' }), 'random still has its (empty) parameters and units');
        const { err_corr_1_units: _, ...withoutUnits } = systematic;
        await rejects(variable(withoutUnits), 'units are required with the form');
        await rejects(variable({ unc_comps: [] }), 'at least one component');
        await rejects(variable({ pdf_shape: 1 }), 'pdf_shape is a name');
        await rejects({ node_type: 'group', name: '/', attributes: { unc_comps: 'u' } }, 'not on groups');
        // A user-defined form with parameters, and an open PDF shape.
        expect(await valid(UNC, variable({ pdf_shape: 'triangular', err_corr_1_dim: ['lat', 'lon'], err_corr_1_form: 'gaussian_kernel',
            err_corr_1_params: [100], err_corr_1_units: ['km'] }))).toEqual([]);
    });

    it('rejects a Zarr v3 array without its required metadata', async () => {
        expect(await valid(`${AUTHORED_BASE}zarr/v3/schema.json`, { zarr_format: 3, node_type: 'array' })).not.toEqual([]);
    });
});
