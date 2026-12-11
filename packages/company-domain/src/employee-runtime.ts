/**
 * Company employees historically stored only a Forge model profile id.
 * External workbench runtimes (cursor / codex / claude) are encoded in the
 * same field so we do not need a schema migration:
 *
 *   deepseek              → forge + model deepseek
 *   forge:deepseek        → forge + model deepseek
 *   cursor                → cursor, runtime default model
 *   cursor:composer-1     → cursor + model composer-1
 *   codex / claude        → same pattern
 */

export const EMPLOYEE_RUNTIME_PROVIDERS = ["forge", "cursor", "codex", "claude"] as const;

export type EmployeeRuntimeProvider = (typeof EMPLOYEE_RUNTIME_PROVIDERS)[number];

export type EmployeeRuntimeBinding = {
  provider: EmployeeRuntimeProvider;
  /** Forge profile id, or optional model id for an external runtime. */
  model?: string;
};

export function isEmployeeRuntimeProvider(value: string): value is EmployeeRuntimeProvider {
  return (EMPLOYEE_RUNTIME_PROVIDERS as readonly string[]).includes(value);
}

export function parseEmployeeRuntime(modelProfileId?: string | null): EmployeeRuntimeBinding {
  const raw = String(modelProfileId ?? "").trim();
  if (!raw) return { provider: "forge" };
  const colon = raw.indexOf(":");
  const head = colon >= 0 ? raw.slice(0, colon) : raw;
  const tail = colon >= 0 ? raw.slice(colon + 1).trim() : "";
  if (head === "cursor" || head === "codex" || head === "claude") {
    return tail ? { provider: head, model: tail } : { provider: head };
  }
  if (head === "forge") {
    return tail ? { provider: "forge", model: tail } : { provider: "forge" };
  }
  return { provider: "forge", model: raw };
}

export function formatEmployeeRuntime(binding: EmployeeRuntimeBinding): string {
  const model = binding.model?.trim();
  if (binding.provider === "forge") return model || "";
  return model ? `${binding.provider}:${model}` : binding.provider;
}

/**
 * Model id for Forge LLM draft calls only.
 * Cursor / Codex / Claude employees should use their own runtime for drafts
 * (see generateEmployeeDraft); do not silently treat them as Forge default.
 */
export function forgeDraftModelId(modelProfileId?: string | null): string | undefined {
  const runtime = parseEmployeeRuntime(modelProfileId);
  return runtime.provider === "forge" ? runtime.model : undefined;
}

export function employeeRunRuntime(modelProfileId?: string | null): {
  provider: EmployeeRuntimeProvider;
  model?: string;
} {
  const runtime = parseEmployeeRuntime(modelProfileId);
  return runtime.model
    ? { provider: runtime.provider, model: runtime.model }
    : { provider: runtime.provider };
}
