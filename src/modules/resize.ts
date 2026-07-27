import { defineEvent, defineRequest } from "../contracts/definitions.ts";
import { defineModule } from "../core/component.ts";
import { CommunicationsServiceKey } from "../services/communications.ts";

export const DimensionsChanged = defineEvent<{ readonly width: number; readonly height: number }>(
  "@example/resize/dimensions-changed",
  { direction: "app-to-host" },
);
export const Measure = defineRequest<Record<string, never>, { readonly requested: true }>(
  "@example/resize/measure",
  { direction: "host-to-app" },
);

export interface ResizeApi {
  requestMeasurement(instanceId: string): Promise<void>;
}

export function createResizeModule(options: {
  readonly minHeight?: number;
  readonly maxHeight?: number;
  apply(instanceId: string, dimensions: { readonly width: number; readonly height: number }): void;
}) {
  return defineModule({
    namespace: "resize",
    version: 1,
    dependencies: { communications: CommunicationsServiceKey },
    setup({ services }) {
      return {
        api: {
          async requestMeasurement(instanceId: string) {
            const channel = services.communications.channel(instanceId);
            if (!channel) throw new Error(`No channel for "${instanceId}".`);
            await channel.request(Measure, {});
          },
        },
        createSession(application) {
          const unsubscribe = services.communications.channel(application.id)?.on(
            DimensionsChanged,
            ({ width, height }) => {
              const constrained = Math.max(
                options.minHeight ?? 0,
                Math.min(options.maxHeight ?? Number.POSITIVE_INFINITY, height),
              );
              options.apply(application.id, { width, height: constrained });
            },
          );
          return { dispose: () => unsubscribe?.() };
        },
        dispose() {},
      };
    },
  });
}
