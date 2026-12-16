// Schemas vendored (and enriched with titles and descriptions) by this repository, with the documents that describe
// them: STAC core, STAC extensions and Zarr conventions. Schemas that `$ref` other documents pull those in
// automatically as unmodified dependencies.

const SPEC = 'https://raw.githubusercontent.com/radiantearth/stac-spec';
const EXT = (name, version) => ({
    schemas: [`https://stac-extensions.github.io/${name}/v${version}/schema.json`],
    readmes: [`https://raw.githubusercontent.com/stac-extensions/${name}/v${version}/README.md`],
});

/** @type {{ schemas: string[]; readmes: string[] }[]} */
export const VENDORED = [
    {
        schemas: ['catalog-spec/json-schema/catalog.json', 'collection-spec/json-schema/collection.json', 'item-spec/json-schema/item.json']
            .map((path) => `https://schemas.stacspec.org/v1.1.0/${path}`),
        readmes: ['catalog-spec/catalog-spec.md', 'collection-spec/collection-spec.md', 'item-spec/item-spec.md',
            'commons/common-metadata.md', 'commons/assets.md', 'commons/links.md'].map((path) => `${SPEC}/v1.1.0/${path}`),
    },
    {
        schemas: ['catalog-spec/json-schema/catalog.json', 'collection-spec/json-schema/collection.json', 'item-spec/json-schema/item.json']
            .map((path) => `https://schemas.stacspec.org/v1.0.0/${path}`),
        readmes: ['catalog-spec/catalog-spec.md', 'collection-spec/collection-spec.md', 'item-spec/item-spec.md',
            'item-spec/common-metadata.md'].map((path) => `${SPEC}/v1.0.0/${path}`),
    },
    EXT('datacube', '2.3.0'),
    EXT('datacube', '2.2.0'),
    EXT('cf', '1.0.0'),
    EXT('themes', '1.0.0'),
    EXT('table', '1.3.0'),
    EXT('table', '1.2.0'),
    EXT('classification', '2.0.0'),
    EXT('eo', '2.0.0'),
    EXT('raster', '2.0.0'),
    EXT('projection', '2.1.0'),
    EXT('projection', '2.0.0'),
    EXT('file', '2.1.0'),
    EXT('zarr', '1.1.0'),
    EXT('scientific', '1.0.0'),
    EXT('attribution', '0.1.0'),
    EXT('processing', '1.3.0'),
    EXT('processing', '1.2.0'),
    EXT('product', '1.1.0'),
    EXT('product', '1.0.0'),
    EXT('timestamps', '1.1.0'),
    EXT('version', '1.2.0'),
    EXT('language', '1.0.0'),
    EXT('contacts', '1.0.1'),
    EXT('contacts', '0.1.1'),
    EXT('storage', '2.0.0'),
    EXT('render', '2.1.0'),
    EXT('render', '2.0.0'),
    EXT('sat', '1.2.0'),
    EXT('view', '1.1.0'),
    EXT('grid', '1.1.0'),
    EXT('mgrs', '1.0.0'),
    EXT('ceos-ard', '0.2.0'),
    EXT('item-assets', '1.0.0'),
    // Recommended by the openEO API (SAR) or used by openEO back-ends (Authentication, Alternate Assets).
    EXT('sar', '1.3.2'),
    EXT('authentication', '1.2.0'),
    EXT('alternate-assets', '1.2.0'),
    EXT('alternate-assets', '1.1.0'),
    EXT('embeddings', '1.0.0'),
    EXT('mlm', '1.6.0'),
    {
        schemas: ['https://cs-si.github.io/eopf-stac-extension/v1.2.0/schema.json'],
        readmes: ['https://raw.githubusercontent.com/CS-SI/eopf-stac-extension/v1.2.0/README.md'],
    },
    ZARR_CONVENTION('proj', 'v0.1'),
    ZARR_CONVENTION('spatial', 'v0.1'),
    ZARR_CONVENTION('multiscales', 'v0.1'),
    ZARR_CONVENTION('stac', 'v0.1'),
    ZARR_CONVENTION('nz', 'v0.1'),
    // The coordinate set convention (R-CF), registered in `zarr_conventions` by UUID outside github.com/zarr-conventions.
    // No tags or releases: pinned to a commit of main.
    R_CF_CONVENTION('zarr_conventions_cs', 'c131620d06b067cefec0963a805e941e31ec55df'),
    // Conventions cs composes (R-CF), at their release tags: references to other nodes, geolocation arrays, and multilingual text.
    R_CF_CONVENTION('zarr_convention_ref', 'v2.0.0'),
    R_CF_CONVENTION('zarr_convention_geolocation', 'v2.0.0'),
    R_CF_CONVENTION('zarr_convention_geolocation', 'v1.0.0'),
    R_CF_CONVENTION('zarr_convention_lan', 'v1.0.0'),
    // Links, object reference arrays, and base64 / non-finite attribute value encodings (hdmf-dev); v1 tags not published yet.
    GITHUB_CONVENTION('hdmf-dev', 'zarr-links-references', 'e483353b6f4cf34f1e606503be3f381f1295db0f'),
    GITHUB_CONVENTION('hdmf-dev', 'zarr-bytes-attributes', '919bcf3b10fead3a76305fb8f322721b991ebc87'),
    GITHUB_CONVENTION('hdmf-dev', 'zarr-non-finite-attributes', '486af96bd06426758423d8a10ab909acb5a5d34e'),
    // Index-to-coordinate mapping (christophenoel) and workflow provenance with input/output node references (BioImageTools).
    GITHUB_CONVENTION('christophenoel', 'zarr-coords', 'v0.1'),
    GITHUB_CONVENTION('BioImageTools', 'zarr-convention-provenance', 'v0.2.0'),
    // Geospatial foundation-model embeddings and quantization (geo-embeddings, ucam-eo); v1 tags not published yet.
    GITHUB_CONVENTION('geo-embeddings', 'embeddings-zarr-convention', '0655212938f36351245dbd3e5e8868f811d43663'),
    GITHUB_CONVENTION('ucam-eo', 'zarr-convention-tessera', '6ae865802457e3b6d94b3c5f2ea2755ebbec0333'),
    // License and units-of-measure conventions (clbarnes), at their release tags.
    GITHUB_CONVENTION('clbarnes', 'zarr-convention-license', 'v1'),
    GITHUB_CONVENTION('clbarnes', 'zarr-convention-uom', 'v1'),
];

