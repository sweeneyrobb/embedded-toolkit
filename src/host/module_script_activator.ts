import type { ApplicationChannel } from "../services/communications.ts";
import { CommunicationsServiceKey } from "../services/communications.ts";
import { type BuiltRuntime, createRuntime } from "../core/runtime.ts";
import { createInMemoryTransportPair } from "../services/transport.ts";
import type { ApplicationActivator, ApplicationDefinition } from "./activation.ts";

export interface ModuleScriptApplicationDefinition extends ApplicationDefinition {
  readonly kind: "module-script";
  readonly src: string;
  readonly trust: "host-trusted";
  readonly configuration?: unknown;
}

export interface EmbeddedSdk {
  readonly instanceId: string;
  readonly applicationId: string;
  readonly channel: ApplicationChannel;
  dispose(): Promise<void>;
}

export interface ModuleScriptContext {
  readonly instanceId: string;
  readonly applicationId: string;
  readonly configuration: unknown;
  readonly sdk: EmbeddedSdk;
}

export interface ModuleScriptApplication {
  ready?(): void | Promise<void>;
  dispose(): void | Promise<void>;
}

export interface ModuleScriptModule {
  activate(
    context: ModuleScriptContext,
  ): ModuleScriptApplication | Promise<ModuleScriptApplication>;
}

export type ModuleScriptLoader = (url: string) => Promise<unknown>;

export interface ModuleScriptActivatorOptions {
  readonly baseUrl?: string;
  readonly allowedOrigins?: ReadonlySet<string>;
  readonly load?: ModuleScriptLoader;
}

export function createModuleScriptActivator(
  options: ModuleScriptActivatorOptions = {},
): ApplicationActivator<ModuleScriptApplicationDefinition> {
  const baseUrl = options.baseUrl ?? globalThis.location?.href;
  if (!baseUrl) {
    throw new Error("A baseUrl is required outside a browser environment.");
  }

  const baseOrigin = new URL(baseUrl).origin;
  const allowedOrigins = options.allowedOrigins ?? new Set([baseOrigin]);
  const load = options.load ?? ((url: string) => import(url));

  return {
    async activate(definition) {
      if (definition.trust !== "host-trusted") {
        throw new Error(
          `Module-script application "${definition.id}" must explicitly declare host-trusted.`,
        );
      }

      const source = new URL(definition.src, baseUrl);
      if (!allowedOrigins.has(source.origin)) {
        throw new Error(
          `Module-script origin "${source.origin}" is not in the trusted origin allowlist.`,
        );
      }

      const loaded = assertModuleScriptModule(
        await load(source.href),
        definition.id,
      );
      const [hostTransport, sdkTransport] = createInMemoryTransportPair();
      const connectionId = crypto.randomUUID();
      const sdkRuntime = await createRuntime().build();
      const sdkChannel = sdkRuntime.getService(CommunicationsServiceKey).attach(
        definition.id,
        connectionId,
        sdkTransport,
      );
      const sdk = createSdk(
        definition.id,
        definition.applicationId,
        sdkChannel,
        sdkRuntime,
      );

      let application: ModuleScriptApplication | undefined;
      let disposed = false;

      return {
        runtime: {
          transport: hostTransport,
          connectionId,
          capabilities: definition.capabilities,
        },

        async connected() {
          application = await loaded.activate({
            instanceId: definition.id,
            applicationId: definition.applicationId,
            configuration: definition.configuration,
            sdk,
          });
          await application.ready?.();
        },

        async dispose() {
          if (disposed) return;
          disposed = true;
          await application?.dispose();
          await sdk.dispose();
        },
      };
    },
  };
}

function createSdk(
  instanceId: string,
  applicationId: string,
  channel: ApplicationChannel,
  runtime: BuiltRuntime<Record<string, unknown>>,
): EmbeddedSdk {
  return Object.freeze({
    instanceId,
    applicationId,
    channel,
    dispose: () => runtime.dispose(),
  });
}

function assertModuleScriptModule(
  value: unknown,
  applicationId: string,
): ModuleScriptModule {
  if (
    !value ||
    typeof value !== "object" ||
    !("activate" in value) ||
    typeof value.activate !== "function"
  ) {
    throw new Error(
      `Module-script application "${applicationId}" must export an activate(context) function.`,
    );
  }
  return value as ModuleScriptModule;
}
