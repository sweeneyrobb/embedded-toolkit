import { defineEvent, defineRequest } from "../contracts/definitions.ts";
import { defineModule } from "../core/component.ts";
import { CommunicationsServiceKey } from "../services/communications.ts";

export const SubscribeChanges = defineRequest<
  { readonly paths: readonly string[] },
  { readonly subscribed: readonly string[] }
>("@example/change-detection/subscribe", { direction: "app-to-host" });

export const ValuesChanged = defineEvent<{
  readonly values: Readonly<Record<string, unknown>>;
  readonly changedPaths: readonly string[];
}>("@example/change-detection/values-changed", { direction: "host-to-app" });

export interface ChangeDetectionApi {
  publish(path: string, value: unknown, targetInstanceId?: string): Promise<void>;
  subscriptions(instanceId: string): readonly string[];
}

export function createChangeDetectionModule() {
  return defineModule({
    namespace: "change-detection",
    version: 1,
    dependencies: { communications: CommunicationsServiceKey },
    setup({ services }) {
      const subscriptions = new Map<string, Set<string>>();
      return {
        api: {
          async publish(path: string, value: unknown, targetInstanceId?: string) {
            const targets = targetInstanceId ? [targetInstanceId] : [...subscriptions.keys()];
            await Promise.all(targets.map(async (instanceId) => {
              if (!subscriptions.get(instanceId)?.has(path)) return;
              await services.communications.channel(instanceId)?.emit(ValuesChanged, {
                values: { [path]: value },
                changedPaths: [path],
              });
            }));
          },
          subscriptions(instanceId: string) {
            return [...(subscriptions.get(instanceId) ?? [])];
          },
        },
        createSession(application) {
          const paths = new Set<string>();
          subscriptions.set(application.id, paths);
          const unsubscribe = services.communications.channel(application.id)?.handle(
            SubscribeChanges,
            ({ paths: requestedPaths }) => {
              for (const path of requestedPaths) paths.add(path);
              return { subscribed: [...paths] };
            },
          );
          return {
            dispose() {
              unsubscribe?.();
              subscriptions.delete(application.id);
            },
          };
        },
        dispose() {
          subscriptions.clear();
        },
      };
    },
  });
}
