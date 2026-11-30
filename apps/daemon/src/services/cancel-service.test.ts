import { describe, expect, it } from "vitest";
import { CancelService } from "./cancel-service.js";

describe("CancelService", () => {
  it("reports whether a session really had a live run", () => {
    const service = new CancelService();

    expect(service.cancel("stale-session")).toEqual({ ok: true, canceled: false });

    const controller = service.registerRun("live-session");
    expect(service.activeSessionIds()).toEqual(["live-session"]);
    expect(service.cancel("live-session")).toEqual({ ok: true, canceled: true });
    expect(controller.signal.aborted).toBe(true);
  });

  it("accepts steers only while a steerable run is open", () => {
    const service = new CancelService();
    expect(service.steer("s1", "hi")).toMatchObject({ accepted: false, reason: "no_active_run" });

    const abort = service.registerRun("s1");
    expect(service.steer("s1", "hi")).toMatchObject({ accepted: false, reason: "unsupported_runtime" });

    service.openSteer("s1", abort);
    expect(service.steer("s1", "  ")).toMatchObject({ accepted: false, reason: "empty" });
    expect(service.steer("s1", "first")).toEqual({ ok: true, accepted: true });
    expect(service.drainSteer("s1")).toEqual(["first"]);
    expect(service.drainSteer("s1")).toEqual([]);

    expect(service.steer("s1", "late")).toEqual({ ok: true, accepted: true });
    expect(service.closeSteer("s1", abort)).toEqual(["late"]);
    expect(service.steer("s1", "after")).toMatchObject({ accepted: false });
  });

  it("does not let a replaced run's close drop the new run's steers", () => {
    const service = new CancelService();
    const first = service.registerRun("s1");
    service.openSteer("s1", first);
    const second = service.registerRun("s1");
    service.openSteer("s1", second);
    service.steer("s1", "for second");
    expect(service.closeSteer("s1", first)).toEqual([]);
    expect(service.drainSteer("s1")).toEqual(["for second"]);
  });
});
