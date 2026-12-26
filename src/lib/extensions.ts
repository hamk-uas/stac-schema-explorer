/** Well-known STAC extensions offered as quick-select buttons. */
export interface KnownExtension {
    name: string;
    /** Short label for compact quick-select buttons. */
    title: string;
    /** Full extension title shown in button tooltips (defaults to `${title} Extension`). */
    fullTitle?: string;
    versions: { version: string; url: string }[];
    note?: string;
}

const se = (name: string, title: string, versions: string[], opts?: { note?: string; fullTitle?: string }): KnownExtension => ({
    name,
    title,
    fullTitle: opts?.fullTitle,
    versions: versions.map((version) => ({ version, url: `https://stac-extensions.github.io/${name}/v${version}/schema.json` })),
    note: opts?.note,
});

export const KNOWN_EXTENSIONS: readonly KnownExtension[] = [
    se('datacube', 'Datacube', ['2.3.0', '2.2.0']),
    se('cf', 'CF', ['1.0.0'], { fullTitle: 'Climate and Forecasting Convention Extension' }),
    se('themes', 'Themes', ['1.0.0']),
    se('table', 'Table', ['1.3.0', '1.2.0']),
    se('classification', 'Classification', ['2.0.0']),
    se('eo', 'EO', ['2.0.0']),
    se('raster', 'Raster', ['2.0.0']),
    se('projection', 'Projection', ['2.1.0', '2.0.0']),
    se('file', 'File Info', ['2.1.0']),
    se('zarr', 'Zarr', ['1.1.0']),
    se('scientific', 'Scientific', ['1.0.0'], { fullTitle: 'Scientific Citation Extension' }),
    se('attribution', 'Attribution', ['0.1.0']),
    se('processing', 'Processing', ['1.3.0', '1.2.0']),
    se('product', 'Product', ['1.1.0', '1.0.0']),
    se('timestamps', 'Timestamps', ['1.1.0']),
    se('version', 'Version', ['1.2.0'], { fullTitle: 'Versioning Indicators Extension' }),
    se('language', 'Language', ['1.0.0'], { fullTitle: 'Language (I18N) Extension' }),
    se('contacts', 'Contacts', ['1.0.1', '0.1.1']),
    se('storage', 'Storage', ['2.0.0'], { fullTitle: 'STAC Storage Extension' }),
    se('render', 'Render', ['2.1.0', '2.0.0'], { fullTitle: 'Rendering Extension' }),
    se('sat', 'Satellite', ['1.2.0']),
    se('view', 'View', ['1.1.0'], { fullTitle: 'View Geometry Extension' }),
    se('grid', 'Grid', ['1.1.0']),
    se('mgrs', 'MGRS', ['1.0.0']),
    se('ceos-ard', 'CEOS-ARD', ['0.2.0']),
    se('sar', 'SAR', ['1.3.2']),
    se('authentication', 'Authentication', ['1.2.0']),
    se('alternate-assets', 'Alternate Assets', ['1.2.0', '1.1.0']),
    se('embeddings', 'Embeddings', ['1.0.0'], { fullTitle: 'Embedding Extension' }),
    se('mlm', 'MLM', ['1.6.0'], { fullTitle: 'Machine Learning Model Extension' }),
    {
        name: 'eopf',
        title: 'EOPF',
        fullTitle: 'EOPF STAC Extension',
        versions: [{ version: '1.2.0', url: 'https://cs-si.github.io/eopf-stac-extension/v1.2.0/schema.json' }],
        note: 'cs-si/eopf-stac-extension',
    },
    se('item-assets', 'Item Assets', ['1.0.0'], { fullTitle: 'Item Assets Definition Extension', note: 'core in STAC 1.1.0' }),
];

const STAC_EXTENSIONS_URL = /^https:\/\/stac-extensions\.github\.io\/([a-z0-9-]+)\/v([0-9][^/]*)\/schema\.json$/;

