import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { embeddedCounterparts, fromConventionShortId, KNOWN_CONVENTIONS, stacCounterparts, toConventionShortId } from '../src/lib/conventions';
import { nodeConventions, realNodeView } from '../src/lib/embedded-docs';
import { probeEmbedded, validateNode } from '../src/lib/embedded-probe';
import { buildMatrix } from '../src/lib/matrix';
import type { JsonObject } from '../src/lib/model';
import { conventionsToken } from '../src/lib/rewrites';
import { fieldIndex } from '../src/lib/tree';
import { fixtureStore } from './helpers';

const ZC = (name: string) => `https://raw.githubusercontent.com/zarr-conventions/${name}/refs/tags/v0.1/schema.json`;
const B = 'https://hamk-uas.github.io/stac-schema-explorer/schemas/';

describe('conventions', () => {
    it('round-trips short ids of known conventions', () => {
        expect(toConventionShortId(ZC('proj'))).toBe('proj@v0.1');
        expect(fromConventionShortId('proj@v0.1')).toBe(ZC('proj'));
        expect(fromConventionShortId('cf@1.13')).toBe(`${B}cf/v1.13/schema.json`);
        expect(toConventionShortId('https://example.org/x/schema.json')).toBe('https://example.org/x/schema.json');
        expect(KNOWN_CONVENTIONS.map((c) => c.kind)).toContain('zarr-convention');
    });

    it('relates embedded fields and STAC fields in both directions', () => {
        expect(stacCounterparts(ZC('proj'), ['attributes', 'proj:code']).map((e) => e.id)).toEqual(['proj-code']);
        expect(stacCounterparts(`${B}gdal/v0.1.0/schema.json`, ['gdal_metadata', 'bands', '0', 'SCALE']).map((e) => e.id)).toEqual(['gdal-scale']);
        for (const ver of ['v2.1.0', 'v2.0.0']) {
            expect(embeddedCounterparts('proj:code', `https://stac-extensions.github.io/projection/${ver}/schema.json`).map((e) => e.id))
                .toEqual(['proj-code', 'geotiff-projected-crs', 'geotiff-geodetic-crs', 'georvq-product-epsg']);
        }
        expect(embeddedCounterparts('title').map((e) => e.id)).toEqual(['acdd-title']);
    });
});

