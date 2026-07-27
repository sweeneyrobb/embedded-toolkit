import {
  consoleLogger,
  type DependencySpec,
  type Logger,
  type ModuleDefinition,
  type ModuleRuntime,
  type ModuleSession,
  type ServiceDefinition,
  type ServiceKey,
} from "./component.ts";
import { MissingDependencyError } from "./errors.ts";
import {
  type CommunicationsServiceOptions,
  createCommunicationsService,
} from "../services/communications.ts";
import {
  createCredentialService,
  type Credential,
  type CredentialRequest,
} from "../services/credentials.ts";
import { type ApplicationIdentity, createIdentityService } from "../services/identity.ts";
import { createPermissionService } from "../services/permissions.ts";

export type ApplicationState =
  | "created"
  | "activating"
  | "handshaking"
  | "connected"
  | "ready"
  | "failed"
  | "disconnected"
  | "disposed";

export interface ApplicationContext {
  readonly id: string;
  readonly applicationId: string;
  readonly capabilities: ReadonlySet<string>;
  readonly connectionId?: string;
  readonly state: ApplicationState;
}

export interface CreateRuntimeApplication {
  readonly id: string;
  readonly applicationId: string;
  readonly capabilities?: readonly string[];
}

export interface RuntimeApplication {
  readonly id: string;
  readonly applicationId: string;
  readonly capabilities: ReadonlySet<string>;
  readonly state: ApplicationState;
  readonly connectionId?: string;
}

export interface RuntimeApplicationHandle {
  readonly id: string;
  snapshot(): RuntimeApplication;
  transition(state: ApplicationState, connectionId?: string): Promise<void>;
  dispose(): Promise<void>;
}

export interface BuiltRuntime<TApis extends Record<string, unknown>> {
  readonly modules: Readonly<TApis>;
  createApplication(input: CreateRuntimeApplication): Promise<RuntimeApplicationHandle>;
  getApplication(id: string): RuntimeApplication | undefined;
  getService<T>(key: ServiceKey<T>): T;
  capabilities(): Readonly<Record<string, readonly number[]>>;
  dispose(): Promise<void>;
}

type AddApi<T, TNamespace extends string, TApi> =
  & Omit<T, TNamespace>
  & Record<TNamespace, TApi>;

export class RuntimeBuilder<TApis extends Record<string, unknown> = {}> {
  readonly #services: ServiceDefinition<unknown, DependencySpec>[];
  readonly #modules: ModuleDefinition<string, unknown, DependencySpec>[];
  readonly #logger: Logger;
  readonly #systemServiceKeys: ReadonlySet<symbol>;

  constructor(
    options: {
      services?: ServiceDefinition<unknown, DependencySpec>[];
      modules?: ModuleDefinition<string, unknown, DependencySpec>[];
      logger?: Logger;
      systemServiceKeys?: ReadonlySet<symbol>;
    } = {},
  ) {
    this.#services = options.services ?? [];
    this.#modules = options.modules ?? [];
    this.#logger = options.logger ?? consoleLogger;
    this.#systemServiceKeys = options.systemServiceKeys ?? new Set();
  }

