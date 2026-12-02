import mongoose, { Schema, Document } from 'mongoose';

/** Global admin-configurable settings (e.g. banner carousel auto-swipe interval). */
export interface IAppSettingDocument extends Document {
  key: string;
  value: Record<string, any>;
  updatedByAdminId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AppSettingSchema = new Schema<IAppSettingDocument>(
  {
    key: { type: String, required: true, unique: true, trim: true },
    value: { type: Schema.Types.Mixed, required: true },
    updatedByAdminId: { type: String },
  },
  { timestamps: true }
);

export const AppSettingModel = mongoose.model<IAppSettingDocument>('AppSetting', AppSettingSchema);
