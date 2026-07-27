import type { EventDefinition, RequestDefinition } from "../contracts/definitions.ts";
import { defineService, defineServiceKey, type Logger } from "../core/component.ts";
import { ProtocolError, RequestTimeoutError } from "../core/errors.ts";
import type { Transport, WireMessage } from "./transport.ts";

export type RequestHandler<TRequest, TResponse> = (
  request: TRequest,
) => TResponse | Promise<TResponse>;

export interface ApplicationChannel {
  emit<T>(definition: EventDefinition<T>, payload: T): Promise<void>;
  on<T>(definition: EventDefinition<T>, listener: (payload: T) => void): () => void;
  request<TRequest, TResponse>(
    definition: RequestDefinition<TRequest, TResponse>,
    request: TRequest,
    options?: { readonly timeoutMs?: number },
  ): Promise<TResponse>;
  handle<TRequest, TResponse>(
    definition: RequestDefinition<TRequest, TResponse>,
    handler: RequestHandler<TRequest, TResponse>,
  ): () => void;
}

export interface CommunicationsService {
  attach(
    instanceId: string,
    connectionId: string,
    transport: Transport,
  ): ApplicationChannel;
  channel(instanceId: string): ApplicationChannel | undefined;
  detach(instanceId: string): Promise<void>;
  dispose(): Promise<void>;
}

export const CommunicationsServiceKey = defineServiceKey<CommunicationsService>(
  "@example/services/communications",
);

interface ConnectionRecord {
  readonly connectionId: string;
  readonly transport: Transport;
  readonly listeners: Map<string, {
    readonly definition: EventDefinition<unknown>;
    readonly callbacks: Set<(payload: unknown) => void>;
  }>;
  readonly requests: Map<string, {
    readonly definition: RequestDefinition<unknown, unknown>;
    readonly resolve: (value: unknown) => void;
    readonly reject: (reason: unknown) => void;
    readonly timeout: number;
  }>;
  readonly handlers: Map<string, {
    readonly definition: RequestDefinition<unknown, unknown>;
    readonly handler: RequestHandler<unknown, unknown>;
  }>;
  unsubscribe: () => void;
}

export interface CommunicationsServiceOptions {
  readonly logger?: Logger;
  readonly defaultRequestTimeoutMs?: number;
}

export function createCommunicationsService(serviceOptions: CommunicationsServiceOptions = {}) {
  return defineService({
    key: CommunicationsServiceKey,
    dependencies: {},
    setup({ logger: runtimeLogger }) {
      const log = serviceOptions.logger ?? runtimeLogger;
      const connections = new Map<string, ConnectionRecord>();

      const service: CommunicationsService = {
        attach(instanceId, connectionId, transport) {
          if (connections.has(instanceId)) {
            throw new Error(`Application "${instanceId}" already has a connection.`);
          }

          const record: ConnectionRecord = {
            connectionId,
            transport,
            listeners: new Map(),
            requests: new Map(),
            handlers: new Map(),
            unsubscribe: () => {},
          };
          record.unsubscribe = transport.subscribe((message) => {
            void receive(record, message, log);
          });
          connections.set(instanceId, record);

          return createChannel(instanceId, record);
        },

        channel(instanceId) {
          const record = connections.get(instanceId);
          return record ? createChannel(instanceId, record) : undefined;
        },

        async detach(instanceId) {
          const record = connections.get(instanceId);
          if (!record) return;
          connections.delete(instanceId);
          record.unsubscribe();
          for (const pending of record.requests.values()) {
            clearTimeout(pending.timeout);
            pending.reject(new Error(`Application "${instanceId}" disconnected.`));
          }
          await record.transport.close();
        },

        async dispose() {
          await Promise.all([...connections.keys()].map((id) => service.detach(id)));
        },
      };

      function createChannel(instanceId: string, record: ConnectionRecord): ApplicationChannel {
        return {
          async emit(definition, payload) {
            await record.transport.send(envelope(record, instanceId, {
              type: "event",
              definition,
              payload,
            }));
          },
          on(definition, listener) {
            const registration = record.listeners.get(definition.wireName) ?? {
              definition: definition as EventDefinition<unknown>,
              callbacks: new Set<(payload: unknown) => void>(),
            };
            registration.callbacks.add(listener as (payload: unknown) => void);
            record.listeners.set(definition.wireName, registration);
            return () => registration.callbacks.delete(listener as (payload: unknown) => void);
          },
          request(definition, payload, options = {}) {
            const messageId = crypto.randomUUID();
            const timeoutMs = options.timeoutMs ?? serviceOptions.defaultRequestTimeoutMs ?? 5_000;
            return new Promise((resolve, reject) => {
              const timeout = setTimeout(() => {
                record.requests.delete(messageId);
                reject(new RequestTimeoutError(definition.wireName, timeoutMs));
              }, timeoutMs);
              record.requests.set(messageId, {
                definition: definition as RequestDefinition<unknown, unknown>,
                resolve: resolve as (value: unknown) => void,
                reject,
                timeout,
              });
              Promise.resolve(record.transport.send({
                ...baseEnvelope(record, instanceId, definition, messageId),
                type: "request",
                payload,
              })).catch(reject);
            });
          },
          handle(definition, handler) {
            if (record.handlers.has(definition.wireName)) {
              throw new Error(`Handler for "${definition.wireName}" is already registered.`);
            }
            record.handlers.set(definition.wireName, {
              definition: definition as RequestDefinition<unknown, unknown>,
              handler: handler as RequestHandler<unknown, unknown>,
            });
            return () => record.handlers.delete(definition.wireName);
          },
        };
      }

      return service;
    },
  });
}