describe('embedded placement probing', () => {
    it('places the fields of formats and conventions in the node types their schemas allow', async () => {
        const store = fixtureStore();
        const result = await probeEmbedded(store, [ZC('proj'), ZC('spatial'), ZC('multiscales'), `${B}cf/v1.13/schema.json`]);
        expect(result.nodes.map((n) => n.key)).toEqual(['zarr-v3:group', 'zarr-v3:array', 'zarr-v2:group', 'zarr-v2:array', 'netcdf:group', 'netcdf:variable']);
        const at = (key: string, source: string, field: string) => result.nodes.find((n) => n.key === key)!.placements.find((p) => p.source === source && p.field === field);
        expect(at('zarr-v3:group', ZC('proj'), 'proj:code')).toMatchObject({ location: '/attributes', kind: 'validated' });
        expect(at('zarr-v3:group', ZC('multiscales'), 'multiscales')).toMatchObject({ location: '/attributes', kind: 'validated' });
        expect(at('zarr-v3:array', ZC('multiscales'), 'multiscales')).toBeUndefined();
        expect(result.nodes.find((n) => n.key === 'zarr-v3:array')!.notApplicable).toEqual([ZC('multiscales')]);
        expect(at('zarr-v3:array', ZC('spatial'), 'spatial:dimensions')).toBeDefined();
        expect(at('zarr-v3:array', `${B}zarr/v3/schema.json`, 'shape')).toMatchObject({ location: '' });
        expect(at('zarr-v3:group', `${B}zarr/v3/schema.json`, 'shape')).toBeUndefined();
        expect(at('netcdf:variable', `${B}cf/v1.13/schema.json`, 'standard_name')).toMatchObject({ location: '/attributes', kind: 'validated' });
        expect(at('netcdf:group', `${B}cf/v1.13/schema.json`, 'valid_max')).toBeUndefined();
        expect(at('zarr-v3:group', `${B}cf/v1.13/schema.json`, 'valid_max')).toBeUndefined();
        expect(at('zarr-v3:group', `${B}cf/v1.13/schema.json`, 'Conventions')).toMatchObject({ location: '/attributes', kind: 'validated' });
        expect(at('zarr-v3:array', `${B}cf/v1.13/schema.json`, 'Conventions')).toBeUndefined();
        expect(at('zarr-v3:group', `${B}cf/v1.13/schema.json`, 'comment')).toMatchObject({ location: '/attributes', kind: 'validated' });
        expect(at('zarr-v3:array', `${B}cf/v1.13/schema.json`, 'comment')).toMatchObject({ location: '/attributes', kind: 'validated' });
        expect(at('netcdf:group', `${B}netcdf/v0.1.0/schema.json`, 'format')).toBeDefined();
        expect(at('netcdf:variable', `${B}netcdf/v0.1.0/schema.json`, 'format')).toBeUndefined();
        for (const node of result.nodes) expect(node.errors, node.key).toEqual([]);
        const proj = result.sources.find((s) => s.key === ZC('proj'))!;
        expect(proj.fields.sort()).toEqual(['proj:code', 'proj:projjson', 'proj:wkt2']);
        expect(proj.docs['proj:code']?.title).toBe('CRS code');
        expect(proj.containers['proj:code']).toBe('attributes');
    });

    it('places TIFF conventions in the file and its images', async () => {
        const result = await probeEmbedded(fixtureStore(), [`${B}geotiff/v1.1/schema.json`, `${B}gdal/v0.1.0/schema.json`]);
        expect(result.nodes.map((n) => n.key)).toEqual(expect.arrayContaining(['tiff:file', 'tiff:image']));
        const image = result.nodes.find((n) => n.key === 'tiff:image')!;
        expect(image.placements.some((p) => p.field === 'ProjectedCRSGeoKey' && p.location === '/geo_keys')).toBe(true);
        expect(image.placements.some((p) => p.field === 'GDAL_NODATA' && p.location === '/tags')).toBe(true);
        const file = result.nodes.find((n) => n.key === 'tiff:file')!;
        expect(file.placements.some((p) => p.field === 'gdal_structural_metadata')).toBe(true);
        expect(file.placements.some((p) => p.field === 'GDAL_NODATA')).toBe(false);
    });

    it('places the fields a convention adds to another convention only where that one is used', async () => {
        const alone = await probeEmbedded(fixtureStore(), [ZC('spatial')]);
        const spatial = alone.sources.find((s) => s.key === ZC('spatial'))!;
        expect(spatial.fields).not.toContain('multiscales');
        for (const node of alone.nodes) {
            expect(node.placements.filter((p) => p.field === 'multiscales'), node.key).toEqual([]);
            expect(node.placements.filter((p) => p.location.includes('multiscales')), node.key).toEqual([]);
        }
        const both = await probeEmbedded(fixtureStore(), [ZC('multiscales'), ZC('spatial')]);
        const group = both.nodes.find((n) => n.key === 'zarr-v3:group')!;
        expect(group.errors).toEqual([]);
        expect(group.placements.find((p) => p.field === 'multiscales')?.source).toBe(ZC('multiscales'));
        const nested = group.placements.filter((p) => p.source === ZC('spatial') && p.location.startsWith('/attributes/multiscales/layout/'));
        expect(nested.map((p) => p.field)).toEqual(expect.arrayContaining(['spatial:shape', 'spatial:transform']));
        expect(both.nodes.find((n) => n.key === 'zarr-v3:array')!.placements.some((p) => p.location.includes('multiscales'))).toBe(false);

        const groups = both.nodes.filter((n) => n.format === 'zarr-v3').map((n) => ({ type: `node:${n.key}`, label: n.nodeType, tone: 'node', doc: n.doc, placements: n.placements }));
        const matrix = buildMatrix(groups, both.sources.filter((s) => s.formats.includes('zarr-v3')), new Set([`${B}zarr/v3/schema.json`]));
        expect(matrix.cells.get(`${ZC('spatial')}|spatial:shape|node:zarr-v3:group attributes › multiscales › layout[]`)).toBeDefined();
        expect(matrix.cells.get(`${ZC('multiscales')}|multiscales|node:zarr-v3:group attributes`)?.kind).toBe('validated');
        expect(matrix.rows.some((r) => r.source === `${B}zarr/v3/schema.json`)).toBe(false);
    });

    it('places NZ in Zarr v3 groups and arrays, and recognises it however data declares it', async () => {
        const NZ = ZC('nz');
        const store = fixtureStore();
        const result = await probeEmbedded(store, [NZ]);
        expect(result.nodes.map((n) => n.key)).toEqual(['zarr-v3:group', 'zarr-v3:array']);
        const at = (key: string, field: string) => result.nodes.find((n) => n.key === key)!.placements.find((p) => p.source === NZ && p.field === field);
        expect(at('zarr-v3:group', 'conventions')).toMatchObject({ location: '/attributes', kind: 'validated' });
        expect(at('zarr-v3:group', 'Conventions')).toMatchObject({ location: '/attributes', kind: 'validated' });
        expect(at('zarr-v3:array', '_FillValue')).toMatchObject({ location: '/attributes' });
        // The schema checks `conventions` / `Conventions` only in groups: in arrays they are allowed but not validated.
        expect(at('zarr-v3:array', 'conventions')?.kind).toBe('presence');
        for (const node of result.nodes) expect(node.errors, node.key).toEqual([]);

        const declared = {
            zarr_format: 3, node_type: 'group',
            attributes: {
                zarr_conventions: [{ uuid: 'd0a980b5-c644-4dcc-85a1-283799a58f40', schema_url: NZ, name: 'NZ-1.0' }],
                conventions: 'NZ-1.0',
            },
        };
        expect(nodeConventions('zarr-v3', declared, declared)).toEqual([NZ]);
        expect(await validateNode(store, declared, `${B}zarr/v3/schema.json`, [NZ])).toEqual([]);
        // NZ's lowercase `conventions` declares attribute conventions too, as the NUG's `Conventions` does.
        const byAttribute = { zarr_format: 3, node_type: 'group', attributes: { conventions: 'NZ-1.0 CF-1.13' } };
        expect(nodeConventions('zarr-v3', byAttribute, byAttribute).sort()).toEqual([`${B}cf/v1.13/schema.json`, NZ].sort());
        // Rewrites declare NZ by its zarr_conventions entry, not by a Conventions token made of its version label.
        expect(conventionsToken(NZ)).toBeUndefined();
        expect(conventionsToken(`${B}cf/v1.13/schema.json`)).toBe('CF-1.13');
    });

    it('places the coordinate set convention down to coordinate values, and its examples show no unexpected field', async () => {
        const CS = 'https://raw.githubusercontent.com/R-CF/zarr_conventions_cs/c131620d06b067cefec0963a805e941e31ec55df/schema.json';
        const store = fixtureStore();
        const result = await probeEmbedded(store, [CS]);
        const node = (key: string) => result.nodes.find((n) => n.key === key)!;
        for (const n of result.nodes) expect(n.errors, n.key).toEqual([]);
        // Arrays carry a coordinate set, groups the CRS objects arrays can share; Zarr v2 arrays have no dimension_names.
        expect(node('zarr-v3:array').placements.find((p) => p.field === 'cs')).toMatchObject({ location: '/attributes', kind: 'validated' });
        expect(node('zarr-v3:group').placements.find((p) => p.field === 'crs' && p.location === '/attributes')?.kind).toBe('validated');
        expect(node('zarr-v2:array').notApplicable).toEqual([CS]);
        // Exactly one of regular, external or explicit values: each is placed, though the example holds only one.
        const values = node('zarr-v3:array').placements.filter((p) => p.location.endsWith('/values') && p.location.includes('/axes/')).map((p) => p.field);
        expect([...new Set(values)].sort()).toEqual(['explicit', 'external', 'regular']);
        // Keys a referenced document defines (proj: of its id) are fields there, but the convention claims no proj: prefix.
        const source = result.sources.find((s) => s.key === CS)!;
        expect(source.fields).toContain('proj:code');
        expect(source.prefixes).toEqual([]);

        const read = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/embedded/${name}`, import.meta.url), 'utf8')) as JsonObject;
        for (const [name, key] of [['cs-cmip6-day.json', 'zarr-v3:array'], ['cs-cru-group.json', 'zarr-v3:group']] as const) {
            const example = read(name);
            // It declares the schema URL the convention names, which does not resolve: read as the vendored copy.
            expect(nodeConventions('zarr-v3', example, example), name).toContain(CS);
            // The examples are abbreviated zarr.json documents: checked against the convention only.
            expect(await validateNode(store, example, CS, []), name).toEqual([]);
            const view = realNodeView(example, node(key), result.sources.filter((s) => s.formats.includes('zarr-v3')), `${B}zarr/v3/schema.json`, true);
            const fields = [...fieldIndex(view).entries()];
            expect(fields.some(([pointer]) => pointer.includes('/axes/')), name).toBe(true);
            expect(fields.filter(([, f]) => f.state === 'unexpected').map(([pointer]) => pointer), name).toEqual([]);
        }
    });

    it('places geolocation arrays with the ref objects it composes, not the PROJJSON of their CRS', async () => {
        const GL = 'https://raw.githubusercontent.com/R-CF/zarr_convention_geolocation/refs/tags/v1.0.0/schema.json';
        const REF = 'https://raw.githubusercontent.com/R-CF/zarr_convention_ref/refs/tags/v2.0.0/schema.json';
        const store = fixtureStore();
        const result = await probeEmbedded(store, [GL, REF]);
        for (const n of result.nodes) {
            expect(n.errors, n.key).toEqual([]);
            expect(n.notApplicable, n.key).toEqual([]);
        }
        const array = result.nodes.find((n) => n.key === 'zarr-v3:array')!;
        const at = (location: string) => array.placements.filter((p) => p.location === location).map((p) => `${p.source === GL ? 'geolocation' : 'ref'}:${p.field}`).sort();
        expect(at('/attributes')).toEqual(['geolocation:geolocation', 'ref:ref']);
        // ref is a convention geolocation composes: its fields are placed inside geolocation's references too.
        expect(at('/attributes/geolocation/geodetic/x/ref')).toEqual(['geolocation:attribute', 'geolocation:node', 'geolocation:uri']);
        const geolocation = result.sources.find((s) => s.key === GL)!;
        expect(geolocation.fields).toContain('proj:code');
        expect(geolocation.fields).not.toContain('datum');
        expect(geolocation.prefixes).toEqual([]);

        const example = JSON.parse(readFileSync(new URL('./fixtures/embedded/geolocation-geodetic-planar.json', import.meta.url), 'utf8')) as JsonObject;
        expect(nodeConventions('zarr-v3', example, example)).toEqual(expect.arrayContaining([GL, REF]));
        for (const url of [GL, REF]) expect(await validateNode(store, example, url, []), url).toEqual([]);
        const view = realNodeView(example, array, result.sources.filter((s) => s.formats.includes('zarr-v3')), `${B}zarr/v3/schema.json`, true);
        const fields = [...fieldIndex(view).entries()];
        expect(fields.some(([pointer]) => pointer === '/attributes/geolocation/planar/x/ref|node')).toBe(true);
        expect(fields.filter(([, f]) => f.state === 'unexpected').map(([pointer]) => pointer)).toEqual([]);
    });

    it('places the fields within the objects of a convention without prefixes, and shows them in real nodes', async () => {
        const store = fixtureStore();
        const both = await probeEmbedded(store, [ZC('multiscales'), ZC('spatial'), ZC('proj')]);
        const group = both.nodes.find((n) => n.key === 'zarr-v3:group')!;
        expect(group.errors).toEqual([]);
        const own = (location: string) => group.placements.filter((p) => p.source === ZC('multiscales') && p.location === location).map((p) => p.field).sort();
        expect(own('/attributes/multiscales')).toEqual(['layout', 'resampling_method']);
        const layout = [...new Set(group.placements.filter((p) => p.source === ZC('multiscales') && p.location.startsWith('/attributes/multiscales/layout/')
            && p.location.split('/').length === 5).map((p) => p.field))].sort();
        expect(layout).toEqual(['asset', 'derived_from', 'resampling_method', 'transform']);
        expect(group.placements.find((p) => p.field === 'asset')?.kind).toBe('validated');
        // Spatial's additions inside the layout are kept next to the fields of multiscales.
        expect(group.placements.some((p) => p.source === ZC('spatial') && p.field === 'spatial:shape' && p.location.startsWith('/attributes/multiscales/layout/'))).toBe(true);
        // The keys of a prefixed field's value (PROJJSON of proj:projjson) are not fields of the convention.
        expect(both.sources.find((s) => s.key === ZC('proj'))!.fields.sort()).toEqual(['proj:code', 'proj:projjson', 'proj:wkt2']);

        const root = JSON.parse(readFileSync(new URL('./fixtures/embedded/blue-marble.zarr.json', import.meta.url), 'utf8')) as JsonObject;
        const { consolidated_metadata: _, ...node } = root;
        const view = realNodeView(node, group, both.sources.filter((s) => s.formats.includes('zarr-v3')), `${B}zarr/v3/schema.json`, true);
        const fields = [...fieldIndex(view).entries()].filter(([key]) => key.startsWith('/attributes/multiscales/'));
        expect(fields.length).toBeGreaterThan(0);
        expect(fields.filter(([, f]) => f.state === 'unexpected').map(([key]) => key)).toEqual([]);
    });

    it('places UNC attributes on netCDF variables and Zarr arrays, with the attributes they require', async () => {
        const UNC = `${B}unc/draft-v0.2/schema.json`;
        const store = fixtureStore();
        const result = await probeEmbedded(store, [UNC, `${B}cf/v1.13/schema.json`]);
        for (const n of result.nodes) expect(n.errors, n.key).toEqual([]);
        const at = (key: string) => result.nodes.find((n) => n.key === key)!.placements.filter((p) => p.source === UNC).map((p) => p.field).sort();
        const all = ['coverage_factor', 'coverage_interval', 'coverage_probability', 'error_correlation', 'probability_distribution', 'uncertainty_component',
            'uncertainty_evaluation', 'uncertainty_representation', 'uncertainty_variables'];
        // coverage_interval and coverage_probability require each other: they are placed together.
        for (const key of ['netcdf:variable', 'zarr-v3:array', 'zarr-v2:array']) expect(at(key), key).toEqual(all);
        for (const key of ['netcdf:group', 'zarr-v3:group']) {
            expect(at(key), key).toEqual([]);
            expect(result.nodes.find((n) => n.key === key)!.notApplicable, key).toContain(UNC);
        }

        // UNC defines no Conventions token: the data and uncertainty variables of a dataset are recognised from their attributes.
        const nodes = JSON.parse(readFileSync(new URL('./fixtures/embedded/unc-sst.netcdf.json', import.meta.url), 'utf8')) as { path: string; node: JsonObject }[];
        const root = nodes[0].node;
        const netcdf = `${B}netcdf/v0.1.0/schema.json`;
        const template = result.nodes.find((n) => n.key === 'netcdf:variable')!;
        for (const { path, node } of nodes.slice(1)) {
            const conventions = nodeConventions('netcdf', node, root);
            const hasUnc = Object.keys(node.attributes as JsonObject).some((key) => all.includes(key));
            expect(conventions.includes(UNC), path).toBe(hasUnc);
            const view = realNodeView(node, template, result.sources.filter((s) => s.formats.includes('netcdf')), netcdf, true);
            expect([...fieldIndex(view).values()].filter((f) => f.state === 'unexpected').map((f) => f.name), path).toEqual([]);
        }
    });

    it('places UNC v0.1 attributes on variables, and tells v0.1 data from draft v0.2 and from FIDUCEO FCDRs', async () => {
        const UNC1 = `${B}unc/v0.1/schema.json`;
        const UNC2 = `${B}unc/draft-v0.2/schema.json`;
        const store = fixtureStore();
        const result = await probeEmbedded(store, [UNC1]);
        for (const n of result.nodes) expect(n.errors, n.key).toEqual([]);
        const at = (key: string) => new Set(result.nodes.find((n) => n.key === key)!.placements.filter((p) => p.source === UNC1).map((p) => p.field));
        for (const key of ['netcdf:variable', 'zarr-v3:array', 'zarr-v2:array']) {
            for (const field of ['unc_comps', 'pdf_shape', 'err_corr_1_dim', 'err_corr_9_units']) expect(at(key).has(field), `${key} ${field}`).toBe(true);
            expect([...at(key)].some((field) => field.startsWith('err_corr_dim')), key).toBe(false);
        }
        for (const key of ['netcdf:group', 'zarr-v3:group']) expect(at(key).size, key).toBe(0);

        const nodes = JSON.parse(readFileSync(new URL('./fixtures/embedded/obsarray-unc-v0.1.netcdf.json', import.meta.url), 'utf8')) as { path: string; node: JsonObject }[];
        const root = nodes[0].node;
        const template = result.nodes.find((n) => n.key === 'netcdf:variable')!;
        for (const { path, node } of nodes.slice(1)) {
            const conventions = nodeConventions('netcdf', node, root);
            const hasUnc = ['temperature', 'u_noise', 'u_calibration'].includes(path);
            expect(conventions.includes(UNC1), path).toBe(hasUnc);
            expect(conventions.includes(UNC2), path).toBe(false);
            const view = realNodeView(node, template, result.sources.filter((s) => s.formats.includes('netcdf')), `${B}netcdf/v0.1.0/schema.json`, true);
            expect([...fieldIndex(view).values()].filter((f) => f.state === 'unexpected').map((f) => f.name), path).toEqual([]);
        }
        const sst = JSON.parse(readFileSync(new URL('./fixtures/embedded/unc-sst.netcdf.json', import.meta.url), 'utf8')) as { path: string; node: JsonObject }[];
        for (const { path, node } of sst.slice(1)) expect(nodeConventions('netcdf', node, sst[0].node).includes(UNC1), path).toBe(false);
        // FIDUCEO FCDR uncertainty variables also have pdf_shape, with their own correlation attributes.
        const fiduceo = { node_type: 'variable', name: 'u_prt', attributes: { pdf_shape: 'rectangle', scan_correlation_form: 'rectangle_absolute' } };
        expect(nodeConventions('netcdf', fiduceo, root)).not.toContain(UNC1);
    });

    it('tells which fields of a node are required: always, for its node type, or with another field', async () => {
        const UNC1 = `${B}unc/v0.1/schema.json`;
        const ZARR = `${B}zarr/v3/schema.json`;
        const result = await probeEmbedded(fixtureStore(), [UNC1], ['zarr-v3']);
        const required = (key: string, source: string, field: string) =>
            result.nodes.find((n) => n.key === key)!.placements.find((p) => p.source === source && p.field === field)?.required;
        for (const key of ['zarr-v3:group', 'zarr-v3:array']) expect(required(key, ZARR, 'node_type'), key).toEqual({});
        expect(required('zarr-v3:array', ZARR, 'shape')).toEqual({ when: 'node_type is "array"' });
        expect(required('zarr-v3:array', ZARR, 'dimension_names')).toBeUndefined();
        expect(required('zarr-v3:array', UNC1, 'unc_comps')).toBeUndefined();
        expect(required('zarr-v3:array', UNC1, 'err_corr_1_dim')).toEqual({ when: 'err_corr_1_form is present' });
        // The field itself is left out of the alternatives that require it.
        expect(required('zarr-v3:array', UNC1, 'err_corr_1_form')).toEqual({ when: 'any of err_corr_1_dim, err_corr_1_params, err_corr_1_units is present' });
    });

    it('places license, uom and stac Zarr conventions in the node types their schemas allow', async () => {
        const LICENSE = 'https://raw.githubusercontent.com/clbarnes/zarr-convention-license/refs/tags/v1/schema.json';
        const UOM = 'https://raw.githubusercontent.com/clbarnes/zarr-convention-uom/refs/tags/v1/schema.json';
        const STAC = 'https://raw.githubusercontent.com/zarr-conventions/stac/refs/tags/v0.1/schema.json';
        const store = fixtureStore();
        const result = await probeEmbedded(store, [LICENSE, UOM, STAC]);
        for (const n of result.nodes) expect(n.errors, n.key).toEqual([]);
        const at = (key: string, source: string, location?: string) => result.nodes.find((n) => n.key === key)!.placements
            .filter((p) => p.source === source && (!location || p.location === location)).map((p) => p.field).sort();

        // license applies to both groups and arrays in Zarr v3 and v2.
        for (const key of ['zarr-v3:group', 'zarr-v3:array', 'zarr-v2:group', 'zarr-v2:array']) {
            expect(at(key, LICENSE, '/attributes'), key).toEqual(['license']);
            expect(at(key, LICENSE, '/attributes/license'), key).toEqual(['file', 'path', 'spdx', 'text', 'url']);
        }
        // uom applies to arrays only.
        for (const key of ['zarr-v3:array', 'zarr-v2:array']) {
            expect(at(key, UOM, '/attributes'), key).toEqual(['uom']);
            expect(at(key, UOM, '/attributes/uom'), key).toEqual(['description', 'ucum']);
            expect(at(key, UOM, '/attributes/uom/ucum'), key).toEqual(['unit', 'version']);
        }
        for (const key of ['zarr-v3:group', 'zarr-v2:group']) {
            expect(result.nodes.find((n) => n.key === key)!.notApplicable, key).toContain(UOM);
        }
        // stac applies to groups only; its four prefixed attributes are mutually exclusive.
        for (const key of ['zarr-v3:group', 'zarr-v2:group']) {
            expect(at(key, STAC, '/attributes'), key).toEqual(['stac:collection', 'stac:item', 'stac:key', 'stac:link']);
        }
        for (const key of ['zarr-v3:array', 'zarr-v2:array']) {
            expect(result.nodes.find((n) => n.key === key)!.notApplicable, key).toContain(STAC);
        }
    });

    it('places cross-node referencing conventions (links-references, coords, provenance) according to node constraints', async () => {
        const LINKS = fromConventionShortId('links-references@v1-draft');
        const COORDS = fromConventionShortId('coords@v0.1');
        const PROV = fromConventionShortId('provenance@v0.2.0');
        const store = fixtureStore();
        const result = await probeEmbedded(store, [LINKS, COORDS, PROV]);
        for (const n of result.nodes) expect(n.errors, n.key).toEqual([]);
        const at = (key: string, source: string, location?: string) => result.nodes.find((n) => n.key === key)!.placements
            .filter((p) => p.source === source && (!location || p.location === location)).map((p) => p.field).sort();

        // links-references places group links (composing ref) on groups and object-reference markers on Zarr v3 string arrays only.
        for (const key of ['zarr-v3:group', 'zarr-v2:group']) {
            expect(at(key, LINKS, '/attributes/links_references'), key).toEqual(['links']);
            expect(at(key, LINKS, '/attributes/links_references/links/external/ref'), key).toEqual(['node', 'uri']);
        }
        expect(at('zarr-v3:array', LINKS, '/attributes/links_references')).toEqual(['references']);
        expect(result.nodes.find((n) => n.key === 'zarr-v2:array')!.notApplicable).toContain(LINKS);

        // coords and provenance apply to both groups and arrays; coords's declared v1 URL resolves to the vendored v0.1 copy.
        for (const key of ['zarr-v3:group', 'zarr-v3:array', 'zarr-v2:group', 'zarr-v2:array']) {
            expect(at(key, COORDS, '/attributes'), key).toEqual(['coords:coordinates', 'coords:version']);
            expect(at(key, PROV, '/attributes'), key).toEqual(['provenance:steps']);
        }
        const coordsDeclared = {
            zarr_format: 3, node_type: 'array',
            attributes: { zarr_conventions: [{ uuid: '6ca4454a-658a-4348-a667-b39ced0e58cb', schema_url: 'https://raw.githubusercontent.com/zarr-conventions/coords/refs/tags/v1/schema.json' }] },
        };
        expect(nodeConventions('zarr-v3', coordsDeclared, coordsDeclared)).toEqual([COORDS]);
        expect(stacCounterparts(PROV, ['attributes', 'provenance:steps']).map((e) => e.id)).toEqual(['provenance-software']);
    });

    it('places geoemb and tessera embedding conventions on Zarr groups and relates them to STAC embeddings', async () => {
        const GEOEMB = fromConventionShortId('geoemb@v1-draft');
        const TESSERA = fromConventionShortId('tessera@v1-draft');
        const EMB_STAC = 'https://stac-extensions.github.io/embeddings/v1.0.0/schema.json';
        const store = fixtureStore();
        const result = await probeEmbedded(store, [GEOEMB, TESSERA]);
        for (const n of result.nodes) expect(n.errors, n.key).toEqual([]);
        const at = (key: string, source: string) => result.nodes.find((n) => n.key === key)!.placements
            .filter((p) => p.source === source && p.location === '/attributes').map((p) => p.field).sort();

        for (const key of ['zarr-v3:group', 'zarr-v2:group']) {
            expect(at(key, GEOEMB), key).toContain('geoemb:quantization');
            expect(at(key, TESSERA), key).toContain('tessera:n_bands');
        }
        for (const key of ['zarr-v3:array', 'zarr-v2:array']) {
            expect(result.nodes.find((n) => n.key === key)!.notApplicable, key).toEqual([GEOEMB, TESSERA]);
        }

        // Real TESSERA group declaring the untagged v1 URLs validates against the vendored drafts.
        const zoneGroup = {
            zarr_format: 3,
            node_type: 'group',
            attributes: {
                zarr_conventions: [
                    { uuid: '61c12cc5-0e28-4056-999a-480cf3fb7e4c', schema_url: 'https://raw.githubusercontent.com/geo-embeddings/embeddings-zarr-convention/refs/tags/v1/schema.json', name: 'geoemb:' },
                    { uuid: 'e7f90d5f-019e-4a38-802f-9fa695e26c71', schema_url: 'https://raw.githubusercontent.com/ucam-eo/zarr-convention-tessera/refs/tags/v1/schema.json', name: 'tessera:' },
                ],
                'geoemb:type': 'pixel',
                'geoemb:dimensions': 128,
                'geoemb:model': 'https://geotessera.org/model/1.0',
                'geoemb:source_data': ['https://sentinel.esa.int/web/sentinel/missions/sentinel-2'],
                'geoemb:data_type': 'int8',
                'geoemb:gsd': 10,
                'geoemb:quantization': { method: 'per_pixel_scale', original_dtype: 'float32', quantized_dtype: 'int8', scale: { type: 'array', array_name: 'scales', nodata: '+inf' } },
                'tessera:dataset_version': 'v1',
                'tessera:year': 2024,
                'tessera:utm_zone': 30,
                'tessera:n_bands': 128,
                'tessera:model_version': '1.0',
            },
        };
        expect(nodeConventions('zarr-v3', zoneGroup, zoneGroup)).toEqual([GEOEMB, TESSERA]);
        expect(await validateNode(store, zoneGroup, `${B}zarr/v3/schema.json`, [GEOEMB, TESSERA])).toEqual([]);
        expect(stacCounterparts(GEOEMB, ['attributes', 'geoemb:quantization']).map((e) => e.id).sort()).toEqual(['geoemb-original-dtype', 'geoemb-quantization-method']);
        expect(embeddedCounterparts('emb:dimensions', EMB_STAC).map((e) => e.id).sort()).toEqual(['geoemb-dimensions', 'georvq-output-count', 'tessera-n-bands']);
    });

    it('probes and validates lan, bytes-attributes, non-finite-attributes, inline-array, missing-value, seamless and georvq', async () => {
        const LAN = fromConventionShortId('lan@v1.0.0');
        const BYTES = fromConventionShortId('bytes-attributes@v1-draft');
        const NONFIN = fromConventionShortId('non-finite-attributes@v1-draft');
        const INLINE = fromConventionShortId('inline-array@v1-draft');
        const MISSING = fromConventionShortId('missing-value@0.1.0');
        const SEAMLESS = fromConventionShortId('seamless@0.1.0');
        const GEORVQ = fromConventionShortId('georvq@0.5.0');
        const store = fixtureStore();
        const result = await probeEmbedded(store, [LAN, BYTES, NONFIN, INLINE, MISSING, SEAMLESS, GEORVQ]);
        for (const n of result.nodes) expect(n.errors, n.key).toEqual([]);
        const at = (key: string, source: string, location = '/attributes') => result.nodes.find((n) => n.key === key)!.placements
            .filter((p) => p.source === source && p.location === location).map((p) => p.field).sort();

        expect(at('zarr-v3:group', LAN)).toEqual(['lan:defaultLocale', 'lan:freeText', 'lan:otherLocale']);
        for (const v of [BYTES, NONFIN, INLINE]) {
            expect(result.nodes.find((n) => n.key === 'zarr-v3:group')!.notApplicable).not.toContain(v);
            expect(result.nodes.find((n) => n.key === 'zarr-v3:array')!.notApplicable).not.toContain(v);
        }
        expect(at('zarr-v3:array', MISSING)).toEqual(['missing_value']);
        expect(result.nodes.find((n) => n.key === 'zarr-v3:group')!.notApplicable).toContain(MISSING);
        expect(at('zarr-v3:group', SEAMLESS)).toEqual(['seamless']);
        expect(result.nodes.find((n) => n.key === 'zarr-v3:array')!.notApplicable).toContain(SEAMLESS);
        expect(at('zarr-v3:group', GEORVQ)).toEqual(['decoders', 'georvq', 'georvq_aux', 'names']);
        expect(at('zarr-v3:array', GEORVQ)).toEqual(['georvq_asset', 'georvq_quality']);

        // bytes-attributes checks canonical base64; inline-array checks {values, shape, data_type}.
        const bytesOk = {
            zarr_format: 3, node_type: 'group',
            attributes: { zarr_conventions: [{ uuid: '2de6770a-9c00-4432-9e84-dd9e1dfed441' }, { uuid: '551e1edc-9717-4795-b149-5b855b00648c' }],
                blob: 'base64:AP8=', step_table: { values: [1, 2, 3, 4], shape: [2, 2], data_type: 'int8' } },
        };
        expect(nodeConventions('zarr-v3', bytesOk, bytesOk)).toEqual([BYTES, INLINE]);
        expect(await validateNode(store, bytesOk, `${B}zarr/v3/schema.json`, [BYTES, INLINE])).toEqual([]);
        const bytesBad = { ...bytesOk, attributes: { ...bytesOk.attributes, blob: 'base64:not-valid-base64!' } };
        expect(await validateNode(store, bytesBad, `${B}zarr/v3/schema.json`, [BYTES])).not.toEqual([]);

        // georvq root group is detected from attributes.georvq and links output/product metadata to STAC.
        const georvqRoot = result.nodes.find((n) => n.key === 'zarr-v3:group')!.doc;
        expect(nodeConventions('zarr-v3', georvqRoot, georvqRoot)).toContain(GEORVQ);
        expect(stacCounterparts(GEORVQ, ['attributes', 'georvq', 'output', 'dtype']).map((e) => e.id)).toEqual(['georvq-output-dtype']);
    });

    it('validates a real node against its format and declared conventions', async () => {
        const store = fixtureStore();
        expect(await validateNode(store, { zarr_format: 3, node_type: 'group', attributes: {} }, `${B}zarr/v3/schema.json`, [])).toEqual([]);
        expect(await validateNode(store, { zarr_format: 3, node_type: 'group', shape: [1], attributes: {} }, `${B}zarr/v3/schema.json`, [])).not.toEqual([]);
    });

    it('probes external custom Zarr v3 convention URLs across group and array nodes and narrows formats', async () => {
        const CUSTOM = 'https://example.org/conventions/demo/v0.1/schema.json';
        const customSchema: JsonObject = {
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            $id: CUSTOM,
            title: 'Demo Convention',
            description: 'Custom Zarr v3 convention placing different required fields on groups and arrays.',
            type: 'object',
            required: ['zarr_format', 'node_type', 'attributes'],
            properties: {
                zarr_format: { const: 3 },
                node_type: { enum: ['group', 'array'] },
                attributes: {
                    type: 'object',
                    required: ['zarr_conventions'],
                    properties: {
                        zarr_conventions: { type: 'array', contains: { $ref: '#/$defs/conventionMetadata' } },
                        'demo:group_param': { type: 'string', examples: ['ok'] },
                        'demo:role': { type: 'string', oneOf: [{ const: 'primary', title: 'Primary' }] },
                    },
                },
            },
            allOf: [
                {
                    if: { properties: { node_type: { const: 'group' } }, required: ['node_type'] },
                    then: { properties: { attributes: { properties: { 'demo:role': false }, required: ['demo:group_param'] } } },
                },
                {
                    if: { properties: { node_type: { const: 'array' } }, required: ['node_type'] },
                    then: { properties: { attributes: { properties: { 'demo:group_param': false }, required: ['demo:role'] } } },
                },
            ],
            $defs: {
                conventionMetadata: {
                    type: 'object',
                    properties: {
                        uuid: { const: '00000000-0000-4000-8000-000000000001' },
                        schema_url: { const: CUSTOM },
                        spec_url: { const: 'https://example.org/conventions/demo/README.md' },
                        name: { const: 'demo:' },
                    },
                    required: ['uuid'],
                    additionalProperties: false,
                },
            },
        };
        const { SchemaStore } = await import('../src/lib/schemas');
        const { fixtureFetch } = await import('./helpers');
        const store = new SchemaStore(async (u) => (u === CUSTOM ? customSchema : fixtureFetch(u)));
        const result = await probeEmbedded(store, [CUSTOM]);
        const src = result.sources.find((s) => s.key === CUSTOM)!;
        expect(src.title).toBe('Demo');
        expect(src.version).toBe('0.1');
        expect(src.specification).toBe('https://example.org/conventions/demo/README.md');
        expect(src.formats).toEqual(['zarr-v3']);
        expect(result.nodes.map((n) => n.key)).toEqual(['zarr-v3:group', 'zarr-v3:array']);
        expect(result.nodes.find((n) => n.key === 'zarr-v3:group')!.placements.filter((p) => p.source === CUSTOM).map((p) => p.field)).toEqual(['demo:group_param']);
        expect(result.nodes.find((n) => n.key === 'zarr-v3:array')!.placements.filter((p) => p.source === CUSTOM).map((p) => p.field)).toEqual(['demo:role']);
    });
});
