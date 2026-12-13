"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TurncashAutoSyncService = exports.turncashProbe = exports.TURNCASH_AUTO_SYNC_KEY = void 0;
exports.getIstScheduledSlot = getIstScheduledSlot;
const AppSetting_js_1 = require("../../database/models/AppSetting.js");
const turncashSource_js_1 = require("./turncashSource.js");
exports.TURNCASH_AUTO_SYNC_KEY = 'turncash_auto_sync';
const CHECK_INTERVAL_MS = 60_000;
const SLOT_WINDOW_MINUTES = 15;
/** Swappable in tests (production fetches ONLY pricing.json once per minute). */
exports.turncashProbe = {
    check: () => (0, turncashSource_js_1.checkTurncashPricingRevision)(),
};
const DEFAULT_VALUE = {
    enabled: false,
    lastSlotKey: '',
    lastProbeKey: '',
    lastRunAt: null,
    lastCheckedAt: null,
    lastStatus: null,
    lastSummary: '',
    lastSyncId: null,
};
/**
 * Returns the scheduled IST slot key (`YYYY-MM-DD-11:00` or `YYYY-MM-DD-18:00`) when `now`
 * falls within the active 11:00–11:15 AM or 6:00–6:15 PM IST window; otherwise `null`.
 */
function getIstScheduledSlot(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(now);
    const part = (type) => parts.find((p) => p.type === type)?.value || '';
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
function toState(raw) {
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
class TurncashAutoSyncService {
    static timer = null;
    static running = false;
    static async ensureDoc() {
        await AppSetting_js_1.AppSettingModel.updateOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }, { $setOnInsert: { key: exports.TURNCASH_AUTO_SYNC_KEY, value: DEFAULT_VALUE } }, { upsert: true });
    }
    static async getSettings() {
        await this.ensureDoc();
        const doc = await AppSetting_js_1.AppSettingModel.findOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }).lean();
        return toState(doc?.value);
    }
    static async setEnabled(_enabled, adminId) {
        await this.ensureDoc();
        const updated = await AppSetting_js_1.AppSettingModel.findOneAndUpdate({ key: exports.TURNCASH_AUTO_SYNC_KEY }, { $set: { 'value.enabled': false, ...(adminId ? { updatedByAdminId: adminId } : {}) } }, { new: true }).lean();
        return toState(updated?.value);
    }
    /**
     * Automatic syncing (both 1-minute live checks and 11:00 AM / 6:00 PM IST scheduled updates) is disabled
     * so prices only change when an admin manually scans, compares, and clicks Update.
     */
    static async checkAndRunDueSync(_now = new Date()) {
        return { ran: false, reason: 'manual_only_disabled' };
    }
    static startScheduler() {
        this.stopScheduler();
        console.log('[TurncashAutoSync] Scheduler disabled (Manual-only mode; live 1-min and 11:00 AM / 6:00 PM IST auto-sync are OFF).');
    }
    static stopScheduler() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
}
exports.TurncashAutoSyncService = TurncashAutoSyncService;
//# sourceMappingURL=TurncashAutoSyncService.js.map