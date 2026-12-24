import { describe, expect, it } from "vitest";

import { isUncoveredWithin48h, urgentPriority } from "./urgent-loads";

const NOW = new Date("2026-12-01T12:00:00.000Z");

function hoursFromNow(hours: number): string {
  return new Date(NOW.getTime() + hours * 60 * 60 * 1000).toISOString();
}

type TestLoad = {
  id: string;
  status: string;
  pickupAt: string;
  assignedCarrierId: string | null;
  urgentQuoteRequestedAt: string | null;
};

function makeLoad(overrides: Partial<TestLoad> = {}): TestLoad {
  return {
    id: "load-1",
    status: "published",
    pickupAt: hoursFromNow(24),
    assignedCarrierId: null,
    urgentQuoteRequestedAt: null,
    ...overrides,
  };
}

describe("isUncoveredWithin48h", () => {
  it("is true for an unassigned load picking up in less than 48h", () => {
    expect(isUncoveredWithin48h(makeLoad({ pickupAt: hoursFromNow(24) }), NOW)).toBe(true);
  });

  it("is true right at the 48h boundary", () => {
    expect(isUncoveredWithin48h(makeLoad({ pickupAt: hoursFromNow(48) }), NOW)).toBe(true);
  });

  it("is false when pickup is more than 48h away", () => {
    expect(isUncoveredWithin48h(makeLoad({ pickupAt: hoursFromNow(49) }), NOW)).toBe(false);
  });

  it("is false when the load already has a carrier", () => {
    expect(
      isUncoveredWithin48h(
        makeLoad({ pickupAt: hoursFromNow(10), assignedCarrierId: "carrier-1" }),
        NOW,
      ),
    ).toBe(false);
  });

  it("is false when the pickup time already passed", () => {
    expect(isUncoveredWithin48h(makeLoad({ pickupAt: hoursFromNow(-2) }), NOW)).toBe(false);
  });

  it("ignores a requested urgent quote (the 48h rule is independent)", () => {
    const load = makeLoad({
      pickupAt: hoursFromNow(120),
      urgentQuoteRequestedAt: hoursFromNow(-1),
    });
    expect(isUncoveredWithin48h(load, NOW)).toBe(false);
  });
});

describe("urgentPriority", () => {
  const sortByPriority = (loads: TestLoad[]) =>
    [...loads].sort((a, b) => urgentPriority(a, NOW) - urgentPriority(b, NOW));

  it("ranks an urgent quote before a 48h uncovered load", () => {
    const urgent = makeLoad({
      id: "urgent",
      pickupAt: hoursFromNow(200),
      urgentQuoteRequestedAt: hoursFromNow(-1),
    });
    const within48h = makeLoad({ id: "48h", pickupAt: hoursFromNow(12) });

    expect(urgentPriority(urgent, NOW)).toBeLessThan(urgentPriority(within48h, NOW));
  });

  it("ranks a 48h uncovered load before a normal load", () => {
    const within48h = makeLoad({ id: "48h", pickupAt: hoursFromNow(12) });
    const normal = makeLoad({ id: "normal", pickupAt: hoursFromNow(200) });

    expect(urgentPriority(within48h, NOW)).toBeLessThan(urgentPriority(normal, NOW));
  });

  it("gives normal loads the same priority", () => {
    const a = makeLoad({ id: "a", pickupAt: hoursFromNow(100) });
    const b = makeLoad({ id: "b", pickupAt: hoursFromNow(300) });

    expect(urgentPriority(a, NOW)).toBe(urgentPriority(b, NOW));
  });

  it("keeps an urgent quote ahead even when it is also within 48h", () => {
    const both = makeLoad({
      id: "both",
      pickupAt: hoursFromNow(10),
      urgentQuoteRequestedAt: hoursFromNow(-1),
    });
    const within48h = makeLoad({ id: "48h", pickupAt: hoursFromNow(5) });

    expect(urgentPriority(both, NOW)).toBeLessThan(urgentPriority(within48h, NOW));
  });

  it("orders urgent quote, then 48h, then normal", () => {
    const normal = makeLoad({ id: "normal", pickupAt: hoursFromNow(200) });
    const within48h = makeLoad({ id: "48h", pickupAt: hoursFromNow(20) });
    const urgent = makeLoad({
      id: "urgent",
      pickupAt: hoursFromNow(300),
      urgentQuoteRequestedAt: hoursFromNow(-2),
    });

    expect(sortByPriority([normal, within48h, urgent]).map((l) => l.id)).toEqual([
      "urgent",
      "48h",
      "normal",
    ]);
  });

  it("does not treat an urgent quote on a load with a carrier as 48h uncovered", () => {
    const covered = makeLoad({
      id: "covered",
      pickupAt: hoursFromNow(10),
      assignedCarrierId: "carrier-1",
    });
    const normal = makeLoad({ id: "normal", pickupAt: hoursFromNow(200) });

    expect(urgentPriority(covered, NOW)).toBe(urgentPriority(normal, NOW));
  });
});