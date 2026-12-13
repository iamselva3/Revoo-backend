import { config } from '../../../config/index.js';
import { AppSettingModel } from '../../database/models/AppSetting.js';
import { NotificationService } from '../../notifications/NotificationService.js';
import { checkTurncashPricingRevision } from './turncashSource.js';
import { PriceSyncController } from '../../../presentation/controllers/PriceSyncController.js';

export const TURNCASH_AUTO_SYNC_KEY = 'turncash_auto_sync';
const CHECK_INTERVAL_MS = 60_000;
const SLOT_WINDOW_MINUTES = 15;

/** Swappable in tests (production fetches ONLY pricing.json once per minute). */
export const turncashProbe = {
  check: () => checkTurncashPricingRevision(),
};

export interface TurncashAutoSyncState {
  enabled: boolean;
  mode: 'MANUAL_ONLY' | 'LIVE_1M' | 'SCHEDULED_11_18_IST';
  schedule: string[];
  lastSlotKey: string;
  lastProbeKey: string;
  lastRunAt: string | null;
  lastCheckedAt: string | null;
  lastStatus: 'UPDATED' | 'NO_CHANGES' | 'FAILED' | null;
  lastSummary: string;
  lastSyncId: string | null;
}

const DEFAULT_VALUE = {
  enabled: false,
  lastSlotKey: '',
  lastProbeKey: '',
  lastRunAt: null as string | null,
  lastCheckedAt: null as string | null,
  lastStatus: null as TurncashAutoSyncState['lastStatus'],
  lastSummary: '',
  lastSyncId: null as string | null,
};

/**
 * Returns the scheduled IST slot key (`YYYY-MM-DD-11:00` or `YYYY-MM-DD-18:00`) when `now`
 * falls within the active 11:00–11:15 AM or 6:00–6:15 PM IST window; otherwise `null`.
 */
export function getIstScheduledSlot(now = new Date()): { slotKey: string; label: string } | null {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const part = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const hour = parseInt(part('hour'), 10);
  const minute = parseInt(part('minute'), 10);
  const dateStr = `${part('year')}-${part('month')}-${part('day')}`;

  if (hour === 11 && minute >= 0 && minute <= SLOT_WINDOW_MINUTES) {
    return { slotKey: `${dateStr}-11:00`, label: '11:00 AM IST' };
  }
  if (hour === 18 && minute >= 0 && minute <= SLOT_WINDOW_MINUTES) {
    return { slotKey: `${dateStr}-18:00`, label: '6:00 PM IST' };
  }
  return null;
}

function toState(raw: Record<string, any> | undefined | null): TurncashAutoSyncState {
  const v = raw || {};
  return {
    enabled: false,
    mode: 'MANUAL_ONLY',
    schedule: [],
    lastSlotKey: typeof v.lastSlotKey === 'string' ? v.lastSlotKey : '',
    lastProbeKey: typeof v.lastProbeKey === 'string' ? v.lastProbeKey : '',
    lastRunAt: typeof v.lastRunAt === 'string' ? v.lastRunAt : null,
    lastCheckedAt: typeof v.lastCheckedAt === 'string' ? v.lastCheckedAt : null,
    lastStatus: v.lastStatus ?? null,
    lastSummary: typeof v.lastSummary === 'string' ? v.lastSummary : '',
    lastSyncId: v.lastSyncId ? String(v.lastSyncId) : null,
  };
}

export class TurncashAutoSyncService {
  private static timer: NodeJS.Timeout | null = null;
  private static running = false;

  private static async ensureDoc() {
    await AppSettingModel.updateOne(
      { key: TURNCASH_AUTO_SYNC_KEY },
      { $setOnInsert: { key: TURNCASH_AUTO_SYNC_KEY, value: DEFAULT_VALUE } },
      { upsert: true }
    );
  }

  public static async getSettings(): Promise<TurncashAutoSyncState> {
    await this.ensureDoc();
    const doc = await AppSettingModel.findOne({ key: TURNCASH_AUTO_SYNC_KEY }).lean();
    return toState(doc?.value);
  }

  public static async setEnabled(_enabled: boolean, adminId?: string): Promise<TurncashAutoSyncState> {
    await this.ensureDoc();
    const updated = await AppSettingModel.findOneAndUpdate(
      { key: TURNCASH_AUTO_SYNC_KEY },
      { $set: { 'value.enabled': false, ...(adminId ? { updatedByAdminId: adminId } : {}) } },
      { new: true }
    ).lean();
    return toState(updated?.value);
  }

  /**
   * Automatic syncing (both 1-minute live checks and 11:00 AM / 6:00 PM IST scheduled updates) is disabled
   * so prices only change when an admin manually scans, compares, and clicks Update.
   */
  public static async checkAndRunDueSync(
    _now = new Date()
  ): Promise<{ ran: boolean; status?: TurncashAutoSyncState['lastStatus']; updatedCount?: number; reason?: string }> {
    return { ran: false, reason: 'manual_only_disabled' };
  }

  public static startScheduler(): void {
    this.stopScheduler();
    console.log('[TurncashAutoSync] Scheduler disabled (Manual-only mode; live 1-min and 11:00 AM / 6:00 PM IST auto-sync are OFF).');
  }

  public static stopScheduler(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
