export class ToolkitError extends Error {
  constructor(message: string, readonly code: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ToolkitError";
  }
}

export class MissingDependencyError extends ToolkitError {
  constructor(component: string, dependency: string) {
    super(
      `Component "${component}" requires missing service "${dependency}".`,
      "MISSING_DEPENDENCY",
    );
  }
}

export class ProtocolError extends ToolkitError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, "PROTOCOL_ERROR", options);
  }
}

export class RequestTimeoutError extends ToolkitError {
  constructor(wireName: string, timeoutMs: number) {
    super(`Request "${wireName}" timed out after ${timeoutMs}ms.`, "REQUEST_TIMEOUT");
  }
}
