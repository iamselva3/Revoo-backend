import mongoose, { Schema, Document, Types } from 'mongoose';
import { RequestStatus } from '../../../shared/types.js';

export interface IBuybackRequestDocument extends Document {
  requestNumber: string; // e.g. "REV-2026-1001"
  userId?: Types.ObjectId;
  customerDetails: {
    fullName: string;
    phone: string;
    /** A second number to call when the main one doesn't answer (optional; asked on the website) */
    alternatePhone?: string;
    email?: string;
  };
  deviceDetails: {
    brandId: Types.ObjectId;
    brandName: string;
    modelId: Types.ObjectId;
    modelName: string;
    variantId?: Types.ObjectId;
    storageCapacity: string;
    imeiOrSerial?: string;
  };
  declaredCondition: {
    displayCondition: string;
    bodyCondition: string;
    batteryHealth: string;
    functionalFaults: {
      frontCameraFaulty: boolean;
      backCameraFaulty: boolean;
      faceIdOrFingerprintFaulty: boolean;
      speakerOrMicFaulty: boolean;
      chargingPortFaulty: boolean;
      wirelessOrBluetoothFaulty: boolean;
    };
    hasOriginalBox: boolean;
    hasOriginalCharger: boolean;
    additionalNotes?: string;
  };
  indicativeEstimate: {
    basePrice: number;
    storageAdjustment: number;
    totalDeductions: number;
    totalBonuses: number;
    estimatedAmount: number;
    pricingRuleVersion: number;
    breakdown: Array<{
      component: string;
      description: string;
      adjustment: number;
    }>;
  };
  photoUrls: string[];
  pickupAddress: {
    street: string;
    area?: string;
    city: string;
    state: string;
    pincode: string;
    landmark?: string;
    preferredSlot?: string;
  };
  scheduledPickupDate?: string;
  preferredTimeWindow?: string;
  isReviewerDemo?: boolean;
  /** How the customer wants to be paid at handover (captured on the booking form). */
  payoutDetails?: {
    method: 'UPI' | 'BANK_TRANSFER' | 'INSTANT_CASH';
    upiId?: string;
    accountNumber?: string;
    ifscCode?: string;
    bankName?: string;
  };
  status: RequestStatus;
  timeline: Array<{
    status: RequestStatus;
    timestamp: Date;
    note?: string;
    updatedBy?: string;
  }>;
  assignedCollector?: {
    staffId?: Types.ObjectId;
    staffName?: string;
    scheduledDate?: Date;
    timeSlot?: string;
  };
  /** Latest check by a pickup partner at the door (partner app); every check is in DoorstepCheck. */
  doorstepCheck?: {
    checkId: Types.ObjectId;
    partnerName: string;
    quotedAmount: number;
    finalAmount: number;
    difference: number;
    outcome: 'AGREED' | 'DECLINED' | 'NOT_BUYABLE';
    checkedAt: Date;
  };
  activeOfferId?: Types.ObjectId;
  inspectionId?: Types.ObjectId;
  paymentId?: Types.ObjectId;
  returnId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const BuybackRequestSchema = new Schema<IBuybackRequestDocument>(
  {
    requestNumber: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: false, index: true },
    customerDetails: {
      fullName: { type: String, required: true },
      phone: { type: String, required: true },
      alternatePhone: { type: String, trim: true },
      email: { type: String },
    },
    deviceDetails: {
      brandId: { type: Schema.Types.ObjectId, ref: 'Brand', required: true },
      brandName: { type: String, required: true },
      modelId: { type: Schema.Types.ObjectId, ref: 'SmartphoneModel', required: true },
      modelName: { type: String, required: true },
      variantId: { type: Schema.Types.ObjectId, ref: 'StorageVariant' },
      storageCapacity: { type: String, required: true },
      imeiOrSerial: { type: String },
    },
    declaredCondition: {
      // Legacy fields
      displayCondition: { type: String, required: false },
      bodyCondition: { type: String, required: false },
      batteryHealth: { type: String, required: false },
      functionalFaults: {
        frontCameraFaulty: { type: Boolean, default: false },
        backCameraFaulty: { type: Boolean, default: false },
        faceIdOrFingerprintFaulty: { type: Boolean, default: false },
        speakerOrMicFaulty: { type: Boolean, default: false },
        chargingPortFaulty: { type: Boolean, default: false },
        wirelessOrBluetoothFaulty: { type: Boolean, default: false },
      },

      // DOFY Condition Assessment fields
      basicQuestions: {
        isPhoneWorking: { type: Boolean, default: true },
        isTouchscreenWorking: { type: Boolean, default: true },
        isDisplayOriginal: { type: Boolean, default: true },
        hasValidWarranty: { type: Boolean, default: false },
      },
      screenDisplayCondition: { type: String },
      touchGlassCondition: { type: String },
      backPanelCondition: { type: String },
      sidePanelCondition: { type: String },
      hasValidBill: { type: Boolean },
      deviceAge: { type: String },
      hardwareFaults: {
        volumeButtonNotWorking: { type: Boolean, default: false },
        wifiOrBluetoothNotWorking: { type: Boolean, default: false },
        chargingPortNotWorking: { type: Boolean, default: false },
        proximitySensorNotWorking: { type: Boolean, default: false },
        powerButtonNotWorking: { type: Boolean, default: false },
        earSpeakerNotWorking: { type: Boolean, default: false },
        vibratorNotWorking: { type: Boolean, default: false },
        batteryHealthBelow83: { type: Boolean, default: false },
        frontCameraNotWorking: { type: Boolean, default: false },
        backCameraNotWorking: { type: Boolean, default: false },
        cameraGlassBroken: { type: Boolean, default: false },
        networkProblem: { type: Boolean, default: false },
        microphoneNotWorking: { type: Boolean, default: false },
        biometricsNotWorking: { type: Boolean, default: false },
      },
      // Human-readable answers shown back to the customer and the inspection team
      summary: [
        {
          _id: false,
          title: { type: String },
          items: [{ type: String }],
        },
      ],
      hasOriginalBox: { type: Boolean, default: false },
      hasOriginalCharger: { type: Boolean, default: false },
      additionalNotes: { type: String },
    },
    indicativeEstimate: {
      basePrice: { type: Number, required: true },
      storageAdjustment: { type: Number, default: 0 },
      totalDeductions: { type: Number, default: 0 },
      totalBonuses: { type: Number, default: 0 },
      estimatedAmount: { type: Number, required: true },
      pricingRuleVersion: { type: Number, required: true },
      breakdown: [
        {
          component: { type: String },
          description: { type: String },
          adjustment: { type: Number },
        },
      ],
    },
    photoUrls: [{ type: String }],
    pickupAddress: {
      street: { type: String, required: true },
      area: { type: String },
      city: { type: String, required: true },
      state: { type: String, required: true },
      pincode: { type: String, required: true },
      landmark: { type: String },
      preferredSlot: { type: String },
    },
    scheduledPickupDate: { type: String },
    preferredTimeWindow: { type: String },
    isReviewerDemo: { type: Boolean, default: false, index: true },
    payoutDetails: {
      method: { type: String, enum: ['UPI', 'BANK_TRANSFER', 'INSTANT_CASH'] },
      upiId: { type: String, trim: true },
      accountNumber: { type: String, trim: true },
      ifscCode: { type: String, trim: true, uppercase: true },
      bankName: { type: String, trim: true },
    },
    status: {
      type: String,
      enum: Object.values(RequestStatus),
      default: RequestStatus.SUBMITTED,
      index: true,
    },
    timeline: [
      {
        status: { type: String, enum: Object.values(RequestStatus), required: true },
        timestamp: { type: Date, default: Date.now },
        note: { type: String },
        updatedBy: { type: String },
      },
    ],
    assignedCollector: {
      staffId: { type: Schema.Types.ObjectId, ref: 'AdminUser' },
      staffName: { type: String },
      scheduledDate: { type: Date },
      timeSlot: { type: String },
    },
    doorstepCheck: {
      type: {
        _id: false,
        checkId: { type: Schema.Types.ObjectId, ref: 'DoorstepCheck' },
        partnerName: { type: String },
        quotedAmount: { type: Number },
        finalAmount: { type: Number },
        difference: { type: Number },
        outcome: { type: String, enum: ['AGREED', 'DECLINED', 'NOT_BUYABLE'] },
        checkedAt: { type: Date },
      },
      default: undefined,
    },
    activeOfferId: { type: Schema.Types.ObjectId, ref: 'FinalOffer' },
    inspectionId: { type: Schema.Types.ObjectId, ref: 'Inspection' },
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
    returnId: { type: Schema.Types.ObjectId, ref: 'DeviceReturn' },
  },
  { timestamps: true }
);

BuybackRequestSchema.index({ userId: 1, createdAt: -1 });
BuybackRequestSchema.index({ createdAt: -1 });
BuybackRequestSchema.index({ status: 1, createdAt: -1 });

export const BuybackRequestModel = mongoose.model<IBuybackRequestDocument>('BuybackRequest', BuybackRequestSchema);

