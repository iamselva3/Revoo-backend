"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchDofyText = exports.DOFY_BASE = void 0;
exports.readDofyPrices = readDofyPrices;
const turncashSource_js_1 = require("../turncash/turncashSource.js");
exports.DOFY_BASE = 'https://www.dofy.in';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT_MS = 25_000;
const fetchDofyText = async (url) => {
    let res;
    try {
        res = await fetch(url, {
            headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/json,*/*' },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    }
    catch (err) {
        throw new turncashSource_js_1.TurncashReadError(`Couldn't reach dofy.in (${err?.name === 'TimeoutError' ? 'no answer in 25 seconds' : err?.message || 'network error'}).`);
    }
    if (!res.ok) {
        throw new turncashSource_js_1.TurncashReadError(`dofy.in answered ${res.status} for ${new URL(url).pathname}.`);
    }
    return res.text();
};
exports.fetchDofyText = fetchDofyText;
const mapLimit = async (items, limit, fn) => {
    const out = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
        while (next < items.length) {
            const i = next++;
            out[i] = await fn(items[i]);
        }
    }));
    return out;
};
function extractNextData(html) {
    const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!match) {
        throw new turncashSource_js_1.TurncashReadError("dofy.in's page layout has changed (__NEXT_DATA__ not found).");
    }
    try {
        const parsed = JSON.parse(match[1]);
        return parsed?.props?.pageProps || {};
    }
    catch {
        throw new turncashSource_js_1.TurncashReadError("dofy.in's page data could not be parsed.");
    }
}
const slugify = (s) => String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
const cleanDofyModelName = (seriesModelName, brandName) => {
    const raw = String(seriesModelName || '').trim();
    const brand = String(brandName || '').trim();
    if (!raw || !brand)
        return raw;
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return raw.replace(new RegExp(`^${escaped}\\s+`, 'i'), '').trim() || raw;
};
const normalizeVariantLabel = (name) => String(name || '')
    .replace(/\s+/g, ' ')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/(\d+)\s*(GB|TB|MB)/gi, '$1$2')
    .trim();
async function readDofyPrices(brandSlug, fetcher = exports.fetchDofyText) {
    let brandSlugs = [];
    if (brandSlug && brandSlug.trim()) {
        brandSlugs = [brandSlug.trim().toLowerCase()];
    }
    else {
        const homeHtml = await fetcher(`${exports.DOFY_BASE}/in-en/india/sell-old-phone`);
        const found = [...homeHtml.matchAll(/href="\/in-en\/india\/sell-old-phone\/([a-z0-9-]+)"/gi)].map((m) => m[1].toLowerCase());
        brandSlugs = [...new Set(found)];
        if (brandSlugs.length === 0) {
            throw new turncashSource_js_1.TurncashReadError("dofy.in's sell-phone brand list wasn't found.");
        }
    }
    const brandPages = await mapLimit(brandSlugs, 6, async (bSlug) => {
        const url = `${exports.DOFY_BASE}/in-en/india/sell-old-phone/${bSlug}`;
        const html = await fetcher(url);
        const props = extractNextData(html);
        const models = [];
        const seen = new Set();
        // Prefer structured selectModel if present, plus hrefs in HTML
        for (const m of Array.isArray(props.selectModel) ? props.selectModel : []) {
            const mName = String(m?.Name || m?.DisplayName || '').trim();
            const mSlug = slugify(m?.Slug || mName);
            if (mName && mSlug && !seen.has(mSlug)) {
                seen.add(mSlug);
                models.push({ name: mName, slug: mSlug });
            }
        }
        const linkRegex = new RegExp(`href="(/in-en/india/sell-old-phone/${bSlug}/([a-z0-9-]+))"`, 'gi');
        for (const match of html.matchAll(linkRegex)) {
            const mSlug = match[2].toLowerCase();
            if (!seen.has(mSlug)) {
                seen.add(mSlug);
                models.push({ name: mSlug.replace(/-/g, ' '), slug: mSlug });
            }
        }
        const rawBrandName = String(props.selectBrand?.DisplayName || props.selectBrand?.Name || bSlug)
            .replace(/-/g, ' ')
            .trim();
        return { brandSlug: bSlug, brandName: rawBrandName, models };
    });
    const modelTasks = brandPages.flatMap((bp) => bp.models.map((m) => ({
        brandSlug: bp.brandSlug,
        brandName: bp.brandName,
        modelSlug: m.slug,
        fallbackModelName: m.name,
        url: `${exports.DOFY_BASE}/in-en/india/sell-old-phone/${bp.brandSlug}/${m.slug}`,
    })));
    const phones = [];
    const results = await mapLimit(modelTasks, 20, async (task) => {
        try {
            const html = await fetcher(task.url);
            const props = extractNextData(html);
            const selectVariant = Array.isArray(props.selectVariant) ? props.selectVariant : [];
            const variants = [];
            let resolvedBrand = task.brandName;
            let resolvedModel = task.fallbackModelName;
            for (const v of selectVariant) {
                if (v?.DisplayInList === false)
                    continue;
                const price = Math.round(Number(v?.MaximumValue) || 0);
                const vName = normalizeVariantLabel(String(v?.Name || ''));
                if (!vName || price <= 0)
                    continue;
                if (v?.BrandMasterName)
                    resolvedBrand = String(v.BrandMasterName).trim();
                if (v?.SeriesModelName) {
                    resolvedModel = cleanDofyModelName(String(v.SeriesModelName), resolvedBrand);
                }
                variants.push({ variant: vName, price });
            }
            if (variants.length === 0)
                return null;
            return {
                brandSlug: task.brandSlug,
                brandName: resolvedBrand,
                model: cleanDofyModelName(resolvedModel, resolvedBrand),
                url: task.url,
                variants,
            };
        }
        catch {
            return null;
        }
    });
    for (const r of results) {
        if (r)
            phones.push(r);
    }
    return {
        fetchedAt: new Date(),
        revision: null,
        catalogue: brandSlug ? `dofy-${brandSlug}` : 'dofy-all',
        phones,
        hidden: [],
        noPrice: [],
        brandPages: brandPages.length,
        modelsOnPages: modelTasks.length,
    };
}
//# sourceMappingURL=dofySource.js.map