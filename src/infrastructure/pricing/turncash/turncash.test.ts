/**
 * Turncash price check: reading turncash.in the way their site builds its prices, and pairing their
 * phones and variants with ours.
 */
import { readTurncashPrices, TurncashReadError, TURNCASH_BASE, Fetcher } from './turncashSource.js';
import { readDofyPrices, DOFY_BASE } from '../competitors/dofySource.js';
import { readCashifyPrices, CASHIFY_BASE } from '../competitors/cashifySource.js';
import { matchTurncash, normalizeName, parseCapacity } from './turncashMatch.js';

// ---- A small copy of turncash.in (5 brands x 100 filler phones, plus the phones under test) ----
const FILLER_BRANDS = ['realme', 'vivo', 'oppo', 'samsung', 'apple'];
const row = (brandSlug: string, brand: string, model: string, variant: string, max: number, photo = '/phones/x.webp') =>
  JSON.stringify({ brand, brandSlug, series: 'S', model, variant, max, hot: false, tier: 'High', os: 'Android', panel: 'AmoLED', photo });

interface Site {
  rows: string[];
  pricing: any;
  pages: Record<string, Array<{ name: string; href: string }>>;
}

const baseSite = (): Site => {
  const rows: string[] = [];
  const pages: Site['pages'] = {};
  for (const slug of FILLER_BRANDS) {
    pages[slug] = [];
    for (let i = 1; i <= 100; i++) {
      const model = `${slug} Filler ${i}`;
      rows.push(row(slug, slug, model, '8 GB / 128 GB', 10000 + i));
      pages[slug].push({ name: model, href: `/sell/phone/${slug}/filler-${i}/` });
    }
  }
  // Under test
  rows.push(row('vivo', 'Vivo', 'Vivo S2 FE', '6 GB / 128 GB', 25000));
  rows.push(row('vivo', 'Vivo', 'Vivo S2 FE', '8 GB / 128 GB', 27000));
  rows.push(row('vivo', 'Vivo', 'Vivo Pad 3', '8 GB / 256 GB', 20000, '/models/pad.webp')); // a tablet
  rows.push(row('oppo', 'Oppo', 'Oppo F11 Pro Avenger Edition', '6 GB / 128 GB', 4000));
  rows.push(row('apple', 'Apple', 'Apple iPhone 15', '128 GB', 40000));
  pages.vivo.push({ name: 'Vivo S2 FE', href: '/sell/phone/vivo/s2-fe/' }, { name: 'Vivo X300 &amp; Co', href: '/sell/phone/vivo/x300/' });
  pages.oppo.push({ name: 'Oppo F11 Pro Avenger Edition', href: '/sell/phone/oppo/f11-pro-avenger/' });
  pages.apple.push({ name: 'Apple iPhone 15', href: '/sell/phone/apple/iphone-15/' });
  return {
    rows,
    pages,
    pricing: {
      revision: 289,
      additions: { 'phone|vivo|Vivo X300 & Co|12 GB / 256 GB': { brand: 'Vivo', brandSlug: 'vivo', model: 'Vivo X300 & Co', max: 50000 } },
      values: {
        'phone|vivo|Vivo S2 FE|6 GB / 128 GB': { max: 22500 }, // current price wins
        'phone|vivo|Vivo S2 FE|8 GB / 128 GB': { tier: 'High' }, // label only: price stays 27000
        'phone|oppo|Oppo F11 Pro Avenger Edition|6 GB / 128 GB': { displayForSale: false },
        'earbuds|apple|Airpods 5|': { max: 7450 },
      },
    },
  };
};

const fetcherFor = (site: Site): Fetcher & { calls: string[] } => {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const path = url.replace(TURNCASH_BASE, '');
    if (path === '/sell/phone/') {
      return `<meta name="tc-app" content="/assets/sell-ABC.js">${Object.keys(site.pages).map((s) => `<a href="/sell/phone/${s}/">${s}</a>`).join('')}`;
    }
    if (path === '/assets/sell-ABC.js') return 'import("./shared-X.js");const a=import("./sellFlow-Q1w2.js");';
    if (path === '/assets/sellFlow-Q1w2.js') return `var B={"brands":[{"name":"Vivo","slug":"vivo"}],"models":[${site.rows.join(',')}]};`;
    if (path.startsWith('/pricing.json')) return JSON.stringify(site.pricing);
    const brand = path.match(/^\/sell\/phone\/([a-z-]+)\/$/)?.[1];
    if (brand && site.pages[brand]) {
      return site.pages[brand]
        .map((c) => `<a class="sell-card sell-card-model" href="${c.href}"><span class="sell-card-art"><img src="x"></span><span class="sell-card-name">${c.name}</span><span class="sell-card-price">Up to <b>₹1</b></span></a>`)
        .join('');
    }
    throw new TurncashReadError(`404 ${path}`);
  }) as Fetcher & { calls: string[] };
  f.calls = calls;
  return f;
};

