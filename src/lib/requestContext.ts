import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestClientContext {
  ipAddress: string;
  userAgent: string;
}

const requestClientStorage = new AsyncLocalStorage<RequestClientContext>();

export function runWithClientRequestContext<T>(
  ctx: RequestClientContext,
  fn: () => T,
): T {
  return requestClientStorage.run(ctx, fn);
}

/**
 * Extracts client IP and User-Agent from Node AsyncLocalStorage request context.
 * Never defaults or hardcodes to '127.0.0.1' or loopback addresses.
 */
export function getClientRequestContext(): RequestClientContext {
  const stored = requestClientStorage.getStore();
  if (stored) {
    return stored;
  }
  return {
    ipAddress: "0.0.0.0",
    userAgent: "SchoolMitra Server",
  };
}
