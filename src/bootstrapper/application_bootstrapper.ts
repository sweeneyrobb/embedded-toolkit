import { consoleLogger, type Logger } from "../core/component.ts";
import type { ActivatorRegistry, ApplicationDefinition } from "../host/activation.ts";
import type { HostedApplicationHandle, ToolkitHost } from "../host/host.ts";

export interface IframeApplicationDefinition extends ApplicationDefinition {
  readonly kind: "iframe";
  readonly src: string;
  readonly container: string;
  readonly sandbox?: readonly string[];
  readonly allow?: string;
}

export interface ContributionDefinition extends ApplicationDefinition {
  readonly kind: "contribution";
  readonly target: string;
  readonly value: unknown;
}

export interface BootstrapManifest {
  readonly version: 1;
  readonly items: readonly ApplicationDefinition[];
}

export interface BootstrapHandle {
  readonly applications: readonly HostedApplicationHandle[];
  activate(id: string): Promise<HostedApplicationHandle>;
  dispose(): Promise<void>;
}

export interface ApplicationBootstrapper {
  bootstrap(manifest: BootstrapManifest): Promise<BootstrapHandle>;
}

export function createApplicationBootstrapper(options: {
  readonly host: ToolkitHost;
  readonly activators: ActivatorRegistry;
  readonly logger?: Logger;
  readonly onError?: (error: unknown, definition: ApplicationDefinition) => void;
}): ApplicationBootstrapper {
  const logger = options.logger ?? consoleLogger;

  return {
    async bootstrap(manifest) {
      validateManifest(manifest);
      const definitions = new Map(manifest.items.map((item) => [item.id, item]));
      const handles = new Map<string, HostedApplicationHandle>();

      const activate = async (id: string): Promise<HostedApplicationHandle> => {
        const existing = handles.get(id);
        if (existing) return existing;

        const definition = definitions.get(id);
        if (!definition) throw new Error(`Unknown bootstrap item "${id}".`);

        try {
          const activator = options.activators.resolve(definition);
          const activation = await activator.activate(definition, { logger });
          const handle = await options.host.register(definition, activation);
          handles.set(id, handle);
          return handle;
        } catch (error) {
          options.onError?.(error, definition);
          throw error;
        }
      };

      for (const definition of manifest.items) {
        if (definition.activation !== "on-demand") await activate(definition.id);
      }

      return {
        get applications() {
          return [...handles.values()];
        },
        activate,
        async dispose() {
          await Promise.all([...handles.values()].map((handle) => handle.dispose()));
          handles.clear();
        },
      };
    },
  };
}

function validateManifest(manifest: BootstrapManifest): void {
  if (manifest.version !== 1) {
    throw new Error(`Unsupported manifest version "${manifest.version}".`);
  }

  const ids = new Set<string>();
  for (const item of manifest.items) {
    if (!item.id || !item.applicationId || !item.kind) {
      throw new Error("Manifest items require kind, id, and applicationId.");
    }
    if (ids.has(item.id)) throw new Error(`Duplicate manifest item "${item.id}".`);
    ids.add(item.id);
  }
}