describe('Reading turncash.in', () => {
  test("prices are built the way turncash's site builds them", async () => {
    const fetcher = fetcherFor(baseSite());
    const snap = await readTurncashPrices(fetcher);
    const phone = (name: string) => snap.phones.find((p) => p.model === name);

    expect(snap.revision).toBe(289);
    expect(snap.catalogue).toBe('sellFlow-Q1w2.js');
    // pricing.json "values" win; an entry that only changes a label keeps the catalogue price
    expect(phone('Vivo S2 FE')?.variants).toEqual([
      { variant: '6 GB / 128 GB', price: 22500 },
      { variant: '8 GB / 128 GB', price: 27000 },
    ]);
    expect(phone('Vivo S2 FE')?.brandName).toBe('Vivo');
    expect(phone('Vivo S2 FE')?.url).toBe(`${TURNCASH_BASE}/sell/phone/vivo/s2-fe/`);
    // "additions" add phones; names on their pages are HTML-decoded
    expect(phone('Vivo X300 & Co')?.variants).toEqual([{ variant: '12 GB / 256 GB', price: 50000 }]);
    expect(phone('Vivo X300 & Co')?.url).toContain('/vivo/x300/');
    // hidden on their site; tablets and earbuds are not phones
    expect(phone('Oppo F11 Pro Avenger Edition')).toBeUndefined();
    expect(snap.hidden).toEqual(['Oppo F11 Pro Avenger Edition · 6 GB / 128 GB']);
    expect(phone('Vivo Pad 3')).toBeUndefined();
    expect(snap.phones.some((p) => /airpods/i.test(p.model))).toBe(false);
    expect(snap.brandPages).toBe(5);
    expect(snap.modelsOnPages).toBe(504);
    // always the current price list, never a cached copy
    expect(fetcher.calls.find((u) => u.includes('/pricing.json'))).toMatch(/pricing\.json\?t=\d+/);
  });

  test('a phone on their pages that is missing from their data stops the scan', async () => {
    const site = baseSite();
    site.pages.vivo.push({ name: 'Vivo Mystery 5G', href: '/sell/phone/vivo/mystery/' });
    await expect(readTurncashPrices(fetcherFor(site))).rejects.toThrow(/Vivo Mystery 5G/);
  });

  test('a changed site is refused instead of read wrongly', async () => {
    const noScript = fetcherFor(baseSite());
    const broken: Fetcher = async (url) => (url.endsWith('/sell/phone/') ? '<html>new design</html>' : noScript(url));
    await expect(readTurncashPrices(broken)).rejects.toBeInstanceOf(TurncashReadError);

    const tiny = baseSite();
    tiny.rows = tiny.rows.slice(0, 50);
    await expect(readTurncashPrices(fetcherFor(tiny))).rejects.toThrow(/incomplete/);

    const badJson = fetcherFor(baseSite());
    await expect(readTurncashPrices(async (url) => (url.includes('pricing.json') ? '<html>' : badJson(url)))).rejects.toThrow(/price list/);
  });
});

