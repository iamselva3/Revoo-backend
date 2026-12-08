/**
 * Turncash's live phone prices, rebuilt the way their own website builds them (turncash.in has no
 * public API). Every scan reads turncash.in at that moment:
 *
 *  1. Their catalogue: the sell-flow script every page loads lists each phone as
 *     {"brand","brandSlug","model","variant","max",...}; phones have a photo under /phones/.
 *  2. /pricing.json: "additions" (variants added since their site was built), then "values" (the
 *     current prices), merged field by field over the catalogue. A variant with displayForSale:false
 *     is hidden on their site. `max` is the top-condition price a customer sees ("Up to").
 *  3. Every brand page: each model listed there must be in the rebuilt data, so a change to their
 *     site stops the scan instead of producing wrong prices.
 *
 * Checked on 28 Nov 2026 against all 22 brand pages rendered in a real browser: all 1,360 "Up to"
 * prices equal this rebuild. (The pre-built HTML of a brand page can be older than pricing.json;
 * their script updates it in the browser, which is why the HTML prices are not compared.)
 */

import crypto from 'node:crypto';

export const TURNCASH_BASE = 'https://www.turncash.in';
const USER_AGENT = 'Mozilla/5.0 (compatible; GeniePriceCheck/1.0; +https://genietn.in)';
const PAGE_TIMEOUT_MS = 20_000;

export interface TurncashVariant {
  variant: string;
  price: number;
}

export interface TurncashPhone {
  brandSlug: string;
  brandName: string;
  model: string;
  /** Model page on turncash.in, when their brand page lists it */
  url?: string;
  variants: TurncashVariant[];
}

export interface TurncashSnapshot {
  fetchedAt: Date;
  /** pricing.json revision (their own counter) */
  revision: number | null;
  /** Name of their catalogue script (changes whenever they rebuild their site) */
  catalogue: string;
  phones: TurncashPhone[];
  /** "Model · variant" Turncash hides (not for sale) */
  hidden: string[];
  /** "Model · variant" Turncash lists without an online price ("Price on request") */
  noPrice: string[];
  brandPages: number;
  modelsOnPages: number;
}

/** turncash.in could not be read safely; nothing should be changed. */
export class TurncashReadError extends Error {}

export type Fetcher = (url: string) => Promise<string>;

export const fetchText: Fetcher = async (url) => {
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'user-agent': USER_AGENT, accept: '*/*' }, signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) });
  } catch (err: any) {
    throw new TurncashReadError(`Couldn't reach turncash.in (${err?.name === 'TimeoutError' ? 'no answer in 20 seconds' : err?.message || 'network error'}).`);
  }
  if (!res.ok) throw new TurncashReadError(`turncash.in answered ${res.status} for ${new URL(url).pathname}.`);
  return res.text();
};

const decodeEntities = (s: string) =>
  s
    .replace(/<!-- -->/g, '')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();

const CATALOGUE_ROW = /\{"brand":"[^"]*","brandSlug":"[^"]*"[^{}]*\}/g;
const BRAND_LINK = /href="\/sell\/phone\/([a-z0-9-]+)\/"/g;
const MODEL_CARD = /<a class="sell-card sell-card-model" href="([^"]+)">[\s\S]*?<span class="sell-card-name">([^<]+)<\/span>/g;

type Entry = { max?: unknown; displayForSale?: unknown; brand?: unknown };

/** Runs `fn` over `items`, at most `limit` at a time, keeping order. */
const mapLimit = async <T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
};

