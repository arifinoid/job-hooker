import { describe, expect, it } from "bun:test";
import { evaluateAlerts, type ConnectorHealth } from "./alerts.ts";

const NOW = Date.parse("2026-10-22T08:00:00.000Z");

function connector(overrides: Partial<ConnectorHealth> = {}): ConnectorHealth {
  return {
    source: "linkedin",
    lastStatus: "ok",
    lastRunAt: "2026-10-22T07:00:00.000Z",
    records: 10,
    runs7d: 5,
    failures7d: 0,
    ...overrides,
  };
}

describe("alert rules", () => {
  it("says nothing when everything is fine", () => {
    const alerts = evaluateAlerts({ connectors: [connector()], now: NOW });
    expect(alerts).toEqual([]);
  });

  it("cries when the API does not answer", () => {
    const alerts = evaluateAlerts({ connectors: [], apiReachable: false, now: NOW });
    expect(alerts.map((a) => a.key)).toEqual(["api_down"]);
    expect(alerts[0]?.severity).toBe("critical");
  });

  it("cries when a connector failed and warns when it is degraded", () => {
    const failed = evaluateAlerts({
      connectors: [connector({ source: "glints", lastStatus: "failed", failures7d: 3 })],
      now: NOW,
    });
    expect(failed[0]?.key).toBe("connector_failed:glints");
    expect(failed[0]?.severity).toBe("critical");

    const degraded = evaluateAlerts({
      connectors: [connector({ source: "glints", lastStatus: "degraded" })],
      now: NOW,
    });
    expect(degraded[0]?.key).toBe("connector_degraded:glints");
    expect(degraded[0]?.severity).toBe("warning");
  });

  it("warns when a connector has not run for a day", () => {
    const alerts = evaluateAlerts({
      connectors: [connector({ lastRunAt: "2026-10-20T07:00:00.000Z" })],
      now: NOW,
    });
    expect(alerts.map((a) => a.key)).toEqual(["connector_stale:linkedin"]);
  });

  it("does not warn about a connector that ran this morning", () => {
    const alerts = evaluateAlerts({
      connectors: [connector({ lastRunAt: "2026-10-22T07:00:00.000Z" })],
      now: NOW,
    });
    expect(alerts).toEqual([]);
  });

  it("warns about failed jobs and a backlog", () => {
    const alerts = evaluateAlerts({
      connectors: [],
      queueFailed: { ingest: 2, tailor: 0 },
      queueDepth: { ingest: 500, tailor: 3 },
      now: NOW,
    });
    const keys = alerts.map((a) => a.key);
    expect(keys).toContain("queue_failed:ingest");
    expect(keys).toContain("queue_backlog:ingest");
    expect(keys).not.toContain("queue_failed:tailor");
    expect(keys).not.toContain("queue_backlog:tailor");
  });

  it("keeps the key of an alert while it fires", () => {
    const first = evaluateAlerts({
      connectors: [connector({ source: "glints", lastStatus: "failed" })],
      now: NOW,
    });
    const second = evaluateAlerts({
      connectors: [connector({ source: "glints", lastStatus: "failed" })],
      now: NOW + 60_000,
    });
    expect(first[0]?.key).toBe(second[0]?.key);
  });
});
