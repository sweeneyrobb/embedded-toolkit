import { defineRequest } from "../contracts/definitions.ts";
import { defineService, defineServiceKey } from "../core/component.ts";
import { CommunicationsServiceKey } from "./communications.ts";
import { type ApplicationIdentity, IdentityServiceKey } from "./identity.ts";
import { PermissionServiceKey } from "./permissions.ts";

export interface CredentialRequest {
  readonly audience: string;
  readonly scopes: readonly string[];
}

export interface Credential {
  readonly token: string;
  readonly expiresAt: number;
  readonly tokenType: "Bearer";
}

export const GetCredential = defineRequest<CredentialRequest, Credential>(
  "@example/platform/credentials/get",
  {
    direction: "app-to-host",
    validateRequest: (value): value is CredentialRequest =>
      !!value && typeof value === "object" &&
      typeof (value as CredentialRequest).audience === "string" &&
      Array.isArray((value as CredentialRequest).scopes),
    validateResponse: (value): value is Credential =>
      !!value && typeof value === "object" &&
      typeof (value as Credential).token === "string" &&
      typeof (value as Credential).expiresAt === "number",
  },
);

export interface CredentialService {
  bindApplication(instanceId: string, applicationId: string): () => void;
}

export const CredentialServiceKey = defineServiceKey<CredentialService>(
  "@example/services/credentials",
);

export function createCredentialService(
  issue: (
    request: CredentialRequest,
    identity: ApplicationIdentity,
  ) => Credential | Promise<Credential>,
) {
  return defineService({
    key: CredentialServiceKey,
    dependencies: {
      communications: CommunicationsServiceKey,
      identity: IdentityServiceKey,
      permissions: PermissionServiceKey,
    },
    setup({ services }) {
      return {
        bindApplication(instanceId: string, applicationId: string) {
          const channel = services.communications.channel(instanceId);
          if (!channel) throw new Error(`No channel for application "${instanceId}".`);
          return channel.handle(GetCredential, async (request) => {
            const identity = await services.identity.resolve(instanceId, applicationId);
            await services.permissions.assert(identity, "credentials:read");
            return await issue(request, identity);
          });
        },
      };
    },
  });
}
