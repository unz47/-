import { describe, expect, it } from "vitest";

import type { ReviewVerdict, Subscription } from "@/shared/db/types";
import { buildShareCardContent } from "./share-card";
import { summarizeReviews } from "./sub-review";

function summary(...items: [amount: number, verdict: ReviewVerdict | null][]) {
  const subs = items.map(
    ([amount], i): Subscription => ({
      id: `s${i}`,
      serviceName: `サービス${i}`,
      planName: "",
      amount,
      billingCycle: "monthly",
      categoryId: "c",
      billingDay: 1,
      startedAt: "2026-01-01",
      createdAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  const latest = new Map(
    items.flatMap(([, verdict], i) =>
      verdict
        ? [
            [
              `s${i}`,
              {
                id: `r${i}`,
                subscriptionId: `s${i}`,
                verdict,
                reviewedAt: "2026-12-01T00:00:00.000Z",
              },
            ] as const,
          ]
        : [],
    ),
  );
  return summarizeReviews(subs, latest);
}

describe("buildShareCardContent", () => {
  it("サービス名はスイッチを入れたときだけ、高い順に載せる", () => {
    const s = summary([500, "cancel"], [1500, "cancel"], [900, "keep"]);
    const off = buildShareCardContent(s, { showNames: false });
    expect(off.services).toEqual([]);
    expect(off.yearly).toBe(24000);
    expect(off.headline).toBe("5年で ¥120,000 浮きそう");
    expect(buildShareCardContent(s, { showNames: true }).services).toEqual([
      { name: "サービス1", monthly: 1500 },
      { name: "サービス0", monthly: 500 },
    ]);
  });

  it("載せきれない分は「ほかN件」に合算し、合計を合わせる", () => {
    const s = summary(
      [100, "cancel"],
      [200, "cancel"],
      [300, "cancel"],
      [400, "cancel"],
      [500, "cancel"],
    );
    const { services } = buildShareCardContent(s, { showNames: true });
    expect(services).toHaveLength(4);
    expect(services[3]).toEqual({ name: "ほか2件", monthly: 300 });
    expect(services.reduce((a, v) => a + v.monthly, 0)).toBe(s.cancel.monthly);
  });

  it("解約候補なし: 迷い・未見直しがあれば「全部必要」とは言わない", () => {
    const headline = (s: ReturnType<typeof summary>) =>
      buildShareCardContent(s, { showNames: true }).headline;
    expect(headline(summary([500, "keep"]))).toBe("全部ちゃんと必要だった");
    expect(headline(summary([500, "keep"], [500, "maybe"]))).toBe(
      "いまやめるものはなし",
    );
    expect(headline(summary([500, "keep"], [500, null]))).toBe(
      "いまやめるものはなし",
    );
  });
});