/** A Zarr convention hosted on GitHub: its schema and README at a release tag, or at a commit (a 40-digit SHA). */
function GITHUB_CONVENTION(owner, repo, tag) {
    const ref = /^[0-9a-f]{40}$/.test(tag) ? tag : `refs/tags/${tag}`;
    return {
        schemas: [`https://raw.githubusercontent.com/${owner}/${repo}/${ref}/schema.json`],
        readmes: [`https://raw.githubusercontent.com/${owner}/${repo}/${ref}/README.md`],
    };
}

/** A convention of github.com/R-CF: its schema and README at a release tag or commit. */
function R_CF_CONVENTION(repo, tag) {
    return GITHUB_CONVENTION('R-CF', repo, tag);
}

/** A Zarr convention of github.com/zarr-conventions: its schema and README at a release tag or commit. */
function ZARR_CONVENTION(name, tag) {
    return GITHUB_CONVENTION('zarr-conventions', name, tag);
}

/**
 * Base URL of the schemas this repository authors rather than vendors: descriptions of data formats and attribute
 * conventions that publish no JSON Schema of their own (see `schemas/hamk-uas.github.io/stac-schema-explorer/schemas/`).
 * They have no upstream copy; GitHub Pages publishes them at their `$id`.
 */
export const AUTHORED_BASE = 'https://hamk-uas.github.io/stac-schema-explorer/schemas/';

export function isAuthored(url) {
    return url.startsWith(AUTHORED_BASE);
}

/** Hosts whose schemas are only dependencies: vendored unmodified, never enriched. */
export const DEPENDENCY_HOSTS = ['geojson.org', 'proj.org', 'schemas.isotc211.org', 'json-schema.org'];

/**
 * Other schemas that are only dependencies: a version of another convention that a vendored convention `$ref`s
 * (the coordinate set convention references geolocation v1.1.0), whose own documented copies are vendored at other
 * versions. Vendored unmodified, as fetched from these URLs.
 */
export const DEPENDENCY_URLS = [
    'https://raw.githubusercontent.com/R-CF/zarr_convention_geolocation/refs/tags/v1.1.0/schema.json',
    'https://stac-extensions.github.io/classification/v1.1.0/schema.json',
    'https://stac-extensions.github.io/processing/v1.1.0/schema.json',
    'https://stac-extensions.github.io/raster/v1.1.0/schema.json',
];

/** `https://host/path` → `host/path`, the relative location under `schemas/` and `upstream/`. */
export function localPath(url) {
    const { host, pathname } = new URL(url);
    return `${host}${pathname}`;
}

export function isDependency(url) {
    return DEPENDENCY_HOSTS.includes(new URL(url).host) || DEPENDENCY_URLS.includes(url);
}

const directoryOf = (url) => url.replace(/\/[^/]+$/, '/');

/**
 * The manifest entry a vendored schema belongs to: the one listing it, or for a schema pulled in by `$ref`, the one whose
 * schemas share its directory (STAC core's `common.json` with `item.json`). Undefined for schemas of no entry.
 */
export function manifestEntryOf(url) {
    return VENDORED.find((entry) => entry.schemas.includes(url))
        ?? VENDORED.find((entry) => entry.schemas.some((schema) => directoryOf(url).startsWith(directoryOf(schema)) || directoryOf(schema).startsWith(directoryOf(url))));
}

/** True when drafting documentation for `url` may write into `target`: the same schema, or another of its entry. */
export function draftWritable(url, target) {
    if (target === url) return true;
    if (isDependency(target)) return false;
    const entry = manifestEntryOf(url);
    return !!entry && manifestEntryOf(target) === entry;
}