export function normalizeSchemaUrl(url: string): string {
    return url.trim().replace(/#$/, '');
}

/** True only for absolute `http:` or `https:` URLs (rejects `javascript:`, `data:`, `file:`, relative paths, etc.). */
export function isHttpUrl(url: string | undefined): url is string {
    if (!url) return false;
    try {
        const { protocol } = new URL(url);
        return protocol === 'http:' || protocol === 'https:';
    } catch {
        return false;
    }
}

/** A schema URL without its version (`…/datacube/v2.2.0/schema.json` → `…/datacube/schema.json`): which extension, of any version. */
export function extensionWithoutVersion(url: string): string {
    return normalizeSchemaUrl(url).replace(/\/v?\d+\.\d+(\.\d+)?[^/]*\//, '/');
}

/**
 * Prefixes that specifications other than STAC extensions use in STAC documents, with no STAC extension schema to
 * validate them: shown instead of "unknown" for fields of these prefixes.
 */
export const PREFIXES_WITHOUT_SCHEMA: Record<string, { title: string; description: string; url: string; fields: Record<string, string> }> = {
    openeo: {
        title: 'openEO API',
        description: 'Defined by the openEO API for its own responses, not by a STAC extension, so no STAC schema validates it. '
            + 'openEO serves STAC documents (Collections at `GET /collections`, batch job results) and implements part of the separate STAC API '
            + 'specification; its own fields belong to the openEO API.',
        url: 'https://api.openeo.org/1.2.0/#tag/Data-Processing/operation/list-results',
        fields: {
            'openeo:status': 'The status of the batch job whose results the STAC document lists (`GET /jobs/{job_id}/results`): '
                + '`running`, `canceled`, `finished` (the default) or `error`. REQUIRED when partial results are requested, '
                + 'strongly RECOMMENDED when the job stopped because of an error.',
        },
    },
};

/** `https://stac-extensions.github.io/cf/v1.0.0/schema.json` ↔ `cf@1.0.0`; other URLs stay as they are. */
export function toShortId(url: string): string {
    const match = STAC_EXTENSIONS_URL.exec(normalizeSchemaUrl(url));
    return match ? `${match[1]}@${match[2]}` : normalizeSchemaUrl(url);
}

export function fromShortId(id: string): string {
    const trimmed = id.trim();
    const match = /^([a-z0-9-]+)@v?([0-9][^/\s]*)$/.exec(trimmed);
    if (match) return `https://stac-extensions.github.io/${match[1]}/v${match[2]}/schema.json`;
    return normalizeSchemaUrl(trimmed);
}

/**
 * GitHub repository (whose page shows the README) of a schema published on GitHub Pages or GitHub,
 * e.g. `https://stac-extensions.github.io/cf/v1.0.0/schema.json` → `https://github.com/stac-extensions/cf`.
 */
export function repoUrl(url: string): string | undefined {
    let parsed: URL;
    try {
        parsed = new URL(normalizeSchemaUrl(url));
    } catch {
        return undefined;
    }
    const host = parsed.hostname.toLowerCase();
    const parts = parsed.pathname.split('/').filter(Boolean);
    const pages = /^([a-z0-9-]+)\.github\.io$/.exec(host);
    if (pages) {
        const repo = parts.length > 1 ? parts[0] : `${pages[1]}.github.io`;
        return `https://github.com/${pages[1]}/${repo}`;
    }
    if ((host === 'github.com' || host === 'raw.githubusercontent.com') && parts.length >= 2) {
        return `https://github.com/${parts[0]}/${parts[1]}`;
    }
    return undefined;
}

export function customOrigin(url: string): string | undefined {
    const normalized = normalizeSchemaUrl(url);
    if (describeUrl(normalized).known) return undefined;
    const repo = repoUrl(normalized);
    if (repo) return repo.replace(/^https:\/\/github\.com\//, '');
    try {
        return new URL(normalized).hostname;
    } catch {
        return undefined;
    }
}

/** Best-effort name and version of an extension from its schema URL; `known` for quick-select extensions. */
export function describeUrl(url: string): { name: string; version?: string; known: boolean } {
    const normalized = normalizeSchemaUrl(url);
    for (const known of KNOWN_EXTENSIONS) {
        const hit = known.versions.find((v) => v.url === normalized);
        if (hit) return { name: known.title, version: hit.version === 'dev' ? undefined : hit.version, known: true };
    }
    const match = /\/([a-z0-9_-]+)\/(?:refs\/tags\/)?v?(\d+\.\d+(?:\.\d+)?[^/]*)\/[^/]*$/i.exec(normalized);
    if (match) return { name: match[1], version: match[2], known: false };
    let parsed: URL;
    try {
        parsed = new URL(normalized);
    } catch {
        // Not a URL (a mistyped share link): shown as it is, and reported as failing to load.
        return { name: url, known: false };
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    return { name: parts.length > 1 ? parts[parts.length - 2] : parsed.hostname, known: false };
}
