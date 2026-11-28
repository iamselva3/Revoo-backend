"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseCapacity = exports.normalizeName = exports.brandWords = exports.TURNCASH_ALIASES = void 0;
exports.matchTurncash = matchTurncash;
/** Our name -> Turncash's name, where they spell the same phone differently. */
exports.TURNCASH_ALIASES = {
    'Lava Storm Play 5G': 'Lava Strom Play 5G',
    'Tecno Camon 19 Pro Mondrian Edition': 'Tecno Camon 19 Pro Mondrian Edtion',
    'Tecno Pova X 4G': 'Tecno Pop X 4G',
    'Tecno Pova X 5G': 'Tecno Pop X 5G',
    'Oppo F11 Pro Avengers Edition': 'Oppo F11 Pro Avenger Edition',
    'OnePlus 6T McLaren Edition': 'OnePlus 6T McLaren',
    'CMF Phone 1 by Nothing': 'CMF Phone 1',
};
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const brandWords = (brand) => [...new Set(`${brand.slug} ${brand.name}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean))];
exports.brandWords = brandWords;
/** "Samsung Galaxy S26+" -> "galaxy s26 plus" (for brand samsung) */
const normalizeName = (name, words) => {
    let n = name.toLowerCase().replace(/\+/g, ' plus ');
    for (const w of words)
        n = n.replace(new RegExp(`\\b${escapeRegex(w)}\\b`, 'g'), ' ');
    n = n.replace(/[^a-z0-9]+/g, ' ');
    n = n.replace(/\b([a-z]) (\d)/g, '$1$2'); // "u 1" -> "u1"
    return n.split(' ').filter(Boolean).join(' ');
};
exports.normalizeName = normalizeName;
const drop = (key, words) => key.split(' ').filter((w) => !words.includes(w)).join(' ');
const LOOSE_PASSES = [
    (k) => drop(k, ['mi', '5g', '4g']),
    (k) => drop(k, ['galaxy']).replace(/ /g, ''),
    (k) => drop(k, ['galaxy', 'mi', '5g', '4g']).replace(/ /g, ''),
];
const size = (num, unit) => `${Number(num)}${(unit || 'GB').toUpperCase()}`;
/** "8 GB / 128 GB" | "8GB / 128GB" | "128 GB" | "12 / 256gb" | "/ 256gb" -> { ram, storage } */
const parseCapacity = (capacity) => {
    const c = String(capacity || '');
    let m = c.match(/^\s*(?:(\d+)\s*(GB|TB)?\s*)?\/\s*(\d+)\s*(GB|TB)?\s*$/i);
    if (m)
        return { ram: m[1] ? size(m[1], m[2]) : null, storage: size(m[3], m[4]) };
    m = c.match(/^\s*(\d+)\s*(GB|TB)\s*$/i);
    if (m)
        return { ram: null, storage: size(m[1], m[2]) };
    return null;
};
exports.parseCapacity = parseCapacity;
/** Our brand for a Turncash brand slug ("google-pixel" -> our "google"). */
const brandFor = (slug, name, brands) => {
    const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    return (brands.find((b) => b.slug === slug) ??
        brands.find((b) => b.slug === slug.split('-')[0]) ??
        brands.find((b) => plain(b.name) === plain(name)));
};
function matchTurncash(turncash, brands, ours) {
    const result = {
        pairs: [],
        turncashOnlyModels: [],
        turncashOnlyVariants: [],
        ourModelsNotOnTurncash: [],
        ourVariantsNotOnTurncash: [],
        nameDifferences: [],
    };
    // Only brands that have phones (an old, empty "Google Pixel" brand must not take Google's phones)
    const withPhones = new Set(ours.map((m) => m.brandId));
    const phoneBrands = brands.filter((b) => withPhones.has(b._id));
    const brandById = new Map(phoneBrands.map((b) => [b._id, b]));
    // Turncash phones by our brand
    const tcByBrand = new Map();
    for (const p of turncash) {
        const b = brandFor(p.brandSlug, p.brandName, phoneBrands);
        if (!b) {
            result.turncashOnlyModels.push({ brandName: p.brandName, model: p.model, url: p.url, variants: p.variants });
            continue;
        }
        if (!tcByBrand.has(b._id))
            tcByBrand.set(b._id, []);
        tcByBrand.get(b._id).push(p);
    }
    const modelPairs = [];
    for (const [brandId, tcPhones] of tcByBrand) {
        const brand = brandById.get(brandId);
        const words = (0, exports.brandWords)(brand);
        let ourLeft = ours.filter((m) => m.brandId === brandId);
        let tcLeft = [...tcPhones];
        const pairBy = (keyOf, exact) => {
            const tcKeys = new Map();
            for (const t of tcLeft) {
                const k = keyOf(t.model);
                tcKeys.set(k, [...(tcKeys.get(k) || []), t]);
            }
            const ourKeys = new Map();
            for (const o of ourLeft)
                ourKeys.set(keyOf(o.name), (ourKeys.get(keyOf(o.name)) || 0) + 1);
            const paired = new Set();
            const usedTc = new Set();
            for (const o of ourLeft) {
                const k = keyOf(o.name);
                const candidates = tcKeys.get(k) || [];
                if (k && candidates.length === 1 && ourKeys.get(k) === 1) {
                    modelPairs.push({ ours: o, tc: candidates[0], brand });
                    if (!exact)
                        result.nameDifferences.push({ ours: o.name, turncash: candidates[0].model });
                    paired.add(o);
                    usedTc.add(candidates[0]);
                }
            }
            ourLeft = ourLeft.filter((o) => !paired.has(o));
            tcLeft = tcLeft.filter((t) => !usedTc.has(t));
        };
        pairBy((n) => (0, exports.normalizeName)(n, words), true);
        // Hand-checked spellings
        for (const o of [...ourLeft]) {
            const alias = exports.TURNCASH_ALIASES[o.name];
            const t = alias ? tcLeft.find((x) => (0, exports.normalizeName)(x.model, words) === (0, exports.normalizeName)(alias, words)) : undefined;
            if (t) {
                modelPairs.push({ ours: o, tc: t, brand });
                result.nameDifferences.push({ ours: o.name, turncash: t.model });
                ourLeft = ourLeft.filter((x) => x !== o);
                tcLeft = tcLeft.filter((x) => x !== t);
            }
        }
        for (const loose of LOOSE_PASSES)
            pairBy((n) => loose((0, exports.normalizeName)(n, words)), false);
        for (const t of tcLeft)
            result.turncashOnlyModels.push({ brandName: brand.name, model: t.model, url: t.url, variants: t.variants });
        for (const o of ourLeft)
            result.ourModelsNotOnTurncash.push({ modelId: o._id, brandName: brand.name, modelName: o.name });
    }
    // Variants of each paired phone
    for (const { ours: o, tc, brand } of modelPairs) {
        const tcVariants = tc.variants.map((v) => ({ ...v, parsed: (0, exports.parseCapacity)(v.variant) }));
        const usedTc = new Set();
        for (const ov of o.variants) {
            const p = (0, exports.parseCapacity)(ov.capacity);
            let match;
            if (p) {
                match =
                    tcVariants.find((t) => t.parsed && t.parsed.storage === p.storage && t.parsed.ram === p.ram) ??
                        tcVariants.find((t) => t.parsed && t.parsed.storage === p.storage && t.parsed.ram === null);
                if (!match && p.ram === null) {
                    const sameStorage = tcVariants.filter((t) => t.parsed && t.parsed.storage === p.storage);
                    if (sameStorage.length === 1)
                        match = sameStorage[0];
                }
            }
            if (!match) {
                result.ourVariantsNotOnTurncash.push({ modelId: o._id, variantId: ov._id, brandName: brand.name, modelName: o.name, variant: ov.capacity });
                continue;
            }
            usedTc.add(match.variant);
            result.pairs.push({
                modelId: o._id,
                variantId: ov._id,
                brandName: brand.name,
                modelName: o.name,
                variant: ov.capacity,
                ourPrice: Math.max(0, Math.round((Number(o.basePrice) || 0) + (Number(ov.priceModifier) || 0))),
                turncashPrice: match.price,
                turncashModel: tc.model,
                turncashVariant: match.variant,
                url: tc.url,
            });
        }
        for (const t of tcVariants) {
            if (!usedTc.has(t.variant)) {
                result.turncashOnlyVariants.push({ modelId: o._id, brandName: brand.name, modelName: o.name, variant: t.variant, price: t.price, url: tc.url });
            }
        }
    }
    return result;
}
//# sourceMappingURL=turncashMatch.js.map