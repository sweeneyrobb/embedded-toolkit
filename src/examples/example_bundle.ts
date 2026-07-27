import type {
  ModuleScriptApplication,
  ModuleScriptContext,
} from "../host/module_script_activator.ts";
import { LocationChanged, Navigate } from "../modules/navigation.ts";
import { GetCredential } from "../services/credentials.ts";

export async function activate(
  context: ModuleScriptContext,
): Promise<ModuleScriptApplication> {
  const stopLocation = context.sdk.channel.on(LocationChanged, ({ path }) => {
    console.log("[bundle] location changed:", path);
  });

  await context.sdk.channel.request(Navigate, {
    path: "/bundle-started",
  });

  const credential = await context.sdk.channel.request(GetCredential, {
    audience: "bundle-api",
    scopes: ["bundle:read"],
  });

  console.log(
    `[bundle] ${context.applicationId} activated with ${credential.tokenType} credentials`,
  );

  return {
    ready() {
      console.log(`[bundle] ${context.instanceId} ready`);
    },
    dispose() {
      stopLocation();
      console.log(`[bundle] ${context.instanceId} disposed`);
    },
  };
}
