import type { TurncashPhone } from './turncashSource.js';

/**
 * Pairs Turncash's phones with ours, then their variants with ours. Same rules as the price sync of
 * 14 Nov 2026 (which set our names and variants from Turncash's list):
 *
 * Models, within the same brand, each pass only pairing a name that fits exactly one phone on each side:
 *  1. same name, ignoring case, punctuation, the brand's own name and "+" = "plus"
 *  2. a few phones Turncash spells differently (their typos and older names), checked by hand
 *  3. ignoring the words mi / 5g / 4g        ("Xiaomi Mi 14" = "Xiaomi 14")
 *  4. ignoring spaces and the word galaxy    ("Reno11" = "Reno 11", "Z Fold8" = "Z Fold 8")
 *  5. both of the above
 * Variants: same RAM and storage. Where Turncash prices by storage only (e.g. iPhones), every one of
 * our RAM options of that storage gets that price.
 */

export interface OurBrand {
  _id: string;
  name: string;
  slug: string;
}

export interface OurVariant {
  _id: string;
  capacity: string;
  priceModifier: number;
}

export interface OurPhone {
  _id: string;
  brandId: string;
  name: string;
  basePrice: number;
  /** Published variants */
  variants: OurVariant[];
}

export interface PricePair {
  modelId: string;
  variantId: string;
  brandName: string;
  modelName: string;
  variant: string;
  ourPrice: number;
  turncashPrice: number;
  turncashModel: string;
  turncashVariant: string;
  url?: string;
}

export interface MatchResult {
  pairs: PricePair[];
  /** Turncash phones we don't have */
  turncashOnlyModels: Array<{ brandName: string; model: string; url?: string; variants: Array<{ variant: string; price: number }> }>;
  /** Variants Turncash has of a phone we have, that we don't list */
  turncashOnlyVariants: Array<{ modelId: string; brandName: string; modelName: string; variant: string; price: number; url?: string }>;
  /** Our phones (of a brand Turncash buys) that Turncash doesn't list */
  ourModelsNotOnTurncash: Array<{ modelId: string; brandName: string; modelName: string }>;
  /** Our variants of a matched phone that Turncash doesn't price */
  ourVariantsNotOnTurncash: Array<{ modelId: string; variantId: string; brandName: string; modelName: string; variant: string }>;
  /** Pairs found by a looser pass (names spelled differently), for the admin to see */
  nameDifferences: Array<{ ours: string; turncash: string }>;
}

