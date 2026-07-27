import { defineEvent, defineRequest } from "../contracts/definitions.ts";
import { defineModule } from "../core/component.ts";
import { CommunicationsServiceKey } from "../services/communications.ts";
import { IdentityServiceKey } from "../services/identity.ts";
import { PermissionServiceKey } from "../services/permissions.ts";

export interface NavigateRequest {
  readonly path: string;
  readonly replace?: boolean;
}

export const Navigate = defineRequest<NavigateRequest, { readonly accepted: boolean }>(
  "@example/navigation/navigate",
  { direction: "app-to-host" },
);
export const LocationChanged = defineEvent<{ readonly path: string }>(
  "@example/navigation/location-changed",
  { direction: "host-to-app" },
);

export interface NavigationApi {
  locationChanged(instanceId: string, path: string): Promise<void>;
}

export function createNavigationModule(options: {
  navigate: (
    request: NavigateRequest,
    source: { readonly instanceId: string; readonly applicationId: string },
  ) => void | Promise<void>;
}) {
  return defineModule({
    namespace: "navigation",
    version: 1,
    dependencies: {
      communications: CommunicationsServiceKey,
      identity: IdentityServiceKey,
      permissions: PermissionServiceKey,
    },
    setup({ services }) {
      return {
        api: {
          async locationChanged(instanceId: string, path: string) {
            const channel = services.communications.channel(instanceId);
            if (!channel) throw new Error(`No channel for "${instanceId}".`);
            await channel.emit(LocationChanged, { path });
          },
        },
        createSession(application) {
          const channel = services.communications.channel(application.id);
          const unsubscribe = channel?.handle(Navigate, async (request) => {
            const identity = await services.identity.resolve(
              application.id,
              application.applicationId,
            );
            await services.permissions.assert(identity, "navigation:write");
            await options.navigate(request, {
              instanceId: application.id,
              applicationId: application.applicationId,
            });
            return { accepted: true };
          });
          return { dispose: () => unsubscribe?.() };
        },
        dispose() {},
      };
    },
  });
}
