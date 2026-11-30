import { describe, expect, it } from "vitest";
import { registerExternalSteer, steerExternalRun } from "./external-steer.js";

describe("external steer registry", () => {
  it("routes to the live turn's handler and stops after unregister", async () => {
    const got: string[] = [];
    const off = registerExternalSteer("s1", async (m) => {
      got.push(m);
      return true;
    });
    expect(await steerExternalRun("s1", "hi")).toBe(true);
    off();
    expect(await steerExternalRun("s1", "late")).toBe(false);
    expect(got).toEqual(["hi"]);
  });

  it("treats a failing handler (e.g. old Codex without turn/steer) as not accepted", async () => {
    const off = registerExternalSteer("s2", async () => {
      throw new Error("method not found");
    });
    expect(await steerExternalRun("s2", "x")).toBe(false);
    off();
  });

  it("an older turn's unregister does not remove a newer handler", async () => {
    const offOld = registerExternalSteer("s3", async () => true);
    registerExternalSteer("s3", async () => true);
    offOld();
    expect(await steerExternalRun("s3", "x")).toBe(true);
  });
});
