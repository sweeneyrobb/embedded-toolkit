import { defineService, defineServiceKey } from "../core/component.ts";

export interface ApplicationIdentity {
  readonly instanceId: string;
  readonly applicationId: string;
  readonly subject?: string;
  readonly claims: Readonly<Record<string, unknown>>;
}

export interface IdentityService {
  resolve(instanceId: string, applicationId: string): Promise<ApplicationIdentity>;
}

export const IdentityServiceKey = defineServiceKey<IdentityService>(
  "@example/services/identity",
);

export function createIdentityService(
  resolver: (
    instanceId: string,
    applicationId: string,
  ) => ApplicationIdentity | Promise<ApplicationIdentity> = (instanceId, applicationId) => ({
    instanceId,
    applicationId,
    claims: {},
  }),
) {
  return defineService({
    key: IdentityServiceKey,
    dependencies: {},
    setup() {
      return { resolve: resolver };
    },
  });
}