describe('Pairing their phones with ours', () => {
  const brands = [
    { _id: 'b-google', name: 'Google', slug: 'google' },
    { _id: 'b-google-pixel', name: 'Google Pixel', slug: 'google-pixel' }, // old, empty brand
    { _id: 'b-oppo', name: 'Oppo', slug: 'oppo' },
    { _id: 'b-xiaomi', name: 'Xiaomi', slug: 'xiaomi' },
    { _id: 'b-tecno', name: 'Tecno', slug: 'tecno' },
    { _id: 'b-apple', name: 'Apple', slug: 'apple' },
  ];
  const phone = (id: string, brandId: string, name: string, basePrice: number, variants: Array<[string, number]>) => ({
    _id: id,
    brandId,
    name,
    basePrice,
    variants: variants.map(([capacity, priceModifier], i) => ({ _id: `${id}-v${i}`, capacity, priceModifier })),
  });
  const tc = (brandSlug: string, model: string, variants: Array<[string, number]>) => ({
    brandSlug,
    brandName: brandSlug,
    model,
    url: `${TURNCASH_BASE}/x/`,
    variants: variants.map(([variant, price]) => ({ variant, price })),
  });

  test('names spelled differently still pair, one phone to one phone', () => {
    const ours = [
      phone('pixel', 'b-google', 'Google Pixel 9', 30000, [['12GB / 256GB', 0]]),
      phone('reno', 'b-oppo', 'Oppo Reno15 5G', 25000, [['8GB / 256GB', 0]]),
      phone('mi14', 'b-xiaomi', 'Xiaomi 14', 30000, [['12GB / 512GB', 0]]),
      phone('popx', 'b-tecno', 'Tecno Pova X 5G', 8000, [['4GB / 128GB', 0]]),
      phone('a1', 'b-oppo', 'Oppo A5 5G', 9000, [['6GB / 128GB', 0]]),
      phone('a2', 'b-oppo', 'Oppo A5 4G', 8000, [['6GB / 128GB', 0]]),
    ];
    const theirs = [
      tc('google-pixel', 'Google Pixel 9', [['12 GB / 256 GB', 31000]]),
      tc('oppo', 'Oppo Reno 15 5G', [['8 GB / 256 GB', 32150]]),
      tc('xiaomi', 'Xiaomi Mi 14', [['12 GB / 512 GB', 33000]]),
      tc('tecno', 'Tecno Pop X 5G', [['4 GB / 128 GB', 8500]]),
      tc('oppo', 'Oppo A5', [['6 GB / 128 GB', 9500]]), // fits both "A5 5G" and "A5 4G": not paired
    ];
    const r = matchTurncash(theirs, brands, ours);
    const pair = (id: string) => r.pairs.find((p) => p.modelId === id);
    expect(pair('pixel')).toMatchObject({ ourPrice: 30000, turncashPrice: 31000, brandName: 'Google' });
    expect(pair('reno')).toMatchObject({ turncashModel: 'Oppo Reno 15 5G', turncashPrice: 32150 });
    expect(pair('mi14')).toMatchObject({ turncashModel: 'Xiaomi Mi 14' });
    expect(pair('popx')).toMatchObject({ turncashModel: 'Tecno Pop X 5G' });
    expect(pair('a1')).toBeUndefined();
    expect(pair('a2')).toBeUndefined();
    expect(r.turncashOnlyModels.map((m) => m.model)).toEqual(['Oppo A5']);
    expect(r.ourModelsNotOnTurncash.map((m) => m.modelName).sort()).toEqual(['Oppo A5 4G', 'Oppo A5 5G']);
    expect(r.nameDifferences).toEqual(
      expect.arrayContaining([
        { ours: 'Tecno Pova X 5G', turncash: 'Tecno Pop X 5G' },
        { ours: 'Oppo Reno15 5G', turncash: 'Oppo Reno 15 5G' },
        { ours: 'Xiaomi 14', turncash: 'Xiaomi Mi 14' },
      ])
    );
  });

  test('variants: same RAM and storage; storage-only prices cover every RAM option', () => {
    const ours = [
      phone('ip', 'b-apple', 'iPhone 15', 40000, [['128GB', 0], ['256GB', 5000], ['6GB / 512GB', 9000]]),
      phone('reno', 'b-oppo', 'Oppo Reno 12', 20000, [['8GB / 256GB', 0], ['12GB / 256GB', 1000], ['12GB / 512GB', 3000], ['16GB / 1TB', 6000]]),
    ];
    const theirs = [
      tc('apple', 'Apple iPhone 15', [['128 GB', 41000], ['256 GB', 46000], ['512 GB', 52000], ['1 TB', 60000]]),
      tc('oppo', 'Oppo Reno 12', [['8 GB / 256 GB', 20000], ['12 GB / 256 GB', 22000], ['12 GB / 512 GB', 23000]]),
    ];
    const r = matchTurncash(theirs, brands, ours);
    const price = (variant: string) => r.pairs.find((p) => p.variant === variant)?.turncashPrice;
    expect(price('128GB')).toBe(41000);
    expect(price('256GB')).toBe(46000);
    expect(price('6GB / 512GB')).toBe(52000); // Turncash prices iPhones by storage only
    expect(price('8GB / 256GB')).toBe(20000);
    expect(price('12GB / 256GB')).toBe(22000);
    expect(r.pairs.find((p) => p.variant === '12GB / 256GB')?.ourPrice).toBe(21000);
    expect(r.ourVariantsNotOnTurncash.map((v) => v.variant)).toEqual(['16GB / 1TB']);
    expect(r.turncashOnlyVariants.map((v) => v.variant)).toEqual(['1 TB']);
  });

  test('names and sizes are read the same way on both sides', () => {
    expect(normalizeName('Samsung Galaxy S26+', ['samsung'])).toBe('galaxy s26 plus');
    expect(normalizeName('Apple iPhone 15 Pro Max', ['apple'])).toBe('iphone 15 pro max');
    expect(normalizeName('Moto G 5G', ['motorola'])).toBe('moto g5g');
    expect(parseCapacity('8 GB / 128 GB')).toEqual({ ram: '8GB', storage: '128GB' });
    expect(parseCapacity('12GB / 1TB')).toEqual({ ram: '12GB', storage: '1TB' });
    expect(parseCapacity('128 GB')).toEqual({ ram: null, storage: '128GB' });
    expect(parseCapacity('12 / 256gb')).toEqual({ ram: '12GB', storage: '256GB' });
    expect(parseCapacity('/ 256gb')).toEqual({ ram: null, storage: '256GB' });
    expect(parseCapacity('Standard')).toBeNull();
  });
});

