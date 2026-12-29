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
exports.DeviceImageModel = void 0;
exports.bookingPhotos = bookingPhotos;
const mongoose_1 = __importStar(require("mongoose"));
const types_js_1 = require("../../../shared/types.js");
const DeviceImageSchema = new mongoose_1.Schema({
    requestId: { type: mongoose_1.Schema.Types.ObjectId, ref: 'BuybackRequest', index: true },
    imageUrl: { type: String, required: true },
    thumbnailUrl: { type: String },
    imageType: { type: String, enum: Object.values(types_js_1.DeviceImageType), default: types_js_1.DeviceImageType.CUSTOMER_FRONT },
    uploadedByRole: { type: String, enum: ['CUSTOMER', 'ADMIN', 'INSPECTOR'], required: true },
    uploadedById: { type: mongoose_1.Schema.Types.ObjectId },
    fileSizeBytes: { type: Number, required: true },
    mimeType: { type: String, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });
exports.DeviceImageModel = mongoose_1.default.model('DeviceImage', DeviceImageSchema);
/** Only accept references issued to the actor who uploaded these photos. */
async function bookingPhotos(value, ownerId, role) {
    if (value == null)
        return [];
    if (!Array.isArray(value) || value.length > 12)
        throw new types_js_1.AppError('Invalid photo list.', 400);
    // Older shipped clients sent two stock catalogue placeholders for bookings with no photos.
    const placeholders = new Set([
        'https://images.unsplash.com/photo-1592750475338-74b7b21085ab?w=600',
        'https://images.unsplash.com/photo-1510557880182-3d4d3cba35a5?w=600',
    ]);
    const urls = [...new Set(value.filter(url => !placeholders.has(url)))];
    if (urls.some(url => typeof url !== 'string' || !/^\/api\/v1\/evidence\/requests\/[a-f0-9-]{36}\.(jpg|png|avif|gif|webp)$/.test(url))) {
        throw new types_js_1.AppError('Please upload the photos again.', 400);
    }
    if (urls.length && await exports.DeviceImageModel.countDocuments({
        imageUrl: { $in: urls }, uploadedByRole: role, uploadedById: ownerId || { $exists: false },
    }) !== urls.length)
        throw new types_js_1.AppError('Photo unavailable for this booking.', 403);
    return urls;
}
//# sourceMappingURL=DeviceImage.js.map