import type { Logger } from "../core/component.ts";
import type { Transport } from "../services/transport.ts";

export interface ApplicationDefinition {
  readonly [property: string]: unknown;
  readonly kind: string;
  readonly id: string;
  readonly applicationId: string;
  readonly activation?: "eager" | "on-demand";
  readonly capabilities?: readonly string[];
}

export interface RuntimeActivation {
  readonly transport: Transport;
  readonly connectionId: string;
  readonly capabilities?: readonly string[];
}

export interface ApplicationActivation {
  readonly runtime?: RuntimeActivation;
  connected?(): void | Promise<void>;
  dispose(): void | Promise<void>;
}

export interface ActivationContext {
  readonly logger: Logger;
}

export interface ApplicationActivator<TDefinition extends ApplicationDefinition> {
  activate(
    definition: TDefinition,
    context: ActivationContext,
  ): ApplicationActivation | Promise<ApplicationActivation>;
}

export class ActivatorRegistry {
  readonly #activators = new Map<string, ApplicationActivator<ApplicationDefinition>>();

  register<TDefinition extends ApplicationDefinition>(
    kind: TDefinition["kind"],
    activator: ApplicationActivator<TDefinition>,
  ): this {
    if (this.#activators.has(kind)) {
      throw new Error(`Activator for application kind "${kind}" is already registered.`);
    }
    this.#activators.set(
      kind,
      activator as unknown as ApplicationActivator<ApplicationDefinition>,
    );
    return this;
  }

  resolve<TDefinition extends ApplicationDefinition>(
    definition: TDefinition,
  ): ApplicationActivator<TDefinition> {
    const activator = this.#activators.get(definition.kind);
    if (!activator) {
      throw new Error(`No activator is registered for application kind "${definition.kind}".`);
    }
    return activator as unknown as ApplicationActivator<TDefinition>;
  }

  has(kind: string): boolean {
    return this.#activators.has(kind);
  }
}
