/**
 * Mid-run steering for external runtimes whose protocol can inject input into
 * an active turn (Codex `turn/steer`). A runner registers a handler for the
 * session while its turn is live and removes it when the turn ends.
 */
type SteerHandler = (message: string) => Promise<boolean>;

const handlers = new Map<string, SteerHandler>();

export function registerExternalSteer(sessionId: string, handler: SteerHandler): () => void {
  handlers.set(sessionId, handler);
  return () => {
    if (handlers.get(sessionId) === handler) handlers.delete(sessionId);
  };
}

export async function steerExternalRun(sessionId: string, message: string): Promise<boolean> {
  const handler = handlers.get(sessionId);
  if (!handler) return false;
  try {
    return await handler(message);
  } catch {
    return false;
  }
}