export async function readTurncashPrices(fetcher: Fetcher = fetchText): Promise<TurncashSnapshot> {
  // 1. Their catalogue script: /sell/phone/ names the page script, which imports the sell flow
  const phonePage = await fetcher(`${TURNCASH_BASE}/sell/phone/`);
  const appScript = phonePage.match(/<meta name="tc-app" content="(\/assets\/[A-Za-z0-9_.-]+\.js)"/)?.[1];
  if (!appScript) throw new TurncashReadError("turncash.in's page layout has changed (its app script wasn't found).");
  const app = await fetcher(TURNCASH_BASE + appScript);
  const catalogueName = app.match(/"\.\/(sellFlow-[A-Za-z0-9_-]+\.js)"/)?.[1];
  if (!catalogueName) throw new TurncashReadError("turncash.in's site has changed (its phone catalogue wasn't found).");
  const catalogue = await fetcher(`${TURNCASH_BASE}/assets/${catalogueName}`);

  // 2. Their current prices (no cached copy)
  let pricing: any;
  try {
    pricing = JSON.parse(await fetcher(`${TURNCASH_BASE}/pricing.json?t=${Date.now()}`));
  } catch (err) {
    if (err instanceof TurncashReadError) throw err;
    throw new TurncashReadError("turncash.in's price list couldn't be read.");
  }
  if (!pricing || typeof pricing.values !== 'object' || pricing.values === null) {
    throw new TurncashReadError("turncash.in's price list has changed format.");
  }

  const brandNames = new Map<string, string>();
  const live = new Map<string, Entry>();
  let catalogueRows = 0;
  for (const m of catalogue.matchAll(CATALOGUE_ROW)) {
    let row: any;
    try {
      row = JSON.parse(m[0]);
    } catch {
      continue;
    }
    if (!String(row.photo || '').startsWith('/phones/')) continue; // tablets, laptops, ... use /models/
    catalogueRows++;
    brandNames.set(row.brandSlug, row.brand);
    live.set(`phone|${row.brandSlug}|${row.model}|${row.variant ?? ''}`, { max: row.max });
  }
  if (catalogueRows < 500) throw new TurncashReadError(`turncash.in's phone catalogue looks incomplete (${catalogueRows} variants read).`);

  for (const source of [pricing.additions, pricing.values]) {
    for (const [key, value] of Object.entries<any>(source || {})) {
      if (!key.startsWith('phone|') || !value || typeof value !== 'object') continue;
      live.set(key, { ...(live.get(key) || {}), ...value });
      const slug = key.split('|')[1];
      if (typeof value.brand === 'string' && !brandNames.has(slug)) brandNames.set(slug, value.brand);
    }
  }

  const phones = new Map<string, TurncashPhone>();
  const known = new Set<string>(); // every brand|model in their data, priced or not
  const hidden: string[] = [];
  const noPrice: string[] = [];
  for (const [key, entry] of live) {
    const [, brandSlug, model, ...rest] = key.split('|');
    const variant = rest.join('|');
    known.add(`${brandSlug}|${model}`);
    const label = variant ? `${model} · ${variant}` : model;
    if (entry.displayForSale === false) {
      hidden.push(label);
      continue;
    }
    const price = Number(entry.max);
    if (!Number.isFinite(price) || price <= 0) {
      noPrice.push(label);
      continue;
    }
    const id = `${brandSlug}|${model}`;
    if (!phones.has(id)) phones.set(id, { brandSlug, brandName: brandNames.get(brandSlug) || brandSlug, model, variants: [] });
    phones.get(id)!.variants.push({ variant, price: Math.round(price) });
  }

  // 3. Every brand page: each model they list must be in the rebuilt prices
  const brandSlugs = [...new Set([...phonePage.matchAll(BRAND_LINK)].map((m) => m[1]))];
  if (brandSlugs.length < 5) throw new TurncashReadError("turncash.in's brand list couldn't be read.");
  const pages = await mapLimit(brandSlugs, 4, async (slug) => ({ slug, html: await fetcher(`${TURNCASH_BASE}/sell/phone/${slug}/`) }));
  let modelsOnPages = 0;
  const missing: string[] = [];
  for (const { slug, html } of pages) {
    for (const m of html.matchAll(MODEL_CARD)) {
      modelsOnPages++;
      const name = decodeEntities(m[2]);
      const phone = phones.get(`${slug}|${name}`);
      if (phone) phone.url = TURNCASH_BASE + m[1];
      if (!known.has(`${slug}|${name}`)) missing.push(name);
    }
  }
  if (modelsOnPages < 500) throw new TurncashReadError(`turncash.in's brand pages list only ${modelsOnPages} phones; their site may have changed.`);
  // A phone on their pages that isn't in their data at all means we're not reading their site right
  if (missing.length > 0) {
    throw new TurncashReadError(
      `turncash.in lists ${missing.length} phone${missing.length === 1 ? '' : 's'} that couldn't be found in their price data (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ', …' : ''}). Their site may have changed, so nothing was compared.`
    );
  }

  return {
    fetchedAt: new Date(),
    revision: Number.isFinite(Number(pricing.revision)) ? Number(pricing.revision) : null,
    catalogue: catalogueName,
    phones: [...phones.values()],
    hidden,
    noPrice,
    brandPages: brandSlugs.length,
    modelsOnPages,
  };
}

/**
 * Lightweight 1-request probe against turncash.in/pricing.json used by the 1-minute live sync
 * so all 22 brand pages are only scraped when Turncash actually changed its price list.
 */
export async function checkTurncashPricingRevision(
  fetcher: Fetcher = fetchText
): Promise<{ revision: number | null; hash: string; probeKey: string }> {
  const raw = await fetcher(`${TURNCASH_BASE}/pricing.json?t=${Date.now()}`);
  let pricing: any;
  try {
    pricing = JSON.parse(raw);
  } catch {
    throw new TurncashReadError("turncash.in's price list couldn't be read.");
  }
  if (!pricing || typeof pricing.values !== 'object' || pricing.values === null) {
    throw new TurncashReadError("turncash.in's price list has changed format.");
  }
  const revision = Number.isFinite(Number(pricing.revision)) ? Number(pricing.revision) : null;
  const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
  const probeKey = `${revision ?? 'na'}:${hash}`;
  return { revision, hash, probeKey };
}
