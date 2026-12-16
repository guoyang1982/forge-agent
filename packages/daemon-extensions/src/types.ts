import type { SubjectRef } from "@forge/protocol";
import type { Database } from "@forge/store";
import type { SocialPublishService } from "@forge/connectors";

export interface PublishExtensionRuntime {
  service: SocialPublishService;
  subject: SubjectRef;
  db: Database;
}

export interface DaemonExtensionContext {
  publish?: PublishExtensionRuntime;
  media?: {
    generate(args: Record<string, unknown>): Promise<string>;
  };
}

export interface DaemonExtensionTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  scopes: string[];
  /** When false, registerDaemonExtensionTools skips this tool for the given ctx. */
  isAvailable: (ctx: DaemonExtensionContext) => boolean;
  execute: (
    args: Record<string, unknown>,
    ctx: DaemonExtensionContext,
  ) => Promise<string>;
}
