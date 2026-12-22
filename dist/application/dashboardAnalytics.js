"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ANALYTICS_TIMEZONE = void 0;
exports.analyticsPeriods = analyticsPeriods;
exports.buildDashboardAnalytics = buildDashboardAnalytics;
/** Calendar reporting uses the same timezone for grouping and zero-filled periods. */
exports.ANALYTICS_TIMEZONE = 'Asia/Kolkata';
const OFFSET = 330 * 60_000;
const DAY = 24 * 60 * 60_000;
const localMidnight = (date) => {
    const local = new Date(date.getTime() + OFFSET);
    return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - OFFSET;
};
const dateKey = (timestamp) => new Date(timestamp + OFFSET).toISOString().slice(0, 10);
function analyticsPeriods(now = new Date()) {
    const midnight = localMidnight(now);
    const local = new Date(midnight + OFFSET);
    const monday = midnight - ((local.getUTCDay() + 6) % 7) * DAY;
    const create = (start, end, label, isCurrent) => ({
        key: dateKey(start), label, startDate: new Date(start).toISOString(),
        endDate: new Date(Math.min(end, now.getTime())).toISOString(), isCurrent,
        buybackRequests: 0, storeOrders: 0, storeSales: 0, buybackPayouts: 0,
    });
    const weekly = Array.from({ length: 8 }, (_, index) => {
        const start = monday - (7 - index) * 7 * DAY;
        const label = new Date(start + OFFSET).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
        return create(start, start + 7 * DAY, label, index === 7);
    });
    const monthly = Array.from({ length: 6 }, (_, index) => {
        const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 5 + index, 1) - OFFSET;
        const end = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 4 + index, 1) - OFFSET;
        const label = new Date(start + OFFSET).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
        return create(start, end, label, index === 5);
    });
    return { weekly, monthly, from: new Date(Math.min(Date.parse(monthly[0].startDate), Date.parse(weekly[0].startDate))) };
}
function buildDashboardAnalytics(now, requests, invoices, payments) {
    const { weekly, monthly } = analyticsPeriods(now);
    const add = (rows, countField, amountField) => {
        for (const row of rows) {
            const dayStart = Date.parse(`${row._id}T00:00:00+05:30`);
            for (const buckets of [weekly, monthly]) {
                const bucket = buckets.find((item) => dayStart >= Date.parse(item.startDate) && (item.isCurrent ? dayStart <= Date.parse(item.endDate) : dayStart < Date.parse(item.endDate)));
                if (!bucket)
                    continue;
                if (countField)
                    bucket[countField] += row.count;
                if (amountField)
                    bucket[amountField] += row.amount || 0;
            }
        }
    };
    add(requests, 'buybackRequests');
    add(invoices, 'storeOrders', 'storeSales');
    add(payments, null, 'buybackPayouts');
    for (const bucket of [...weekly, ...monthly]) {
        bucket.storeSales = Math.round((bucket.storeSales + Number.EPSILON) * 100) / 100;
        bucket.buybackPayouts = Math.round((bucket.buybackPayouts + Number.EPSILON) * 100) / 100;
    }
    return { timezone: exports.ANALYTICS_TIMEZONE, currency: 'INR', generatedAt: now.toISOString(), weekly, monthly };
}
//# sourceMappingURL=dashboardAnalytics.js.map