import type {
  BuiltRuntime,
  RuntimeApplication,
  RuntimeApplicationHandle,
} from "../core/runtime.ts";
import { CommunicationsServiceKey } from "../services/communications.ts";
import { type CredentialService, CredentialServiceKey } from "../services/credentials.ts";
import type { ApplicationActivation, ApplicationDefinition } from "./activation.ts";

export type HostedApplicationState =
  | "created"
  | "activating"
  | "active"
  | "failed"
  | "disposed";

export interface HostedApplication {
  readonly id: string;
  readonly applicationId: string;
  readonly kind: string;
  readonly state: HostedApplicationState;
  readonly runtime?: RuntimeApplication;
}

export interface HostedApplicationHandle {
  readonly id: string;
  snapshot(): HostedApplication;
  dispose(): Promise<void>;
}

export interface ToolkitHost {
  register(
    definition: ApplicationDefinition,
    activation: ApplicationActivation,
  ): Promise<HostedApplicationHandle>;
  get(id: string): HostedApplication | undefined;
  list(): readonly HostedApplication[];
  dispose(): Promise<void>;
}

export function createToolkitHost(runtime: BuiltRuntime<Record<string, unknown>>): ToolkitHost {
  const instances = new Map<string, MutableHostedApplication>();
  const communications = runtime.getService(CommunicationsServiceKey);
  let credentials: CredentialService | undefined;
  try {
    credentials = runtime.getService(CredentialServiceKey);
  } catch {
    // Credentials are batteries-included only when an issuer is configured.
  }

  return {
    async register(definition, activation) {
      if (instances.has(definition.id)) {
        await activation.dispose();
        throw new Error(`Hosted application "${definition.id}" already exists.`);
      }

      const instance = new MutableHostedApplication(
        definition.id,
        definition.applicationId,
        definition.kind,
      );
      instances.set(definition.id, instance);
      instance.state = "activating";

      let runtimeHandle: RuntimeApplicationHandle | undefined;
      let unbindCredentials: (() => void) | undefined;

      try {
        if (activation.runtime) {
          const connection = activation.runtime;
          communications.attach(
            definition.id,
            connection.connectionId,
            connection.transport,
          );
          runtimeHandle = await runtime.createApplication({
            id: definition.id,
            applicationId: definition.applicationId,
            capabilities: connection.capabilities ?? definition.capabilities,
          });
          await runtimeHandle.transition("connected", connection.connectionId);
          unbindCredentials = credentials?.bindApplication(
            definition.id,
            definition.applicationId,
          );
          await activation.connected?.();
          await runtimeHandle.transition("ready", connection.connectionId);
        } else {
          await activation.connected?.();
        }

        instance.runtimeHandle = runtimeHandle;
        instance.state = "active";
        instance.cleanup = async () => {
          unbindCredentials?.();
          if (activation.runtime) await communications.detach(definition.id);
          await runtimeHandle?.dispose();
          await activation.dispose();
        };
        return createHandle(instance);
      } catch (error) {
        instance.state = "failed";
        unbindCredentials?.();
        if (activation.runtime) await communications.detach(definition.id);
        await runtimeHandle?.dispose();
        await activation.dispose();
        throw error;
      }
    },

    get(id) {
      return instances.get(id)?.snapshot();
    },

    list() {
      return [...instances.values()].map((instance) => instance.snapshot());
    },

    async dispose() {
      await Promise.all([...instances.values()].map((instance) => instance.dispose()));
      instances.clear();
      await runtime.dispose();
    },
  };

  function createHandle(instance: MutableHostedApplication): HostedApplicationHandle {
    return {
      id: instance.id,
      snapshot: () => instance.snapshot(),
      async dispose() {
        await instance.dispose();
        instances.delete(instance.id);
      },
    };
  }
}

class MutableHostedApplication {
  state: HostedApplicationState = "created";
  runtimeHandle?: RuntimeApplicationHandle;
  cleanup?: () => void | Promise<void>;

  constructor(
    readonly id: string,
    readonly applicationId: string,
    readonly kind: string,
  ) {}

  snapshot(): HostedApplication {
    return Object.freeze({
      id: this.id,
      applicationId: this.applicationId,
      kind: this.kind,
      state: this.state,
      runtime: this.runtimeHandle?.snapshot(),
    });
  }

  async dispose(): Promise<void> {
    if (this.state === "disposed") return;
    await this.cleanup?.();
    this.state = "disposed";
  }
}