  provide<TService, TDependencies extends DependencySpec>(
    service: ServiceDefinition<TService, TDependencies>,
  ): RuntimeBuilder<TApis> {
    if (this.#systemServiceKeys.has(service.key.token)) {
      throw new Error(
        `System service "${service.key.name}" is installed by the runtime and cannot be replaced ` +
          `using provide().`,
      );
    }
    return new RuntimeBuilder({
      services: [...this.#services, service as ServiceDefinition<unknown, DependencySpec>],
      modules: this.#modules,
      logger: this.#logger,
      systemServiceKeys: this.#systemServiceKeys,
    });
  }

  use<TNamespace extends string, TApi, TDependencies extends DependencySpec>(
    module: ModuleDefinition<TNamespace, TApi, TDependencies>,
  ): RuntimeBuilder<AddApi<TApis, TNamespace, TApi>> {
    return new RuntimeBuilder({
      services: this.#services,
      modules: [...this.#modules, module as ModuleDefinition<string, unknown, DependencySpec>],
      logger: this.#logger,
      systemServiceKeys: this.#systemServiceKeys,
    });
  }

  async build(): Promise<BuiltRuntime<TApis>> {
    const services = new Map<symbol, unknown>();
    const serviceDisposables: unknown[] = [];

    for (const definition of topologicalServices(this.#services)) {
      if (services.has(definition.key.token)) {
        throw new Error(`Service "${definition.key.name}" is already provided.`);
      }
      const dependencies = resolveDependencies(
        definition.key.name,
        definition.dependencies,
        services,
      );
      const service = await definition.setup({ services: dependencies, logger: this.#logger });
      services.set(definition.key.token, service);
      serviceDisposables.push(service);
    }

    const moduleRuntimes = new Map<string, ModuleRuntime<unknown>>();
    const moduleApis: Record<string, unknown> = {};
    const versions: Record<string, readonly number[]> = {};
    for (const definition of this.#modules) {
      if (moduleRuntimes.has(definition.namespace)) {
        throw new Error(`Module "${definition.namespace}" is already installed.`);
      }
      const dependencies = resolveDependencies(
        definition.namespace,
        definition.dependencies,
        services,
      );
      const runtime = await definition.setup({ services: dependencies, logger: this.#logger });
      moduleRuntimes.set(definition.namespace, runtime);
      moduleApis[definition.namespace] = runtime.api;
      versions[definition.namespace] = [definition.version];
    }

    const applications = new Map<string, MutableApplication>();

    const built: BuiltRuntime<TApis> = {
      modules: Object.freeze(moduleApis) as TApis,
      async createApplication(input) {
        if (applications.has(input.id)) {
          throw new Error(`Application instance "${input.id}" already exists.`);
        }
        const app = new MutableApplication(input);
        applications.set(input.id, app);
        for (const [namespace, runtime] of moduleRuntimes) {
          if (app.capabilities.size > 0 && !app.capabilities.has(namespace)) continue;
          app.sessions.set(namespace, await runtime.createSession(app.snapshot()));
        }
        return {
          id: app.id,
          snapshot: () => app.snapshot(),
          async transition(state, connectionId) {
            await app.transition(state, connectionId);
          },
          async dispose() {
            await app.dispose();
            applications.delete(app.id);
          },
        };
      },
      getApplication(id) {
        return applications.get(id)?.snapshot();
      },
      getService<T>(key: ServiceKey<T>): T {
        if (!services.has(key.token)) throw new Error(`Service "${key.name}" is unavailable.`);
        return services.get(key.token) as T;
      },
      capabilities: () => versions,
      async dispose() {
        await Promise.all([...applications.values()].map((app) => app.dispose()));
        applications.clear();
        for (const runtime of [...moduleRuntimes.values()].reverse()) await runtime.dispose();
        for (const service of serviceDisposables.reverse()) {
          if (isDisposable(service)) await service.dispose();
        }
      },
    };
    return built;
  }
}

class MutableApplication {
  readonly id: string;
  readonly applicationId: string;
  readonly capabilities: ReadonlySet<string>;
  readonly sessions = new Map<string, ModuleSession>();
  state: ApplicationState = "created";
  connectionId?: string;

  constructor(input: CreateRuntimeApplication) {
    this.id = input.id;
    this.applicationId = input.applicationId;
    this.capabilities = new Set(input.capabilities ?? []);
  }

  snapshot(): RuntimeApplication {
    return Object.freeze({
      id: this.id,
      applicationId: this.applicationId,
      capabilities: this.capabilities,
      state: this.state,
      connectionId: this.connectionId,
    });
  }

  async transition(state: ApplicationState, connectionId?: string): Promise<void> {
    const wasConnected = ["connected", "ready"].includes(this.state);
    const willBeConnected = ["connected", "ready"].includes(state);
    this.state = state;
    this.connectionId = connectionId ?? this.connectionId;
    if (!wasConnected && willBeConnected) {
      for (const session of this.sessions.values()) await session.connected?.();
    }
    if (wasConnected && !willBeConnected) {
      for (const session of this.sessions.values()) await session.disconnected?.();
    }
  }

  async dispose(): Promise<void> {
    if (this.state === "disposed") return;
    if (["connected", "ready"].includes(this.state)) {
      for (const session of this.sessions.values()) await session.disconnected?.();
    }
    for (const session of [...this.sessions.values()].reverse()) await session.dispose();
    this.sessions.clear();
    this.state = "disposed";
  }
}

function resolveDependencies(
  component: string,
  spec: DependencySpec,
  services: ReadonlyMap<symbol, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(spec).map(([name, key]) => {
      if (!services.has(key.token)) throw new MissingDependencyError(component, key.name);
      return [name, services.get(key.token)];
    }),
  );
}

function topologicalServices(
  definitions: ServiceDefinition<unknown, DependencySpec>[],
): ServiceDefinition<unknown, DependencySpec>[] {
  const remaining = [...definitions];
  const available = new Set<symbol>();
  const ordered: ServiceDefinition<unknown, DependencySpec>[] = [];
  while (remaining.length > 0) {
    const index = remaining.findIndex((definition) =>
      Object.values(definition.dependencies).every((key) => available.has(key.token))
    );
    if (index < 0) {
      const unresolved = remaining[0];
      const dependency = Object.values(unresolved.dependencies).find((key) =>
        !available.has(key.token)
      );
      throw new MissingDependencyError(unresolved.key.name, dependency?.name ?? "unknown");
    }
    const [definition] = remaining.splice(index, 1);
    ordered.push(definition);
    available.add(definition.key.token);
  }
  return ordered;
}

function isDisposable(value: unknown): value is { dispose(): void | Promise<void> } {
  return !!value && typeof value === "object" && "dispose" in value &&
    typeof value.dispose === "function";
}

export interface RuntimeOptions {
  readonly logger?: Logger;
  readonly communications?: CommunicationsServiceOptions;
  readonly identity?: (
    instanceId: string,
    applicationId: string,
  ) => ApplicationIdentity | Promise<ApplicationIdentity>;
  readonly permissions?: (
    identity: ApplicationIdentity,
    capability: string,
  ) => boolean | Promise<boolean>;
  readonly credentials?: {
    issue(
      request: CredentialRequest,
      identity: ApplicationIdentity,
    ): Credential | Promise<Credential>;
  };
}

export function createRuntime(options: RuntimeOptions = {}): RuntimeBuilder {
  const systemServices: ServiceDefinition<unknown, DependencySpec>[] = [
    createCommunicationsService(options.communications) as ServiceDefinition<
      unknown,
      DependencySpec
    >,
    createIdentityService(options.identity) as ServiceDefinition<unknown, DependencySpec>,
    createPermissionService(options.permissions) as ServiceDefinition<unknown, DependencySpec>,
  ];

  if (options.credentials) {
    systemServices.push(
      createCredentialService(options.credentials.issue) as ServiceDefinition<
        unknown,
        DependencySpec
      >,
    );
  }

  return new RuntimeBuilder({
    logger: options.logger,
    services: systemServices,
    systemServiceKeys: new Set(systemServices.map((service) => service.key.token)),
  });
}
