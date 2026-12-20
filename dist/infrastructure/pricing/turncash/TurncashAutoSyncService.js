"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TurncashAutoSyncService = exports.turncashProbe = exports.TURNCASH_AUTO_SYNC_KEY = void 0;
exports.getIstScheduledSlot = getIstScheduledSlot;
const index_js_1 = require("../../../config/index.js");
const AppSetting_js_1 = require("../../database/models/AppSetting.js");
const NotificationService_js_1 = require("../../notifications/NotificationService.js");
const turncashSource_js_1 = require("./turncashSource.js");
const PriceSyncController_js_1 = require("../../../presentation/controllers/PriceSyncController.js");
exports.TURNCASH_AUTO_SYNC_KEY = 'turncash_auto_sync';
const CHECK_INTERVAL_MS = 60_000;
const AUTO_FULL_SCAN_INTERVAL_MS = 60 * 60_000;
const SLOT_WINDOW_MINUTES = 15;
/** Swappable in tests (production fetches ONLY pricing.json once per minute). */
exports.turncashProbe = {
    check: () => (0, turncashSource_js_1.checkTurncashPricingRevision)(),
};
const DEFAULT_VALUE = {
    enabled: true,
    extraAmount: 0,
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
    const enabled = v.enabled !== false;
    return {
        enabled,
        mode: enabled ? 'LIVE_1M' : 'MANUAL_ONLY',
        schedule: enabled ? ['Hourly + Live Revision Check (All 3)'] : [],
        extraAmount: Number.isFinite(Number(v.extraAmount)) ? Math.round(Number(v.extraAmount)) : 0,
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
    static async setEnabled(enabled, adminId) {
        await this.ensureDoc();
        const updated = await AppSetting_js_1.AppSettingModel.findOneAndUpdate({ key: exports.TURNCASH_AUTO_SYNC_KEY }, { $set: { 'value.enabled': Boolean(enabled), ...(adminId ? { updatedByAdminId: adminId } : {}) } }, { new: true }).lean();
        return toState(updated?.value);
    }
    static async adjustExtraAmount(delta) {
        await this.ensureDoc();
        const updated = await AppSetting_js_1.AppSettingModel.findOneAndUpdate({ key: exports.TURNCASH_AUTO_SYNC_KEY }, { $inc: { 'value.extraAmount': Math.round(delta) } }, { new: true }).lean();
        return toState(updated?.value).extraAmount;
    }
    /**
     * Executes every minute when Auto-Sync is ON:
     * - Checks Turncash's lightweight pricing.json revision/hash every minute.
     * - Runs a full 3-site Highest-Price scan (Turncash + Dofy + Cashify + auto-add new models/variants)
     *   whenever Turncash revision changes, 60 minutes have passed since lastRunAt, or at 11:00 AM / 6:00 PM IST.
     * - Automatically applies the highest prices and emails admins when prices or catalog items update.
     */
    static async checkAndRunDueSync(now = new Date()) {
        if (this.running)
            return { ran: false, reason: 'already_running' };
        this.running = true;
        try {
            await this.ensureDoc();
            const doc = await AppSetting_js_1.AppSettingModel.findOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }).lean();
            const state = toState(doc?.value);
            if (!state.enabled) {
                return { ran: false, reason: 'manual_only_disabled' };
            }
            const slot = getIstScheduledSlot(now);
            const slotDue = Boolean(slot && state.lastSlotKey !== slot.slotKey);
            const hourlyDue = !state.lastRunAt || now.getTime() - new Date(state.lastRunAt).getTime() >= AUTO_FULL_SCAN_INTERVAL_MS;
            let probeKey = state.lastProbeKey;
            let runReasonLabel = slot?.label || (hourlyDue ? 'Hourly 3-Site Sync' : 'Live Sync (1 min)');
            try {
                const probe = await exports.turncashProbe.check();
                probeKey = probe.probeKey;
                await AppSetting_js_1.AppSettingModel.updateOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }, { $set: { 'value.lastCheckedAt': now.toISOString() } });
                const probeChanged = !state.lastProbeKey || probe.probeKey !== state.lastProbeKey;
                if (!probeChanged && !hourlyDue && !slotDue) {
                    return { ran: false, status: 'NO_CHANGES', reason: 'probe_unchanged' };
                }
                if (probeChanged && !slotDue) {
                    runReasonLabel = probe.revision != null ? `Live Sync (rev ${probe.revision})` : 'Live Sync (1 min)';
                }
            }
            catch (probeErr) {
                if (!hourlyDue && !slotDue) {
                    const message = probeErr?.message || 'Live Turncash probe failed.';
                    const alreadyFailed = state.lastStatus === 'FAILED';
                    await AppSetting_js_1.AppSettingModel.updateOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }, {
                        $set: {
                            'value.lastCheckedAt': now.toISOString(),
                            'value.lastStatus': 'FAILED',
                            'value.lastSummary': message,
                        },
                    });
                    if (!alreadyFailed) {
                        void NotificationService_js_1.NotificationService.emailAdmins({
                            badge: 'AUTO-SYNC ALERT',
                            subject: 'Highest-Price Auto-Sync check failed',
                            intro: 'Live competitor check could not read pricing.json; no catalogue prices were changed.',
                            fields: [{ label: 'Reason', value: message }],
                            link: { label: 'Open Price Check', url: `${index_js_1.config.adminAlerts.adminUrl}/pricing/turncash` },
                        });
                    }
                    return { ran: true, status: 'FAILED', reason: message };
                }
            }
            if (slotDue && slot) {
                const claimed = await AppSetting_js_1.AppSettingModel.findOneAndUpdate({ key: exports.TURNCASH_AUTO_SYNC_KEY, 'value.lastSlotKey': { $ne: slot.slotKey } }, {
                    $set: {
                        'value.lastSlotKey': slot.slotKey,
                        'value.lastRunAt': now.toISOString(),
                        'value.lastCheckedAt': now.toISOString(),
                    },
                }, { new: true });
                if (!claimed) {
                    return { ran: false, reason: 'already_ran_in_slot' };
                }
            }
            else {
                await AppSetting_js_1.AppSettingModel.updateOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }, {
                    $set: {
                        'value.lastRunAt': now.toISOString(),
                        'value.lastCheckedAt': now.toISOString(),
                    },
                });
            }
            const actorName = 'Auto-Sync (Highest All 3)';
            try {
                const sync = await PriceSyncController_js_1.PriceSyncController.runScan({ name: actorName }, { source: 'HIGHEST_ALL', autoAddNew: true });
                const validIds = (sync.changes || [])
                    .filter((c) => Number.isInteger(c.turncashPrice) && c.turncashPrice > 0)
                    .map((c) => String(c.variantId));
                let updatedCount = 0;
                if (validIds.length > 0) {
                    const applied = await PriceSyncController_js_1.PriceSyncController.applyChanges(String(sync._id), validIds, { name: actorName });
                    updatedCount = applied.count;
                }
                const addedModelsCount = sync.autoAddedModels?.length || 0;
                const addedVariantsCount = sync.autoAddedVariants?.length || 0;
                const hasUpdates = updatedCount > 0 || addedModelsCount > 0 || addedVariantsCount > 0;
                const status = hasUpdates ? 'UPDATED' : 'NO_CHANGES';
                const parts = [];
                if (updatedCount > 0)
                    parts.push(`${updatedCount} price${updatedCount === 1 ? '' : 's'} updated`);
                if (addedModelsCount > 0)
                    parts.push(`${addedModelsCount} new model${addedModelsCount === 1 ? '' : 's'} added`);
                if (addedVariantsCount > 0)
                    parts.push(`${addedVariantsCount} new variant${addedVariantsCount === 1 ? '' : 's'} added`);
                const summary = hasUpdates
                    ? `${parts.join(', ')} (${runReasonLabel}).`
                    : `Checked (${runReasonLabel}): all matched phone prices already at highest competitor price.`;
                if (!probeKey && sync.turncash?.revision != null) {
                    probeKey = `${sync.turncash.revision}:auto`;
                }
                await AppSetting_js_1.AppSettingModel.updateOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }, {
                    $set: {
                        ...(probeKey ? { 'value.lastProbeKey': probeKey } : {}),
                        'value.lastStatus': status,
                        'value.lastSummary': summary,
                        'value.lastSyncId': String(sync._id),
                    },
                });
                if (hasUpdates) {
                    void NotificationService_js_1.NotificationService.emailAdmins({
                        badge: 'AUTO-SYNC HIGHEST PRICE',
                        highlight: {
                            label: 'Auto-Sync (All 3 Sites)',
                            value: runReasonLabel,
                            accentLabel: 'Updates Applied',
                            accentValue: parts.join(' · '),
                        },
                        subject: `Auto-Sync (${runReasonLabel}): ${parts.join(', ')}`,
                        intro: `Genie scanned Turncash, Dofy & Cashify, applied the highest competitor prices, and synced any new models or variants.`,
                        fields: [
                            { label: 'Phones compared', value: sync.summary?.compared },
                            { label: 'Prices updated (highest)', value: updatedCount },
                            { label: 'New models added', value: addedModelsCount },
                            { label: 'New variants added', value: addedVariantsCount },
                        ],
                        link: { label: 'Open Price Check', url: `${index_js_1.config.adminAlerts.adminUrl}/pricing/turncash` },
                    });
                }
                return { ran: true, status, updatedCount };
            }
            catch (err) {
                const message = err?.message || 'Highest-price auto-sync failed.';
                const alreadyFailed = state.lastStatus === 'FAILED';
                await AppSetting_js_1.AppSettingModel.updateOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }, { $set: { 'value.lastStatus': 'FAILED', 'value.lastSummary': message } });
                if (!alreadyFailed) {
                    void NotificationService_js_1.NotificationService.emailAdmins({
                        badge: 'AUTO-SYNC ALERT',
                        subject: `Highest-Price Auto-Sync (${runReasonLabel}) failed`,
                        intro: 'Scheduled 3-site price check failed; no catalogue prices were changed.',
                        fields: [{ label: 'Trigger', value: runReasonLabel }, { label: 'Reason', value: message }],
                        link: { label: 'Open Price Check', url: `${index_js_1.config.adminAlerts.adminUrl}/pricing/turncash` },
                    });
                }
                return { ran: true, status: 'FAILED', reason: message };
            }
        }
        finally {
            this.running = false;
        }
    }
    static startScheduler() {
        if (this.timer || process.env.NODE_ENV === 'test')
            return;
        const bootTimer = setTimeout(() => {
            void this.checkAndRunDueSync().catch((err) => console.error('[TurncashAutoSync] Boot tick error:', err));
        }, 15_000);
        bootTimer.unref?.();
        this.timer = setInterval(() => {
            void this.checkAndRunDueSync().catch((err) => console.error('[TurncashAutoSync] Tick error:', err));
        }, CHECK_INTERVAL_MS);
        this.timer.unref?.();
        console.log('[TurncashAutoSync] Scheduler started (Highest-All-3 auto-sync: Turncash 1-min probe + hourly 3-site scan).');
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