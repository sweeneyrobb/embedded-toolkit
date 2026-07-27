import type { ApplicationContext } from "./runtime.ts";

export interface Disposable {
  dispose(): void | Promise<void>;
}

export interface Logger {
  debug(message: string, metadata?: unknown): void;
  info(message: string, metadata?: unknown): void;
  warn(message: string, metadata?: unknown): void;
  error(message: string, metadata?: unknown): void;
}

export const consoleLogger: Logger = console;

export interface ServiceKey<T> {
  readonly kind: "service-key";
  readonly name: string;
  readonly token: symbol;
  readonly __type?: T;
}

export function defineServiceKey<T>(name: string): ServiceKey<T> {
  return Object.freeze({ kind: "service-key" as const, name, token: Symbol(name) });
}

export type DependencySpec = Readonly<Record<string, ServiceKey<unknown>>>;
export type ResolveDependencies<T extends DependencySpec> = {
  readonly [K in keyof T]: T[K] extends ServiceKey<infer TValue> ? TValue : never;
};

export interface ServiceSetupContext<TDependencies extends DependencySpec> {
  readonly services: ResolveDependencies<TDependencies>;
  readonly logger: Logger;
}

export interface ServiceDefinition<TService, TDependencies extends DependencySpec = {}> {
  readonly kind: "service";
  readonly key: ServiceKey<TService>;
  readonly dependencies: TDependencies;
  setup(context: ServiceSetupContext<TDependencies>): TService | Promise<TService>;
}

export interface ModuleSession extends Disposable {
  connected?(): void | Promise<void>;
  disconnected?(): void | Promise<void>;
}

export interface ModuleRuntime<TApi> extends Disposable {
  readonly api: TApi;
  createSession(application: ApplicationContext): ModuleSession | Promise<ModuleSession>;
}

export interface ModuleSetupContext<TDependencies extends DependencySpec> {
  readonly services: ResolveDependencies<TDependencies>;
  readonly logger: Logger;
}

export interface ModuleDefinition<
  TNamespace extends string,
  TApi,
  TDependencies extends DependencySpec = {},
> {
  readonly kind: "module";
  readonly namespace: TNamespace;
  readonly version: number;
  readonly dependencies: TDependencies;
  setup(
    context: ModuleSetupContext<TDependencies>,
  ): ModuleRuntime<TApi> | Promise<ModuleRuntime<TApi>>;
}

export function defineService<TService, TDependencies extends DependencySpec = {}>(
  definition: Omit<ServiceDefinition<TService, TDependencies>, "kind">,
): ServiceDefinition<TService, TDependencies> {
  return { kind: "service", ...definition };
}

export function defineModule<
  TNamespace extends string,
  TApi,
  TDependencies extends DependencySpec = {},
>(
  definition: Omit<ModuleDefinition<TNamespace, TApi, TDependencies>, "kind">,
): ModuleDefinition<TNamespace, TApi, TDependencies> {
  return { kind: "module", ...definition };
}
