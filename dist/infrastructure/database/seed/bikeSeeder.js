"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runBikeCatalogSeedIfNeeded = runBikeCatalogSeedIfNeeded;
const BikeBrand_js_1 = require("../models/BikeBrand.js");
const BikeModel_js_1 = require("../models/BikeModel.js");
const BIKE_CATALOG = [
    {
        name: 'Royal Enfield',
        slug: 'royal-enfield',
        models: [
            'Classic 350',
            'Bullet 350',
            'Hunter 350',
            'Meteor 350',
            'Himalayan 450',
            'Scram 411',
            'Interceptor 650',
            'Continental GT 650',
            'Super Meteor 650',
            'Guerrilla 450',
            'Shotgun 650',
        ],
    },
    {
        name: 'Honda',
        slug: 'honda',
        models: [
            'Activa 6G',
            'Activa 125',
            'Shine 125',
            'SP 125',
            'Unicorn',
            'Dio',
            'Hornet 2.0',
            'CB350',
            "H'ness CB350",
            'CB350RS',
            'CB200X',
            'Livo',
        ],
    },
    {
        name: 'Bajaj',
        slug: 'bajaj',
        models: [
            'Pulsar 150',
            'Pulsar 125',
            'Pulsar NS200',
            'Pulsar N160',
            'Pulsar RS200',
            'Pulsar N250',
            'Dominar 400',
            'Dominar 250',
            'Platina 100',
            'CT 110X',
            'Avenger Street 160',
            'Chetak Electric',
        ],
    },
    {
        name: 'TVS',
        slug: 'tvs',
        models: [
            'Apache RTR 160 4V',
            'Apache RTR 160 2V',
            'Apache RTR 200 4V',
            'Apache RR 310',
            'Jupiter',
            'Jupiter 125',
            'Ntorq 125',
            'Raider 125',
            'Radeon',
            'Ronin',
            'iQube Electric',
            'Sport',
        ],
    },
    {
        name: 'Yamaha',
        slug: 'yamaha',
        models: [
            'R15 V4',
            'R15S',
            'MT-15 V2',
            'FZ-S FI V4',
            'FZ-X',
            'Fascino 125',
            'RayZR 125',
            'Aerox 155',
        ],
    },
    {
        name: 'Hero',
        slug: 'hero',
        models: [
            'Splendor Plus',
            'Super Splendor',
            'HF Deluxe',
            'Passion Plus',
            'Glamour',
            'Xtreme 125R',
            'Xtreme 160R',
            'XPulse 200 4V',
            'Karizma XMR',
            'Pleasure Plus',
            'Destini 125',
            'Vida V1 Pro',
        ],
    },
    {
        name: 'Suzuki',
        slug: 'suzuki',
        models: [
            'Access 125',
            'Burgman Street 125',
            'Avenis 125',
            'Gixxer 155',
            'Gixxer SF 155',
            'Gixxer SF 250',
            'V-Strom SX',
        ],
    },
    {
        name: 'KTM',
        slug: 'ktm',
        models: [
            'Duke 125',
            'Duke 200',
            'Duke 250',
            'Duke 390',
            'RC 200',
            'RC 390',
            'Adventure 250',
            'Adventure 390',
        ],
    },
    {
        name: 'Ola Electric',
        slug: 'ola-electric',
        models: ['S1 Pro', 'S1 Air', 'S1 X', 'S1 X Plus'],
    },
    {
        name: 'Ather',
        slug: 'ather',
        models: ['450X', '450S', '450 Apex', 'Rizta'],
    },
    {
        name: 'Jawa',
        slug: 'jawa',
        models: ['Jawa 42', 'Jawa 350', 'Jawa Perak', 'Yezdi Roadster', 'Yezdi Scrambler'],
    },
    {
        name: 'Kawasaki',
        slug: 'kawasaki',
        models: ['Ninja 300', 'Ninja 400', 'Ninja 650', 'Z650', 'Z900', 'Versys 650'],
    },
    {
        name: 'BMW Motorrad',
        slug: 'bmw-motorrad',
        models: ['G 310 R', 'G 310 RR', 'G 310 GS'],
    },
    {
        name: 'Triumph',
        slug: 'triumph',
        models: ['Speed 400', 'Scrambler 400 X'],
    },
];
const slugify = (s) => s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
async function runBikeCatalogSeedIfNeeded() {
    try {
        const existingCount = await BikeBrand_js_1.BikeBrandModel.countDocuments({});
        if (existingCount > 0)
            return;
        for (let i = 0; i < BIKE_CATALOG.length; i++) {
            const b = BIKE_CATALOG[i];
            const brand = await BikeBrand_js_1.BikeBrandModel.findOneAndUpdate({ slug: b.slug }, {
                $setOnInsert: {
                    name: b.name,
                    slug: b.slug,
                    logoUrl: `/brands/bikes/${b.slug}.svg`,
                    displayOrder: i + 1,
                    isActive: true,
                },
            }, { upsert: true, new: true });
            for (let j = 0; j < b.models.length; j++) {
                const mName = b.models[j];
                const mSlug = slugify(`${b.slug}-${mName}`);
                await BikeModel_js_1.BikeModel.updateOne({ slug: mSlug }, {
                    $setOnInsert: {
                        brandId: brand._id,
                        name: mName,
                        slug: mSlug,
                        releaseYear: 2024,
                        displayOrder: j + 1,
                        isActive: true,
                    },
                }, { upsert: true });
            }
        }
        console.log(`[BikeSeeder] Seeded ${BIKE_CATALOG.length} bike brands & popular models.`);
    }
    catch (err) {
        console.warn('[BikeSeeder] Note:', err);
    }
}
//# sourceMappingURL=bikeSeeder.js.map