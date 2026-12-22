import { analyticsPeriods, buildDashboardAnalytics } from './dashboardAnalytics.js';

describe('dashboard calendar reporting', () => {
  test('uses India calendar boundaries across UTC month and year changes', () => {
    const now = new Date('2026-12-31T20:00:00.000Z'); // 1 January in India
    const { monthly, weekly, from } = analyticsPeriods(now);
    expect(monthly).toHaveLength(6);
    expect(weekly).toHaveLength(8);
    expect(monthly[5]).toMatchObject({ key: '2027-01-01', label: 'Jan 27', isCurrent: true, startDate: '2026-12-31T18:30:00.000Z', endDate: now.toISOString() });
    expect(weekly[7].key).toBe('2026-12-28');
    expect(from.toISOString()).toBe(monthly[0].startDate);
  });

  test('keeps exact month, Monday and leap-day boundaries in one bucket only', () => {
    const result = buildDashboardAnalytics(new Date('2024-03-04T06:30:00Z'), [
      { _id: '2024-02-29', count: 2 }, { _id: '2024-03-01', count: 3 },
      { _id: '2024-03-03', count: 4 }, { _id: '2024-03-04', count: 5 },
    ], [{ _id: '2024-03-01', count: 2, amount: 100.25 }], [{ _id: '2024-03-04', count: 1, amount: 40.5 }]);
    expect(result.monthly[4]).toMatchObject({ key: '2024-02-01', buybackRequests: 2, storeSales: 0 });
    expect(result.monthly[5]).toMatchObject({ key: '2024-03-01', buybackRequests: 12, storeSales: 100.25, storeOrders: 2, buybackPayouts: 40.5 });
    expect(result.weekly[6].buybackRequests).toBe(9);
    expect(result.weekly[7].buybackRequests).toBe(5);
    expect(result.weekly.reduce((sum, bucket) => sum + bucket.buybackRequests, 0)).toBe(14);
  });

  test('returns genuine zeroes for empty periods and ignores dates outside the window', () => {
    const result = buildDashboardAnalytics(new Date('2026-12-22T06:30:00Z'), [{ _id: '2025-01-01', count: 99 }, { _id: '2027-01-01', count: 99 }], [], []);
    for (const bucket of [...result.weekly, ...result.monthly]) {
      expect([bucket.buybackRequests, bucket.storeOrders, bucket.storeSales, bucket.buybackPayouts]).toEqual([0, 0, 0, 0]);
    }
  });
});
