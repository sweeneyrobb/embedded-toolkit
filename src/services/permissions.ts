import { defineService, defineServiceKey } from "../core/component.ts";
import { type ApplicationIdentity, IdentityServiceKey } from "./identity.ts";

export interface PermissionService {
  allows(identity: ApplicationIdentity, capability: string): boolean | Promise<boolean>;
  assert(identity: ApplicationIdentity, capability: string): Promise<void>;
}

export const PermissionServiceKey = defineServiceKey<PermissionService>(
  "@example/services/permissions",
);

export function createPermissionService(
  allows: (identity: ApplicationIdentity, capability: string) => boolean | Promise<boolean> = () =>
    true,
) {
  return defineService({
    key: PermissionServiceKey,
    dependencies: { identity: IdentityServiceKey },
    setup() {
      return {
        allows,
        async assert(identity: ApplicationIdentity, capability: string) {
          if (!(await allows(identity, capability))) {
            throw new Error(
              `Application "${identity.applicationId}" lacks capability "${capability}".`,
            );
          }
        },
      };
    },
  });
}
