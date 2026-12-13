import { TurncashPhone, TurncashReadError, TurncashSnapshot, TurncashVariant } from '../turncash/turncashSource.js';

export const DOFY_BASE = 'https://www.dofy.in';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT_MS = 25_000;

export type DofyFetcher = (url: string) => Promise<string>;

export const fetchDofyText: DofyFetcher = async (url) => {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/json,*/*' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err: any) {
    throw new TurncashReadError(
      `Couldn't reach dofy.in (${err?.name === 'TimeoutError' ? 'no answer in 25 seconds' : err?.message || 'network error'}).`
    );
  }
  if (!res.ok) {
    throw new TurncashReadError(`dofy.in answered ${res.status} for ${new URL(url).pathname}.`);
  }
  return res.text();
};

const mapLimit = async <T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
};

function extractNextData(html: string): Record<string, any> {
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) {
    throw new TurncashReadError("dofy.in's page layout has changed (__NEXT_DATA__ not found).");
  }
  try {
    const parsed = JSON.parse(match[1]);
    return parsed?.props?.pageProps || {};
  } catch {
    throw new TurncashReadError("dofy.in's page data could not be parsed.");
  }
}

const slugify = (s: string) =>
  String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const cleanDofyModelName = (seriesModelName: string, brandName: string) => {
  const raw = String(seriesModelName || '').trim();
  const brand = String(brandName || '').trim();
  if (!raw || !brand) return raw;
  const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return raw.replace(new RegExp(`^${escaped}\\s+`, 'i'), '').trim() || raw;
};

const normalizeVariantLabel = (name: string) =>
  String(name || '')
    .replace(/\s+/g, ' ')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/(\d+)\s*(GB|TB|MB)/gi, '$1$2')
    .trim();

export async function readDofyPrices(
  brandSlug?: string,
  fetcher: DofyFetcher = fetchDofyText
): Promise<TurncashSnapshot> {
  let brandSlugs: string[] = [];

  if (brandSlug && brandSlug.trim()) {
    brandSlugs = [brandSlug.trim().toLowerCase()];
  } else {
    const homeHtml = await fetcher(`${DOFY_BASE}/in-en/india/sell-old-phone`);
    const found = [...homeHtml.matchAll(/href="\/in-en\/india\/sell-old-phone\/([a-z0-9-]+)"/gi)].map((m) =>
      m[1].toLowerCase()
    );
    brandSlugs = [...new Set(found)];
    if (brandSlugs.length === 0) {
      throw new TurncashReadError("dofy.in's sell-phone brand list wasn't found.");
    }
  }

  const brandPages = await mapLimit(brandSlugs, 6, async (bSlug) => {
    const url = `${DOFY_BASE}/in-en/india/sell-old-phone/${bSlug}`;
    const html = await fetcher(url);
    const props = extractNextData(html);
    const models: Array<{ name: string; slug: string }> = [];
    const seen = new Set<string>();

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

    const rawBrandName =
      String(props.selectBrand?.DisplayName || props.selectBrand?.Name || bSlug)
        .replace(/-/g, ' ')
        .trim();

    return { brandSlug: bSlug, brandName: rawBrandName, models };
  });

  const modelTasks = brandPages.flatMap((bp) =>
    bp.models.map((m) => ({
      brandSlug: bp.brandSlug,
      brandName: bp.brandName,
      modelSlug: m.slug,
      fallbackModelName: m.name,
      url: `${DOFY_BASE}/in-en/india/sell-old-phone/${bp.brandSlug}/${m.slug}`,
    }))
  );

  const phones: TurncashPhone[] = [];
  const results = await mapLimit(modelTasks, 10, async (task) => {
    try {
      const html = await fetcher(task.url);
      const props = extractNextData(html);
      const selectVariant = Array.isArray(props.selectVariant) ? props.selectVariant : [];
      const variants: TurncashVariant[] = [];
      let resolvedBrand = task.brandName;
      let resolvedModel = task.fallbackModelName;

      for (const v of selectVariant) {
        if (v?.DisplayInList === false) continue;
        const price = Math.round(Number(v?.MaximumValue) || 0);
        const vName = normalizeVariantLabel(String(v?.Name || ''));
        if (!vName || price <= 0) continue;
        if (v?.BrandMasterName) resolvedBrand = String(v.BrandMasterName).trim();
        if (v?.SeriesModelName) {
          resolvedModel = cleanDofyModelName(String(v.SeriesModelName), resolvedBrand);
        }
        variants.push({ variant: vName, price });
      }

      if (variants.length === 0) return null;
      return {
        brandSlug: task.brandSlug,
        brandName: resolvedBrand,
        model: cleanDofyModelName(resolvedModel, resolvedBrand),
        url: task.url,
        variants,
      } satisfies TurncashPhone;
    } catch {
      return null;
    }
  });

  for (const r of results) {
    if (r) phones.push(r);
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