/** Our name -> Turncash's name, where they spell the same phone differently. */
export const TURNCASH_ALIASES: Record<string, string> = {
  'Lava Storm Play 5G': 'Lava Strom Play 5G',
  'Tecno Camon 19 Pro Mondrian Edition': 'Tecno Camon 19 Pro Mondrian Edtion',
  'Tecno Pova X 4G': 'Tecno Pop X 4G',
  'Tecno Pova X 5G': 'Tecno Pop X 5G',
  'Oppo F11 Pro Avengers Edition': 'Oppo F11 Pro Avenger Edition',
  'OnePlus 6T McLaren Edition': 'OnePlus 6T McLaren',
  'CMF Phone 1 by Nothing': 'CMF Phone 1',
};

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const brandWords = (brand: OurBrand) =>
  [...new Set(`${brand.slug} ${brand.name}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean))];

/** "Samsung Galaxy S26+" -> "galaxy s26 plus" (for brand samsung) */
export const normalizeName = (name: string, words: string[]) => {
  let n = name.toLowerCase().replace(/\+/g, ' plus ');
  for (const w of words) n = n.replace(new RegExp(`\\b${escapeRegex(w)}\\b`, 'g'), ' ');
  n = n.replace(/[^a-z0-9]+/g, ' ');
  n = n.replace(/\b([a-z]) (\d)/g, '$1$2'); // "u 1" -> "u1"
  return n.split(' ').filter(Boolean).join(' ');
};

const drop = (key: string, words: string[]) => key.split(' ').filter((w) => !words.includes(w)).join(' ');
const LOOSE_PASSES: Array<(key: string) => string> = [
  (k) => drop(k, ['mi', '5g', '4g']),
  (k) => drop(k, ['galaxy']).replace(/ /g, ''),
  (k) => drop(k, ['galaxy', 'mi', '5g', '4g']).replace(/ /g, ''),
];

const size = (num: string, unit?: string) => `${Number(num)}${(unit || 'GB').toUpperCase()}`;

/** "8 GB / 128 GB" | "8GB / 128GB" | "128 GB" | "12 / 256gb" | "/ 256gb" -> { ram, storage } */
export const parseCapacity = (capacity: string): { ram: string | null; storage: string } | null => {
  const c = String(capacity || '');
  let m = c.match(/^\s*(?:(\d+)\s*(GB|TB)?\s*)?\/\s*(\d+)\s*(GB|TB)?\s*$/i);
  if (m) return { ram: m[1] ? size(m[1], m[2]) : null, storage: size(m[3], m[4]) };
  m = c.match(/^\s*(\d+)\s*(GB|TB)\s*$/i);
  if (m) return { ram: null, storage: size(m[1], m[2]) };
  return null;
};

/** Our brand for a Turncash brand slug ("google-pixel" -> our "google"). */
const brandFor = (slug: string, name: string, brands: OurBrand[]) => {
  const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return (
    brands.find((b) => b.slug === slug) ??
    brands.find((b) => b.slug === slug.split('-')[0]) ??
    brands.find((b) => plain(b.name) === plain(name))
  );
};

export function matchTurncash(turncash: TurncashPhone[], brands: OurBrand[], ours: OurPhone[]): MatchResult {
  const result: MatchResult = {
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
  const tcByBrand = new Map<string, TurncashPhone[]>();
  for (const p of turncash) {
    const b = brandFor(p.brandSlug, p.brandName, phoneBrands);
    if (!b) {
      result.turncashOnlyModels.push({ brandName: p.brandName, model: p.model, url: p.url, variants: p.variants });
      continue;
    }
    if (!tcByBrand.has(b._id)) tcByBrand.set(b._id, []);
    tcByBrand.get(b._id)!.push(p);
  }

  const modelPairs: Array<{ ours: OurPhone; tc: TurncashPhone; brand: OurBrand }> = [];
  for (const [brandId, tcPhones] of tcByBrand) {
    const brand = brandById.get(brandId)!;
    const words = brandWords(brand);
    let ourLeft = ours.filter((m) => m.brandId === brandId);
    let tcLeft = [...tcPhones];

    const pairBy = (keyOf: (name: string) => string, exact: boolean) => {
      const tcKeys = new Map<string, TurncashPhone[]>();
      for (const t of tcLeft) {
        const k = keyOf(t.model);
        tcKeys.set(k, [...(tcKeys.get(k) || []), t]);
      }
      const ourKeys = new Map<string, number>();
      for (const o of ourLeft) ourKeys.set(keyOf(o.name), (ourKeys.get(keyOf(o.name)) || 0) + 1);
      const paired = new Set<OurPhone>();
      const usedTc = new Set<TurncashPhone>();
      for (const o of ourLeft) {
        const k = keyOf(o.name);
        const candidates = tcKeys.get(k) || [];
        if (k && candidates.length === 1 && ourKeys.get(k) === 1) {
          modelPairs.push({ ours: o, tc: candidates[0], brand });
          if (!exact) result.nameDifferences.push({ ours: o.name, turncash: candidates[0].model });
          paired.add(o);
          usedTc.add(candidates[0]);
        }
      }
      ourLeft = ourLeft.filter((o) => !paired.has(o));
      tcLeft = tcLeft.filter((t) => !usedTc.has(t));
    };

    pairBy((n) => normalizeName(n, words), true);
    // Hand-checked spellings
    for (const o of [...ourLeft]) {
      const alias = TURNCASH_ALIASES[o.name];
      const t = alias ? tcLeft.find((x) => normalizeName(x.model, words) === normalizeName(alias, words)) : undefined;
      if (t) {
        modelPairs.push({ ours: o, tc: t, brand });
        result.nameDifferences.push({ ours: o.name, turncash: t.model });
        ourLeft = ourLeft.filter((x) => x !== o);
        tcLeft = tcLeft.filter((x) => x !== t);
      }
    }
    for (const loose of LOOSE_PASSES) pairBy((n) => loose(normalizeName(n, words)), false);

    for (const t of tcLeft) result.turncashOnlyModels.push({ brandName: brand.name, model: t.model, url: t.url, variants: t.variants });
    for (const o of ourLeft) result.ourModelsNotOnTurncash.push({ modelId: o._id, brandName: brand.name, modelName: o.name });
  }

  // Variants of each paired phone
  for (const { ours: o, tc, brand } of modelPairs) {
    const tcVariants = tc.variants.map((v) => ({ ...v, parsed: parseCapacity(v.variant) }));
    const usedTc = new Set<string>();
    for (const ov of o.variants) {
      const p = parseCapacity(ov.capacity);
      let match: (typeof tcVariants)[number] | undefined;
      if (p) {
        match =
          tcVariants.find((t) => t.parsed && t.parsed.storage === p.storage && t.parsed.ram === p.ram) ??
          tcVariants.find((t) => t.parsed && t.parsed.storage === p.storage && t.parsed.ram === null);
        if (!match && p.ram === null) {
          const sameStorage = tcVariants.filter((t) => t.parsed && t.parsed.storage === p.storage);
          if (sameStorage.length === 1) match = sameStorage[0];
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
