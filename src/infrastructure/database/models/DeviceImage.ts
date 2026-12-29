import mongoose, { Schema, Document, Types } from 'mongoose';
import { AppError, DeviceImageType } from '../../../shared/types.js';

export interface IDeviceImageDocument extends Document {
  requestId?: Types.ObjectId;
  imageUrl: string;
  thumbnailUrl?: string;
  imageType: DeviceImageType;
  uploadedByRole: 'CUSTOMER' | 'ADMIN' | 'INSPECTOR';
  uploadedById?: Types.ObjectId;
  fileSizeBytes: number;
  mimeType: string;
  createdAt: Date;
}

const DeviceImageSchema = new Schema<IDeviceImageDocument>(
  {
    requestId: { type: Schema.Types.ObjectId, ref: 'BuybackRequest', index: true },
    imageUrl: { type: String, required: true },
    thumbnailUrl: { type: String },
    imageType: { type: String, enum: Object.values(DeviceImageType), default: DeviceImageType.CUSTOMER_FRONT },
    uploadedByRole: { type: String, enum: ['CUSTOMER', 'ADMIN', 'INSPECTOR'], required: true },
    uploadedById: { type: Schema.Types.ObjectId },
    fileSizeBytes: { type: Number, required: true },
    mimeType: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export const DeviceImageModel = mongoose.model<IDeviceImageDocument>('DeviceImage', DeviceImageSchema);


/** Only accept references issued to the actor who uploaded these photos. */
export async function bookingPhotos(value: unknown, ownerId: string | undefined, role: 'CUSTOMER' | 'INSPECTOR') {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 12) throw new AppError('Invalid photo list.', 400);
  // Older shipped clients sent two stock catalogue placeholders for bookings with no photos.
  const placeholders = new Set([
    'https://images.unsplash.com/photo-1592750475338-74b7b21085ab?w=600',
    'https://images.unsplash.com/photo-1510557880182-3d4d3cba35a5?w=600',
  ]);
  const urls: string[] = [...new Set(value.filter(url => !placeholders.has(url)))];
  if (urls.some(url => typeof url !== 'string' || !/^\/api\/v1\/evidence\/requests\/[a-f0-9-]{36}\.(jpg|png|avif|gif|webp)$/.test(url))) {
    throw new AppError('Please upload the photos again.', 400);
  }
  if (urls.length && await DeviceImageModel.countDocuments({
    imageUrl: { $in: urls }, uploadedByRole: role, uploadedById: ownerId || { $exists: false },
  }) !== urls.length) throw new AppError('Photo unavailable for this booking.', 403);
  return urls;
}