describe('Competitor price readers (Dofy & Cashify)', () => {
  test('readDofyPrices extracts model variants and MaximumValue from __NEXT_DATA__', async () => {
    const mockNext = (props: any) =>
      `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: props } })}</script></html>`;

    const fetcher: Fetcher = async (url) => {
      if (url === `${DOFY_BASE}/in-en/india/sell-old-phone/apple`) {
        return mockNext({
          selectBrand: { Name: 'Apple', DisplayName: 'Apple' },
          selectModel: [{ Name: 'Apple iPhone 11', Slug: 'apple-iphone-11' }],
        });
      }
      if (url === `${DOFY_BASE}/in-en/india/sell-old-phone/apple/apple-iphone-11`) {
        return mockNext({
          selectVariant: [
            { BrandMasterName: 'Apple', SeriesModelName: 'Apple iPhone 11', Name: '64 GB', MaximumValue: 11230, DisplayInList: true },
            { BrandMasterName: 'Apple', SeriesModelName: 'Apple iPhone 11', Name: '128 GB', MaximumValue: 12090, DisplayInList: true },
          ],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const snap = await readDofyPrices('apple', fetcher);
    expect(snap.brandPages).toBe(1);
    expect(snap.phones).toHaveLength(1);
    expect(snap.phones[0]).toMatchObject({
      brandSlug: 'apple',
      brandName: 'Apple',
      model: 'iPhone 11',
      variants: [
        { variant: '64GB', price: 11230 },
        { variant: '128GB', price: 12090 },
      ],
    });
  });

  test('readCashifyPrices extracts brand models and variant itemProp prices while ignoring footer cross-links', async () => {
    const fetcher: Fetcher = async (url) => {
      if (url === `${CASHIFY_BASE}/sell-old-mobile-phone/sell-apple`) {
        return `
          <a href="/sell-old-mobile-phone/used-apple-iphone-11">iPhone 11</a>
          <a href="/sell-old-mobile-phone/used-samsung-galaxy-note-20">Note 20</a>
        `;
      }
      if (url === `${CASHIFY_BASE}/sell-old-mobile-phone/used-apple-iphone-11`) {
        return `
          <h1>Sell Old Apple iPhone 11</h1>
          <a href="/sell-old-mobile-phone/used-apple-iphone-11-4-gb-64-gb">64 GB</a>
          <a href="/sell-old-mobile-phone/used-apple-iphone-11-4-gb-128-gb">128 GB</a>
        `;
      }
      if (url === `${CASHIFY_BASE}/sell-old-mobile-phone/used-apple-iphone-11-4-gb-64-gb`) {
        return `<span itemProp="price">12680</span>`;
      }
      if (url === `${CASHIFY_BASE}/sell-old-mobile-phone/used-apple-iphone-11-4-gb-128-gb`) {
        return `<span itemProp="price">13910</span>`;
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const snap = await readCashifyPrices('apple', fetcher);
    expect(snap.brandPages).toBe(1);
    expect(snap.phones).toHaveLength(1);
    expect(snap.phones[0]).toMatchObject({
      brandSlug: 'apple',
      brandName: 'Apple',
      model: 'iPhone 11',
      variants: [
        { variant: '4GB / 64GB', price: 12680 },
        { variant: '4GB / 128GB', price: 13910 },
      ],
    });
  });
});
