import type { IframeApplicationDefinition } from "../bootstrapper/application_bootstrapper.ts";
import { createPostMessageTransport } from "../services/transport.ts";
import type { MessageEventSource, PostMessageEndpoint } from "../services/transport.ts";
import type { ApplicationActivator } from "./activation.ts";

export interface IframeActivatorOptions {
  readonly root?: ParentNode;
  readonly handshakeTimeoutMs?: number;
  readonly instanceIdParameter?: string;
}

interface HelloMessage {
  readonly protocol: "embedded-toolkit";
  readonly protocolVersion: 1;
  readonly type: "hello";
  readonly instanceId: string;
  readonly connectionId: string;
  readonly capabilities?: readonly string[];
}

export function createIframeActivator(
  options: IframeActivatorOptions = {},
): ApplicationActivator<IframeApplicationDefinition> {
  const browserWindow = globalThis as unknown as Window & typeof globalThis;
  const root = options.root ?? document;
  const timeoutMs = options.handshakeTimeoutMs ?? 10_000;
  const instanceIdParameter = options.instanceIdParameter ?? "toolkitInstanceId";

  return {
    activate(definition) {
      return new Promise((resolve, reject) => {
        const container = root.querySelector(definition.container);
        if (!(container instanceof HTMLElement)) {
          reject(
            new Error(
              `Container "${definition.container}" was not found for "${definition.id}".`,
            ),
          );
          return;
        }

        const source = new URL(definition.src, browserWindow.location.href);
        source.searchParams.set(instanceIdParameter, definition.id);

        const iframe = document.createElement("iframe");
        iframe.src = source.href;
        iframe.dataset.toolkitInstanceId = definition.id;
        if (definition.allow) iframe.allow = definition.allow;
        if (definition.sandbox) {
          for (const token of definition.sandbox) iframe.sandbox.add(token);
        }

        let settled = false;
        const timeout = browserWindow.setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanupHandshake();
          iframe.remove();
          reject(
            new Error(
              `Iframe application "${definition.id}" did not complete its handshake ` +
                `within ${timeoutMs}ms.`,
            ),
          );
        }, timeoutMs);

        const onMessage = (event: MessageEvent) => {
          if (settled) return;
          if (event.source !== iframe.contentWindow) return;
          if (event.origin !== source.origin) return;
          if (!isHello(event.data, definition.id)) return;

          settled = true;
          cleanupHandshake();

          const contentWindow = iframe.contentWindow;
          if (!contentWindow) {
            iframe.remove();
            reject(new Error(`Iframe application "${definition.id}" has no content window.`));
            return;
          }

          const transport = createPostMessageTransport({
            local: browserWindow as unknown as MessageEventSource,
            remote: contentWindow as unknown as PostMessageEndpoint,
            targetOrigin: source.origin,
            expectedOrigin: source.origin,
            expectedSource: contentWindow,
          });

          resolve({
            runtime: {
              transport,
              connectionId: event.data.connectionId,
              capabilities: event.data.capabilities ?? definition.capabilities,
            },
            async dispose() {
              await transport.close();
              iframe.remove();
            },
          });
        };

        function cleanupHandshake(): void {
          browserWindow.clearTimeout(timeout);
          browserWindow.removeEventListener("message", onMessage);
        }

        browserWindow.addEventListener("message", onMessage);
        container.appendChild(iframe);
      });
    },
  };
}

function isHello(value: unknown, instanceId: string): value is HelloMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Record<string, unknown>;
  return message.protocol === "embedded-toolkit" &&
    message.protocolVersion === 1 &&
    message.type === "hello" &&
    message.instanceId === instanceId &&
    typeof message.connectionId === "string" &&
    (message.capabilities === undefined || Array.isArray(message.capabilities));
}
