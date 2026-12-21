import { expect, it } from "vitest";
import { assertCompanyInvokeMethod, companyWindowPlacement } from "./product-shell.js";

it("allows company.create and rejects run.create", () => {
  expect(assertCompanyInvokeMethod("company.create")).toBe("company.create");
  expect(assertCompanyInvokeMethod("company.gatherings.create")).toBe("company.gatherings.create");
  expect(() => assertCompanyInvokeMethod("run.create")).toThrow(/blocked method/);
});

function fakeWorkbench(state: { maximized?: boolean; fullScreen?: boolean; destroyed?: boolean }) {
  return {
    isDestroyed: () => Boolean(state.destroyed),
    getNormalBounds: () => ({ x: 10, y: 20, width: 1600, height: 1000 }),
    isMaximized: () => Boolean(state.maximized),
    isFullScreen: () => Boolean(state.fullScreen),
  };
}

it("opens the company window with the workbench size and state", () => {
  expect(companyWindowPlacement(fakeWorkbench({ maximized: true }))).toEqual({
    bounds: { x: 10, y: 20, width: 1600, height: 1000 },
    maximize: true,
    fullScreen: false,
  });
  expect(companyWindowPlacement(fakeWorkbench({ fullScreen: true })).fullScreen).toBe(true);
});

it("maximizes the company window when there is no workbench", () => {
  expect(companyWindowPlacement(null)).toEqual({ maximize: true, fullScreen: false });
  expect(companyWindowPlacement(fakeWorkbench({ destroyed: true }))).toEqual({ maximize: true, fullScreen: false });
});
