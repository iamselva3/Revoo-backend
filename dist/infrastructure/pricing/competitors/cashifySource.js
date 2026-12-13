"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchCashifyText = exports.CASHIFY_BASE = void 0;
exports.readCashifyPrices = readCashifyPrices;
const turncashSource_js_1 = require("../turncash/turncashSource.js");
exports.CASHIFY_BASE = 'https://www.cashify.in';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT_MS = 25_000;
const fetchCashifyText = async (url) => {
    let res;
    try {
        res = await fetch(url, {
            headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/json,*/*' },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    }
    catch (err) {
        throw new turncashSource_js_1.TurncashReadError(`Couldn't reach cashify.in (${err?.name === 'TimeoutError' ? 'no answer in 25 seconds' : err?.message || 'network error'}).`);
    }
    if (!res.ok) {
        throw new turncashSource_js_1.TurncashReadError(`cashify.in answered ${res.status} for ${new URL(url).pathname}.`);
    }
    return res.text();
};
exports.fetchCashifyText = fetchCashifyText;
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
const BRAND_ALIASES = {
    apple: ['apple', 'iphone'],
    xiaomi: ['xiaomi', 'redmi', 'mi'],
    google: ['google', 'pixel'],
    'google-pixel': ['google', 'pixel'],
    poco: ['poco'],
    samsung: ['samsung'],
    oneplus: ['oneplus'],
    vivo: ['vivo'],
    oppo: ['oppo'],
    realme: ['realme'],
    motorola: ['motorola', 'moto'],
    iqoo: ['iqoo'],
    nothing: ['nothing'],
    infinix: ['infinix'],
    tecno: ['tecno'],
    nokia: ['nokia'],
    honor: ['honor'],
    asus: ['asus', 'rog'],
    lenovo: ['lenovo'],
    lg: ['lg'],
};
const toCashifyBrandSlug = (brandSlug) => {
    const s = brandSlug.trim().toLowerCase();
    if (s === 'google-pixel')
        return 'google';
    return s;
};
const matchesBrandPath = (modelPath, brandSlug) => {
    const aliases = BRAND_ALIASES[brandSlug] || [brandSlug];
    const lower = modelPath.toLowerCase();
    return aliases.some((a) => lower.includes(`used-${a}-`) || lower.includes(`-${a}-`));
};
const titleCase = (slug) => slug
    .split('-')
    .filter(Boolean)
    .map((w) => {
    if (['5g', '4g', 'se', 'xr', 'xs', 'xl', 'fe', 'gt', 'neo', 'pro', 'max'].includes(w)) {
        return w.toUpperCase() === 'PRO' || w.toUpperCase() === 'MAX' || w.toUpperCase() === 'NEO'
            ? w[0].toUpperCase() + w.slice(1)
            : w.toUpperCase();
    }
    if (w === 'iphone')
        return 'iPhone';
    if (w === 'ipad')
        return 'iPad';
    if (w === 'oneplus')
        return 'OnePlus';
    if (w === 'iqoo')
        return 'iQOO';
    return w[0].toUpperCase() + w.slice(1);
})
    .join(' ');
function parseVariantFromSlug(variantSlug, modelSlug) {
    const suffix = variantSlug.startsWith(`${modelSlug}-`) ? variantSlug.slice(modelSlug.length + 1) : '';
    if (!suffix)
        return '';
    // e.g. "4-gb-128-gb" -> "4GB / 128GB", "128-gb" -> "128GB"
    const parts = [...suffix.matchAll(/(\d+)-(gb|tb)/gi)].map((m) => `${m[1]}${m[2].toUpperCase()}`);
    return parts.join(' / ');
}
function parseModelName(html, modelSlug, brandSlug) {
    const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i)?.[1]?.trim();
    const raw = h1 ? h1.replace(/^Sell\s+Old\s+/i, '').replace(/\s*\([^)]*\)\s*$/, '').trim() : titleCase(modelSlug.replace(/^used-/, ''));
    const aliases = BRAND_ALIASES[brandSlug] || [brandSlug];
    let out = raw;
    for (const a of aliases) {
        if (a === 'iphone')
            continue;
        out = out.replace(new RegExp(`^${a}\\s+`, 'i'), '').trim();
    }
    return out || raw;
}
function parseCashifyPrice(html) {
    const m = html.match(/itemProp="price"[^>]*>\s*([0-9,]+)/i) ||
        html.match(/"price"\s*:\s*"?([0-9,]+)"?/i);
    if (!m)
        return 0;
    return Math.round(Number(m[1].replace(/,/g, '')) || 0);
}
async function readCashifyPrices(brandSlug, fetcher = exports.fetchCashifyText) {
    let brandSlugs = [];
    if (brandSlug && brandSlug.trim()) {
        brandSlugs = [toCashifyBrandSlug(brandSlug)];
    }
    else {
        const homeHtml = await fetcher(`${exports.CASHIFY_BASE}/sell-old-mobile-phone`);
        const found = [...homeHtml.matchAll(/\/sell-old-mobile-phone\/sell-([a-z0-9-]+)/gi)].map((m) => m[1].toLowerCase());
        brandSlugs = [...new Set(found)];
        if (brandSlugs.length === 0) {
            throw new turncashSource_js_1.TurncashReadError("cashify.in's sell-phone brand list wasn't found.");
        }
    }
    const brandPages = await mapLimit(brandSlugs, 5, async (bSlug) => {
        const url = `${exports.CASHIFY_BASE}/sell-old-mobile-phone/sell-${bSlug}`;
        const html = await fetcher(url);
        const allModelPaths = [...new Set((html.match(/\/sell-old-mobile-phone\/used-[a-z0-9-]+/gi) || []).map((p) => p.toLowerCase()))];
        // Keep only models belonging to this brand and drop already-suffixed variant URLs at the list level
        const baseModels = allModelPaths.filter((p) => matchesBrandPath(p, bSlug) && !/-\d+-(gb|tb)$/i.test(p));
        return { brandSlug: bSlug, brandName: titleCase(bSlug), modelPaths: baseModels };
    });
    const modelTasks = brandPages.flatMap((bp) => bp.modelPaths.map((mPath) => ({
        brandSlug: bp.brandSlug,
        brandName: bp.brandName,
        modelPath: mPath,
        modelSlug: mPath.replace(/^\/sell-old-mobile-phone\//, ''),
        url: `${exports.CASHIFY_BASE}${mPath}`,
    })));
    const phones = [];
    const results = await mapLimit(modelTasks, 14, async (task) => {
        try {
            const modelHtml = await fetcher(task.url);
            const modelName = parseModelName(modelHtml, task.modelSlug, task.brandSlug);
            const variantRegex = new RegExp(`(${task.modelPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-[a-z0-9-]*\\d+-(?:gb|tb))`, 'gi');
            const variantPaths = [...new Set([...modelHtml.matchAll(variantRegex)].map((m) => m[1].toLowerCase()))];
            const variants = [];
            if (variantPaths.length > 0) {
                const fetched = await mapLimit(variantPaths, 12, async (vPath) => {
                    const vSlug = vPath.replace(/^\/sell-old-mobile-phone\//, '');
                    const label = parseVariantFromSlug(vSlug, task.modelSlug);
                    if (!label)
                        return null;
                    try {
                        const vHtml = await fetcher(`${exports.CASHIFY_BASE}${vPath}`);
                        const price = parseCashifyPrice(vHtml);
                        return price > 0 ? { variant: label, price } : null;
                    }
                    catch {
                        return null;
                    }
                });
                for (const fv of fetched) {
                    if (fv)
                        variants.push(fv);
                }
            }
            else {
                const price = parseCashifyPrice(modelHtml);
                const capMatch = modelHtml.match(/<span[^>]*>\s*(\d+\s*(?:GB|TB))\s*<\/span>/i);
                if (price > 0 && capMatch) {
                    variants.push({ variant: capMatch[1].replace(/\s+/g, '').toUpperCase(), price });
                }
            }
            if (variants.length === 0)
                return null;
            return {
                brandSlug: task.brandSlug,
                brandName: task.brandName,
                model: modelName,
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
        catalogue: brandSlug ? `cashify-${brandSlug}` : 'cashify-all',
        phones,
        hidden: [],
        noPrice: [],
        brandPages: brandPages.length,
        modelsOnPages: modelTasks.length,
    };
}
//# sourceMappingURL=cashifySource.js.map