import {
  cpSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
} from "node:fs";
import { join } from "node:path";

// Windows packaging expands pnpm junctions at every reference. Materialize
// each package once, and fail if a future dependency graph needs nesting.
export function flattenDaemon(root) {
  const modules = join(root, "node_modules");
  const store = join(modules, ".pnpm");
  const packages = new Map();
  function collect(dir, scope = "") {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.isFile()) continue;
      const path = join(dir, entry.name);
      if (!scope && entry.name.startsWith("@")) {
        collect(path, entry.name);
        continue;
      }
      const name = join(scope, entry.name);
      const source = realpathSync(path);
      if (packages.has(name) && packages.get(name) !== source) {
        throw new Error("Cannot flatten conflicting daemon packages: " + name);
      }
      packages.set(name, source);
    }
  }
  collect(modules);
  for (const entry of readdirSync(store, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== "node_modules") {
      collect(join(store, entry.name, "node_modules"));
    }
  }
  const flat = join(root, "..", "flat-modules");
  mkdirSync(flat);
  for (const [name, source] of packages) {
    cpSync(source, join(flat, name), { recursive: true });
  }
  renameSync(modules, join(root, "..", "original-modules"));
  renameSync(flat, modules);
}
