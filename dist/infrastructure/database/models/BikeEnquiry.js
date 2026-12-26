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
exports.BikeEnquiryModel = void 0;
const mongoose_1 = __importStar(require("mongoose"));
const BikeEnquirySchema = new mongoose_1.Schema({
    enquiryNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
    brandId: { type: mongoose_1.Schema.Types.ObjectId, ref: 'BikeBrand', required: true, index: true },
    brandName: { type: String, required: true, trim: true },
    modelId: { type: mongoose_1.Schema.Types.ObjectId, ref: 'BikeModel', required: true, index: true },
    modelName: { type: String, required: true, trim: true },
    purchasedDate: { type: String, required: true, trim: true },
    ownersCount: { type: String, required: true, trim: true },
    vehicleNumber: { type: String, required: true, uppercase: true, trim: true },
    rcNumber: { type: String, uppercase: true, trim: true },
    insuranceDetails: { type: String, trim: true },
    kilometersDriven: { type: String, trim: true },
    notes: { type: String, trim: true },
    customerName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true, index: true },
    email: { type: String, lowercase: true, trim: true },
    city: { type: String, required: true, trim: true },
    pincode: { type: String, trim: true },
    status: {
        type: String,
        enum: ['NEW', 'CONTACTED', 'QUOTED', 'BOUGHT', 'CLOSED'],
        default: 'NEW',
        index: true,
    },
    quotedPrice: { type: Number, min: 0 },
    adminNotes: { type: String, trim: true },
}, { timestamps: true });
BikeEnquirySchema.index({ createdAt: -1, status: 1 });
exports.BikeEnquiryModel = mongoose_1.default.model('BikeEnquiry', BikeEnquirySchema);
//# sourceMappingURL=BikeEnquiry.js.map