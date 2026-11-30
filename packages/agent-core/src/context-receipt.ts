import { createHash } from "node:crypto";
import type { ContextReceiptSource, ContextSourceKind } from "@forge/protocol";

/**
 * One context source handed to the model this run. Metadata only — size and a
 * short content hash — so the receipt can be persisted and shared without
 * leaking the context itself.
 */
export function receiptSource(
  kind: ContextSourceKind,
  text: string | undefined | null,
  label?: string,
): ContextReceiptSource | null {
  if (!text) return null;
  return {
    kind,
    ...(label ? { label } : {}),
    chars: text.length,
    sha256: createHash("sha256").update(text).digest("hex").slice(0, 12),
  };
}

export function compactSources(
  sources: Array<ContextReceiptSource | null>,
): ContextReceiptSource[] {
  return sources.filter((source): source is ContextReceiptSource => source !== null);
}