function baseEnvelope(
  record: ConnectionRecord,
  instanceId: string,
  definition: EventDefinition<unknown> | RequestDefinition<unknown, unknown>,
  messageId = crypto.randomUUID(),
) {
  return {
    protocol: "embedded-toolkit" as const,
    protocolVersion: 1 as const,
    instanceId,
    connectionId: record.connectionId,
    wireName: definition.wireName,
    definitionVersion: definition.version,
    messageId,
  };
}

function envelope(
  record: ConnectionRecord,
  instanceId: string,
  value: {
    type: "event";
    definition: EventDefinition<unknown>;
    payload: unknown;
  },
): WireMessage {
  return {
    ...baseEnvelope(record, instanceId, value.definition),
    type: value.type,
    payload: value.payload,
  };
}

async function receive(
  record: ConnectionRecord,
  message: WireMessage,
  logger: Logger,
): Promise<void> {
  if (message.connectionId !== record.connectionId) return;

  if (message.type === "response") {
    const pending = record.requests.get(message.correlationId);
    if (!pending) return;
    record.requests.delete(message.correlationId);
    clearTimeout(pending.timeout);
    if (message.error) {
      pending.reject(new ProtocolError(message.error.message));
    } else if (!pending.definition.validateResponse(message.payload)) {
      pending.reject(new ProtocolError(`Invalid response for "${message.wireName}".`));
    } else {
      pending.resolve(message.payload);
    }
    return;
  }

  if (message.type === "request") {
    const registration = record.handlers.get(message.wireName);
    if (!registration) return;
    let response: WireMessage;
    try {
      if (!registration.definition.validateRequest(message.payload)) {
        throw new ProtocolError(`Invalid request for "${message.wireName}".`);
      }
      const payload = await registration.handler(message.payload);
      response = {
        ...message,
        type: "response",
        messageId: crypto.randomUUID(),
        correlationId: message.messageId,
        payload,
      };
    } catch (error) {
      response = {
        ...message,
        type: "response",
        messageId: crypto.randomUUID(),
        correlationId: message.messageId,
        payload: undefined,
        error: {
          code: error instanceof ProtocolError ? error.code : "HANDLER_ERROR",
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }
    await record.transport.send(response);
    return;
  }

  const registration = record.listeners.get(message.wireName);
  if (!registration || !registration.definition.validate(message.payload)) return;
  for (const listener of registration.callbacks) {
    try {
      listener(message.payload);
    } catch (error) {
      logger.error(`Event listener failed for "${message.wireName}".`, error);
    }
  }
}
