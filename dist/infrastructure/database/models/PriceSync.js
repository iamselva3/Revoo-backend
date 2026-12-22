"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.PriceSyncModel = void 0;
const mongoose_1 = __importStar(require("mongoose"));
const ActorSchema = new mongoose_1.Schema({ adminId: String, name: String }, { _id: false });
const PriceSyncSchema = new mongoose_1.Schema({
    source: { type: String, enum: ['TURNCASH', 'DOFY', 'CASHIFY', 'LOWEST_ALL', 'HIGHEST_ALL', 'EXTRA_ALL'], default: 'TURNCASH', index: true },
    status: { type: String, enum: ['SCANNED', 'APPLYING', 'APPLIED', 'UNDOING', 'UNDONE'], default: 'SCANNED', index: true },
    scannedAt: { type: Date, required: true, index: true },
    scannedBy: ActorSchema,
    turncash: {
        revision: { type: Number, default: null },
        catalogue: String,
        brandPages: Number,
        modelsOnPages: Number,
        phones: Number,
        variants: Number,
        hidden: [String],
        noPrice: [String],
    },
    summary: {
        compared: Number,
        same: Number,
        different: Number,
        turncashHigher: Number,
        turncashLower: Number,
        turncashOnlyModels: Number,
        turncashOnlyVariants: Number,
        ourModelsNotOnTurncash: Number,
        ourVariantsNotOnTurncash: Number,
    },
    changes: [
        new mongoose_1.Schema({
            modelId: { type: mongoose_1.Schema.Types.ObjectId, ref: 'SmartphoneModel' },
            variantId: { type: mongoose_1.Schema.Types.ObjectId, ref: 'StorageVariant' },
            brandName: String,
            modelName: String,
            variant: String,
            ourPrice: Number,
            turncashPrice: Number,
            turncashModel: String,
            turncashVariant: String,
            url: String,
            turncashSitePrice: Number,
            dofyPrice: Number,
            cashifyPrice: Number,
            lowestSource: String,
            highestSource: String,
        }, { _id: false }),
    ],
    turncashOnlyModels: [
        new mongoose_1.Schema({ brandName: String, model: String, url: String, variants: [new mongoose_1.Schema({ variant: String, price: Number }, { _id: false })] }, { _id: false }),
    ],
    turncashOnlyVariants: [
        new mongoose_1.Schema({ modelId: mongoose_1.Schema.Types.ObjectId, brandName: String, modelName: String, variant: String, price: Number, url: String }, { _id: false }),
    ],
    autoAddedModels: [
        new mongoose_1.Schema({
            modelId: mongoose_1.Schema.Types.ObjectId,
            brandName: String,
            modelName: String,
            basePrice: Number,
            imageUrl: String,
            source: String,
            variants: [new mongoose_1.Schema({ variant: String, price: Number }, { _id: false })],
        }, { _id: false }),
    ],
    autoAddedVariants: [
        new mongoose_1.Schema({
            modelId: mongoose_1.Schema.Types.ObjectId,
            variantId: mongoose_1.Schema.Types.ObjectId,
            brandName: String,
            modelName: String,
            variant: String,
            price: Number,
            source: String,
        }, { _id: false }),
    ],
    ourModelsNotOnTurncash: [new mongoose_1.Schema({ modelId: mongoose_1.Schema.Types.ObjectId, brandName: String, modelName: String }, { _id: false })],
    ourVariantsNotOnTurncash: [
        new mongoose_1.Schema({ modelId: mongoose_1.Schema.Types.ObjectId, variantId: mongoose_1.Schema.Types.ObjectId, brandName: String, modelName: String, variant: String }, { _id: false }),
    ],
    nameDifferences: [new mongoose_1.Schema({ ours: String, turncash: String }, { _id: false })],
    applied: {
        type: new mongoose_1.Schema({
            at: Date,
            by: ActorSchema,
            count: Number,
            skipped: [new mongoose_1.Schema({ variantId: mongoose_1.Schema.Types.ObjectId, modelName: String, variant: String, reason: String }, { _id: false })],
            models: [
                new mongoose_1.Schema({
                    modelId: mongoose_1.Schema.Types.ObjectId,
                    modelName: String,
                    basePriceBefore: Number,
                    basePriceAfter: Number,
                    variants: [
                        new mongoose_1.Schema({
                            variantId: mongoose_1.Schema.Types.ObjectId,
                            capacity: String,
                            modifierBefore: Number,
                            modifierAfter: Number,
                            priceBefore: Number,
                            priceAfter: Number,
                        }, { _id: false }),
                    ],
                }, { _id: false }),
            ],
        }, { _id: false }),
        default: undefined,
    },
    undone: {
        type: new mongoose_1.Schema({ at: Date, by: ActorSchema, restored: Number, skipped: [new mongoose_1.Schema({ modelName: String, reason: String }, { _id: false })] }, { _id: false }),
        default: undefined,
    },
}, { timestamps: true });
PriceSyncSchema.index({ 'applied.models.modelId': 1 });
PriceSyncSchema.index({ 'autoAddedModels.modelId': 1 });
PriceSyncSchema.index({ 'autoAddedVariants.modelId': 1 });
exports.PriceSyncModel = mongoose_1.default.model('PriceSync', PriceSyncSchema);
//# sourceMappingURL=PriceSync.js.map