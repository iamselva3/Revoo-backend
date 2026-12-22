"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.phonePriceHistoryPipeline = phonePriceHistoryPipeline;
/** Build a per-phone timeline from retained writes, without a latest-scans cutoff. */
function phonePriceHistoryPipeline(modelId, page, limit) {
    const selected = (field) => ({ $filter: { input: { $ifNull: [`$${field}`, []] }, as: 'item', cond: { $eq: ['$$item.modelId', modelId] } } });
    const snapshot = {
        turncashSitePrice: { $ifNull: ['$$change.turncashSitePrice', null] },
        dofyPrice: { $ifNull: ['$$change.dofyPrice', null] },
        cashifyPrice: { $ifNull: ['$$change.cashifyPrice', null] },
        winningSource: { $ifNull: ['$$change.highestSource', { $ifNull: ['$$change.lowestSource', '$source'] }] },
    };
    const writes = (undo) => ({
        $reduce: {
            input: { $cond: [
                    undo ? { $and: [{ $eq: ['$status', 'UNDONE'] }, { $ne: [{ $ifNull: ['$undone.at', null] }, null] }] } : { $in: ['$status', ['APPLIED', 'UNDONE']] },
                    { $filter: { input: '$applied.models', as: 'model', cond: undo ? { $not: [{ $in: ['$$model.modelName', { $ifNull: ['$undone.skipped.modelName', []] }] }] } : true } }, [],
                ] },
            initialValue: [],
            in: { $let: { vars: { model: '$$this' }, in: { $concatArrays: ['$$value', {
                                $map: {
                                    input: { $cond: [{ $gt: [{ $size: { $ifNull: ['$$model.variants', []] } }, 0] }, '$$model.variants', [{ variantId: null, capacity: 'Base', priceBefore: '$$model.basePriceBefore', priceAfter: '$$model.basePriceAfter' }]] },
                                    as: 'variant',
                                    in: { $let: { vars: { change: { $arrayElemAt: [{ $filter: { input: '$changes', as: 'change', cond: { $eq: ['$$change.variantId', '$$variant.variantId'] } } }, 0] } }, in: {
                                                action: undo ? 'UNDONE' : 'APPLIED',
                                                date: undo ? '$undone.at' : { $ifNull: ['$applied.at', '$scannedAt'] },
                                                modelId: { $toString: '$$model.modelId' }, variantId: { $toString: '$$variant.variantId' },
                                                modelName: '$$model.modelName', brandName: { $ifNull: ['$$change.brandName', ''] }, variant: '$$variant.capacity',
                                                priceBefore: undo ? '$$variant.priceAfter' : '$$variant.priceBefore', priceAfter: undo ? '$$variant.priceBefore' : '$$variant.priceAfter',
                                                updatedBy: { $ifNull: [undo ? '$undone.by.name' : '$applied.by.name', { $ifNull: ['$scannedBy.name', 'Admin'] }] },
                                                ...snapshot,
                                            } } },
                                },
                            }] } } },
        },
    });
    const addedModels = {
        $reduce: { input: '$autoAddedModels', initialValue: [], in: { $let: { vars: { model: '$$this' }, in: { $concatArrays: ['$$value', {
                                $map: {
                                    input: { $cond: [{ $gt: [{ $size: { $ifNull: ['$$model.variants', []] } }, 0] }, '$$model.variants', [{ variant: 'Base', price: '$$model.basePrice' }]] }, as: 'variant',
                                    in: { action: 'AUTO_ADDED_MODEL', date: '$scannedAt', modelId: { $toString: '$$model.modelId' }, modelName: '$$model.modelName', brandName: '$$model.brandName', variant: '$$variant.variant', priceBefore: null, priceAfter: '$$variant.price', winningSource: { $ifNull: ['$$model.source', '$source'] }, updatedBy: { $ifNull: ['$scannedBy.name', 'Auto-Sync'] } },
                                },
                            }] } } } },
    };
    const addedVariants = { $map: { input: '$autoAddedVariants', as: 'variant', in: { action: 'AUTO_ADDED_VARIANT', date: '$scannedAt', modelId: { $toString: '$$variant.modelId' }, variantId: { $toString: '$$variant.variantId' }, modelName: '$$variant.modelName', brandName: '$$variant.brandName', variant: '$$variant.variant', priceBefore: null, priceAfter: '$$variant.price', winningSource: { $ifNull: ['$$variant.source', '$source'] }, updatedBy: { $ifNull: ['$scannedBy.name', 'Auto-Sync'] } } } };
    return [
        { $match: { $or: [{ 'applied.models.modelId': modelId }, { 'autoAddedModels.modelId': modelId }, { 'autoAddedVariants.modelId': modelId }] } },
        { $project: { source: 1, status: 1, scannedAt: 1, scannedBy: 1, undone: 1, changes: selected('changes'), applied: { at: '$applied.at', by: '$applied.by', models: selected('applied.models') }, autoAddedModels: selected('autoAddedModels'), autoAddedVariants: selected('autoAddedVariants') } },
        { $project: { syncId: { $toString: '$_id' }, source: 1, scannedAt: 1, events: { $concatArrays: [writes(false), writes(true), addedModels, addedVariants] } } },
        { $unwind: '$events' },
        { $match: { $expr: { $ne: ['$events.priceBefore', '$events.priceAfter'] } } },
        { $replaceRoot: { newRoot: { $mergeObjects: ['$events', { syncId: '$syncId', source: '$source', scannedAt: '$scannedAt' }] } } },
        { $sort: { date: -1, syncId: -1, action: 1, variant: 1 } },
        { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'count' }] } },
    ];
}
//# sourceMappingURL=phonePriceHistory.js.map