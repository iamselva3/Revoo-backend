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
const SLOT_WINDOW_MINUTES = 15;
/** Swappable in tests (production fetches ONLY pricing.json once per minute). */
exports.turncashProbe = {
    check: () => (0, turncashSource_js_1.checkTurncashPricingRevision)(),
};
const DEFAULT_VALUE = {
    enabled: true,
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
        mode: enabled ? 'LIVE_1M' : 'SCHEDULED_11_18_IST',
        schedule: ['11:00 AM IST', '6:00 PM IST'],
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
    /**
     * Executes every minute:
     * - Auto-Sync ON: checks pricing.json revision/hash every minute (triggers full scan & auto-update whenever changed, plus 11 AM / 6 PM IST full check).
     * - Auto-Sync OFF: skips 1-minute live checks and ONLY runs scheduled scans/updates at 11:00 AM & 6:00 PM IST.
     */
    static async checkAndRunDueSync(now = new Date()) {
        if (this.running)
            return { ran: false, reason: 'already_running' };
        this.running = true;
        try {
            await this.ensureDoc();
            const doc = await AppSetting_js_1.AppSettingModel.findOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }).lean();
            const state = toState(doc?.value);
            const slot = getIstScheduledSlot(now);
            const slotDue = Boolean(slot && state.lastSlotKey !== slot.slotKey);
            if (!state.enabled && !slotDue) {
                return {
                    ran: false,
                    reason: slot ? 'already_ran_in_slot' : 'outside_scheduled_window',
                };
            }
            let probeKey = state.lastProbeKey;
            let runReasonLabel = slot?.label || 'Live Check (1 min)';
            if (state.enabled && !slotDue) {
                // Lightweight 1-request revision check against turncash.in/pricing.json
                try {
                    const probe = await exports.turncashProbe.check();
                    probeKey = probe.probeKey;
                    await AppSetting_js_1.AppSettingModel.updateOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }, { $set: { 'value.lastCheckedAt': now.toISOString() } });
                    if (state.lastProbeKey && probe.probeKey === state.lastProbeKey) {
                        return { ran: false, status: 'NO_CHANGES', reason: 'probe_unchanged' };
                    }
                    runReasonLabel = probe.revision != null ? `Live Sync (rev ${probe.revision})` : 'Live Sync (1 min)';
                }
                catch (probeErr) {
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
                            subject: 'Turncash Live Sync check failed',
                            intro: 'Live Turncash check could not read pricing.json; no catalogue prices were changed.',
                            fields: [{ label: 'Reason', value: message }],
                            link: { label: 'Open Turncash Price Check', url: `${index_js_1.config.adminAlerts.adminUrl}/pricing/turncash` },
                        });
                    }
                    return { ran: true, status: 'FAILED', reason: message };
                }
            }
            // Claim scheduled slot atomically when inside 11 AM / 6 PM window so multi-worker deployments don't double-run
            if (slotDue && slot) {
                const claimed = await AppSetting_js_1.AppSettingModel.findOneAndUpdate({
                    key: exports.TURNCASH_AUTO_SYNC_KEY,
                    'value.lastSlotKey': { $ne: slot.slotKey },
                }, {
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
            const actorName = state.enabled ? 'Live Auto Sync (1 min)' : 'Scheduled Sync (11 AM / 6 PM IST)';
            try {
                const sync = await PriceSyncController_js_1.PriceSyncController.runScan({ name: actorName });
                const validIds = (sync.changes || [])
                    .filter((c) => Number.isInteger(c.turncashPrice) && c.turncashPrice > 0)
                    .map((c) => String(c.variantId));
                let status = 'NO_CHANGES';
                let updatedCount = 0;
                let summary = `Checked (${runReasonLabel}): all matched phone prices already match Turncash.`;
                if (validIds.length > 0) {
                    const applied = await PriceSyncController_js_1.PriceSyncController.applyChanges(String(sync._id), validIds, { name: actorName });
                    updatedCount = applied.count;
                    status = updatedCount > 0 ? 'UPDATED' : 'NO_CHANGES';
                    if (updatedCount > 0) {
                        summary = `${updatedCount} price${updatedCount === 1 ? '' : 's'} updated (${runReasonLabel}${sync.turncash?.revision != null ? `, rev ${sync.turncash.revision}` : ''}).`;
                    }
                }
                // Update probe key even when triggered via 11 AM / 6 PM slot so subsequent 1-min ticks see it
                if (!probeKey && sync.turncash?.revision != null) {
                    probeKey = `${sync.turncash.revision}:slot`;
                }
                await AppSetting_js_1.AppSettingModel.updateOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }, {
                    $set: {
                        ...(probeKey ? { 'value.lastProbeKey': probeKey } : {}),
                        'value.lastStatus': status,
                        'value.lastSummary': summary,
                        'value.lastSyncId': String(sync._id),
                    },
                });
                if (updatedCount > 0) {
                    void NotificationService_js_1.NotificationService.emailAdmins({
                        badge: 'TURNCASH AUTO-SYNC',
                        highlight: {
                            label: state.enabled ? 'Live Auto-Sync (1 min)' : 'Scheduled Sync',
                            value: runReasonLabel,
                            accentLabel: 'Prices Updated',
                            accentValue: String(updatedCount),
                        },
                        subject: `Turncash Auto-Sync (${runReasonLabel}): ${updatedCount} price${updatedCount === 1 ? '' : 's'} updated`,
                        intro: `Turncash scan (${runReasonLabel}) detected price changes on turncash.in and automatically updated ${updatedCount} phone price${updatedCount === 1 ? '' : 's'}. You can review or undo this update in Admin.`,
                        fields: [
                            { label: 'Mode', value: state.enabled ? 'Live Auto-Sync (every minute)' : 'Scheduled Only (11 AM & 6 PM IST)' },
                            { label: 'Phones compared', value: sync.summary?.compared },
                            { label: 'Prices updated', value: updatedCount },
                            { label: 'Turncash revision', value: sync.turncash?.revision ?? 'N/A' },
                        ],
                        link: { label: 'Open Turncash Price Check', url: `${index_js_1.config.adminAlerts.adminUrl}/pricing/turncash` },
                    });
                }
                return { ran: true, status, updatedCount };
            }
            catch (err) {
                const message = err?.message || 'Turncash scan failed.';
                const alreadyFailed = state.lastStatus === 'FAILED';
                await AppSetting_js_1.AppSettingModel.updateOne({ key: exports.TURNCASH_AUTO_SYNC_KEY }, {
                    $set: {
                        'value.lastStatus': 'FAILED',
                        'value.lastSummary': message,
                    },
                });
                if (!alreadyFailed) {
                    void NotificationService_js_1.NotificationService.emailAdmins({
                        badge: 'AUTO-SYNC ALERT',
                        subject: `Turncash Auto-Sync (${runReasonLabel}) failed`,
                        intro: `Turncash check (${runReasonLabel}) did not update any prices because turncash.in could not be scanned safely.`,
                        fields: [
                            { label: 'Trigger', value: runReasonLabel },
                            { label: 'Reason', value: message },
                        ],
                        link: { label: 'Open Turncash Price Check', url: `${index_js_1.config.adminAlerts.adminUrl}/pricing/turncash` },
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
        }, 10_000);
        bootTimer.unref?.();
        this.timer = setInterval(() => {
            void this.checkAndRunDueSync().catch((err) => console.error('[TurncashAutoSync] Tick error:', err));
        }, CHECK_INTERVAL_MS);
        this.timer.unref?.();
        console.log('[TurncashAutoSync] Scheduler started (ON = checks every 1 min; OFF = 11:00 AM & 6:00 PM IST only).');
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