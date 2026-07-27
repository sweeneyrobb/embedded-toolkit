export type Direction = "host-to-app" | "app-to-host" | "bidirectional";

export interface EventDefinition<TPayload> {
  readonly kind: "event";
  readonly key: symbol;
  readonly wireName: string;
  readonly version: number;
  readonly direction: Direction;
  readonly validate: (value: unknown) => value is TPayload;
}

export interface RequestDefinition<TRequest, TResponse> {
  readonly kind: "request";
  readonly key: symbol;
  readonly wireName: string;
  readonly version: number;
  readonly direction: Direction;
  readonly validateRequest: (value: unknown) => value is TRequest;
  readonly validateResponse: (value: unknown) => value is TResponse;
}

export function defineEvent<TPayload>(
  wireName: string,
  options: {
    version?: number;
    direction?: Direction;
    validate?: (value: unknown) => value is TPayload;
  } = {},
): EventDefinition<TPayload> {
  return Object.freeze({
    kind: "event" as const,
    key: Symbol(wireName),
    wireName,
    version: options.version ?? 1,
    direction: options.direction ?? "bidirectional",
    validate: options.validate ?? ((_value: unknown): _value is TPayload => true),
  });
}

export function defineRequest<TRequest, TResponse>(
  wireName: string,
  options: {
    version?: number;
    direction?: Direction;
    validateRequest?: (value: unknown) => value is TRequest;
    validateResponse?: (value: unknown) => value is TResponse;
  } = {},
): RequestDefinition<TRequest, TResponse> {
  return Object.freeze({
    kind: "request" as const,
    key: Symbol(wireName),
    wireName,
    version: options.version ?? 1,
    direction: options.direction ?? "bidirectional",
    validateRequest: options.validateRequest ??
      ((_value: unknown): _value is TRequest => true),
    validateResponse: options.validateResponse ??
      ((_value: unknown): _value is TResponse => true),
  });
}

export type AnyDefinition =
  | EventDefinition<unknown>
  | RequestDefinition<unknown, unknown>;

export class DefinitionRegistry {
  readonly #byWireName = new Map<string, AnyDefinition>();

  register<T>(definition: EventDefinition<T>): void;
  register<TRequest, TResponse>(definition: RequestDefinition<TRequest, TResponse>): void;
  register(definition: AnyDefinition): void {
    const existing = this.#byWireName.get(definition.wireName);
    if (existing && existing !== definition) {
      throw new Error(`Definition "${definition.wireName}" is already registered.`);
    }
    this.#byWireName.set(definition.wireName, definition);
  }

  resolve(wireName: string): AnyDefinition | undefined {
    return this.#byWireName.get(wireName);
  }
}
