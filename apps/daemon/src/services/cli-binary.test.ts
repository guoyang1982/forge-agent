import { afterEach, describe, expect, it } from "vitest";
import { cliSearchDirs, invalidateCli, resolveCli } from "./cli-binary.js";

afterEach(() => {
  invalidateCli("fake-cli");
  delete process.env.FAKE_CLI_PATH;
});

describe("resolveCli", () => {
  it("falls back to install dirs when PATH has no binary", () => {
    const probe = (bin: string) => (bin === "/opt/x/fake-cli" ? "1.2.3" : undefined);
    expect(resolveCli("fake-cli", { probe, dirs: ["/nope", "/opt/x"] })).toEqual({
      path: "/opt/x/fake-cli",
      version: "1.2.3",
    });
  });

  it("uses only the env override when set", () => {
    process.env.FAKE_CLI_PATH = "/custom/fake-cli";
    const seen: string[] = [];
    const probe = (bin: string) => {
      seen.push(bin);
      return undefined;
    };
    expect(resolveCli("fake-cli", { envVar: "FAKE_CLI_PATH", probe, dirs: ["/opt/x"] })).toBeNull();
    expect(seen).toEqual(["/custom/fake-cli"]);
  });

  it("caches until invalidated, so a moved install is found again", () => {
    let location = "/a";
    const probe = (bin: string) => (bin === `${location}/fake-cli` ? null : undefined);
    const dirs = ["/a", "/b"];
    expect(resolveCli("fake-cli", { probe, dirs })?.path).toBe("/a/fake-cli");
    location = "/b";
    expect(resolveCli("fake-cli", { probe, dirs })?.path).toBe("/a/fake-cli");
    invalidateCli("fake-cli");
    expect(resolveCli("fake-cli", { probe, dirs })?.path).toBe("/b/fake-cli");
  });

  it("does not cache a miss, so a later install is found", () => {
    let installed = false;
    const probe = (bin: string) => (installed && bin === "/opt/x/fake-cli" ? "1.0.0" : undefined);
    expect(resolveCli("fake-cli", { probe, dirs: ["/opt/x"] })).toBeNull();
    installed = true;
    expect(resolveCli("fake-cli", { probe, dirs: ["/opt/x"] })?.path).toBe("/opt/x/fake-cli");
  });

  it("adds no extra dirs on Windows", () => {
    expect(cliSearchDirs("C:/Users/x", "win32")).toEqual([]);
    expect(cliSearchDirs("/home/x", "linux")).toContain("/home/x/.local/bin");
  });
});
