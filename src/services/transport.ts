export type WireMessage =
  | {
    readonly protocol: "embedded-toolkit";
    readonly protocolVersion: 1;
    readonly type: "event";
    readonly instanceId: string;
    readonly connectionId: string;
    readonly wireName: string;
    readonly definitionVersion: number;
    readonly messageId: string;
    readonly payload: unknown;
  }
  | {
    readonly protocol: "embedded-toolkit";
    readonly protocolVersion: 1;
    readonly type: "request";
    readonly instanceId: string;
    readonly connectionId: string;
    readonly wireName: string;
    readonly definitionVersion: number;
    readonly messageId: string;
    readonly payload: unknown;
  }
  | {
    readonly protocol: "embedded-toolkit";
    readonly protocolVersion: 1;
    readonly type: "response";
    readonly instanceId: string;
    readonly connectionId: string;
    readonly wireName: string;
    readonly definitionVersion: number;
    readonly messageId: string;
    readonly correlationId: string;
    readonly payload?: unknown;
    readonly error?: { readonly code: string; readonly message: string };
  };

export interface Transport {
  send(message: WireMessage): void | Promise<void>;
  subscribe(listener: (message: WireMessage) => void): () => void;
  close(): void | Promise<void>;
}

class InMemoryTransport implements Transport {
  readonly #listeners = new Set<(message: WireMessage) => void>();
  peer?: InMemoryTransport;
  #closed = false;

  send(message: WireMessage): void {
    if (this.#closed) throw new Error("Transport is closed.");
    if (!this.peer || this.peer.#closed) throw new Error("Transport peer is unavailable.");
    const peer = this.peer;
    queueMicrotask(() => {
      for (const listener of peer.#listeners) listener(message);
    });
  }

  subscribe(listener: (message: WireMessage) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  close(): void {
    this.#closed = true;
    this.#listeners.clear();
  }
}

export function createInMemoryTransportPair(): readonly [Transport, Transport] {
  const first = new InMemoryTransport();
  const second = new InMemoryTransport();
  first.peer = second;
  second.peer = first;
  return [first, second] as const;
}

export interface MessageEventLike {
  readonly data: unknown;
  readonly origin: string;
  readonly source: unknown;
}

export interface PostMessageEndpoint {
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface MessageEventSource {
  addEventListener(type: "message", listener: (event: MessageEventLike) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEventLike) => void): void;
}

export function createPostMessageTransport(options: {
  readonly local: MessageEventSource;
  readonly remote: PostMessageEndpoint;
  readonly targetOrigin: string;
  readonly expectedOrigin: string;
  readonly expectedSource?: unknown;
}): Transport {
  const listeners = new Set<(message: WireMessage) => void>();

  const onMessage = (event: MessageEventLike) => {
    if (event.origin !== options.expectedOrigin) return;
    if (options.expectedSource !== undefined && event.source !== options.expectedSource) return;
    if (!isWireMessage(event.data)) return;
    for (const listener of listeners) listener(event.data);
  };

  options.local.addEventListener("message", onMessage);

  return {
    send(message) {
      options.remote.postMessage(message, options.targetOrigin);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      listeners.clear();
      options.local.removeEventListener("message", onMessage);
    },
  };
}

export function isWireMessage(value: unknown): value is WireMessage {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return record.protocol === "embedded-toolkit" &&
    record.protocolVersion === 1 &&
    typeof record.type === "string" &&
    typeof record.instanceId === "string" &&
    typeof record.connectionId === "string" &&
    typeof record.wireName === "string" &&
    typeof record.messageId === "string";
}
