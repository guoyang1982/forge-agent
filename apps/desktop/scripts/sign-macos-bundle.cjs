// Runs after electron-builder copies extraResources, before its Developer ID signing stage.
const { execFileSync } = require("node:child_process");
const { lstatSync, existsSync, unlinkSync } = require("node:fs");
const { join } = require("node:path");

module.exports = async function signMacBundle({ appOutDir, electronPlatformName, packager }) {
  if (electronPlatformName !== "darwin") return;
  const app = join(appOutDir, packager.appInfo.productFilename + ".app");
  // pnpm deploy can leave a hoisted self-reference to the build checkout.
  const self = join(app, "Contents/Resources/daemon/node_modules/.pnpm/node_modules/@forge/daemon");
  if (lstatSync(self, { throwIfNoEntry: false })?.isSymbolicLink() && !existsSync(self)) {
    unlinkSync(self);
  }
  // Seal all resources even for development builds without a Developer ID.
  // Ad hoc signing provides integrity, not Apple notarization.
  const run = (...args) => execFileSync("/usr/bin/codesign", [...args, app], { stdio: "inherit" });
  run("--force", "--deep", "--sign", "-", "--timestamp=none");
  run("--verify", "--deep", "--strict", "--verbose=1");
};
