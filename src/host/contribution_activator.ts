import type { ContributionDefinition } from "../bootstrapper/application_bootstrapper.ts";
import type { ApplicationActivator } from "./activation.ts";

export interface ContributionTarget {
  activate(
    definition: ContributionDefinition,
  ): void | (() => void) | Promise<void | (() => void)>;
}

export function createContributionActivator(
  targets: Readonly<Record<string, ContributionTarget>>,
): ApplicationActivator<ContributionDefinition> {
  return {
    activate(definition) {
      const target = targets[definition.target];
      if (!target) {
        throw new Error(`No contribution target is registered for "${definition.target}".`);
      }

      let cleanup: void | (() => void);
      return {
        async connected() {
          cleanup = await target.activate(definition);
        },
        dispose() {
          cleanup?.();
        },
      };
    },
  };
}
