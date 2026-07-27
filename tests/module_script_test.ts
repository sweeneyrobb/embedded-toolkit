import {
  ActivatorRegistry,
  createApplicationBootstrapper,
  createModuleScriptActivator,
  createNavigationModule,
  createRuntime,
  createToolkitHost,
  type ModuleScriptContext,
  Navigate,
} from "../mod.ts";

Deno.test("module-script activator loads a trusted bundle and supplies a working SDK", async () => {
  let navigatedTo: string | undefined;
  let disposed = false;

  const runtime = await createRuntime({
    permissions: () => true,
  }).use(createNavigationModule({
    navigate(request) {
      navigatedTo = request.path;
    },
  })).build();
  const host = createToolkitHost(runtime);

  const bundle = {
    async activate(context: ModuleScriptContext) {
      await context.sdk.channel.request(Navigate, { path: "/from-bundle" });
      return {
        dispose() {
          disposed = true;
        },
      };
    },
  };

  const activators = new ActivatorRegistry().register(
    "module-script",
    createModuleScriptActivator({
      baseUrl: "https://trusted.example/page",
      allowedOrigins: new Set(["https://trusted.example"]),
      load: () => Promise.resolve(bundle),
    }),
  );

  const handle = await createApplicationBootstrapper({
    host,
    activators,
  }).bootstrap({
    version: 1,
    items: [{
      kind: "module-script",
      id: "bundle-1",
      applicationId: "bundle",
      src: "/bundle.js",
      trust: "host-trusted",
      capabilities: ["navigation"],
    }],
  });

  assertEquals(navigatedTo, "/from-bundle");
  assertEquals(handle.applications[0].snapshot().runtime?.state, "ready");
  await handle.dispose();
  assertEquals(disposed, true);
  await host.dispose();
});

Deno.test("module-script activator rejects an untrusted origin", async () => {
  const activator = createModuleScriptActivator({
    baseUrl: "https://trusted.example/page",
    allowedOrigins: new Set(["https://trusted.example"]),
    load: () => Promise.resolve({ activate() {} }),
  });

  let caught: unknown;
  try {
    await activator.activate({
      kind: "module-script",
      id: "bundle-1",
      applicationId: "bundle",
      src: "https://untrusted.example/bundle.js",
      trust: "host-trusted",
    }, {
      logger: console,
    });
  } catch (error) {
    caught = error;
  }

  if (!(caught instanceof Error) || !caught.message.includes("trusted origin")) {
    throw new Error("Expected the untrusted origin to be rejected.");
  }
});

function assertEquals<T>(actual: T, expected: T): void {
  if (actual !== expected) throw new Error(`Expected ${expected}, received ${actual}.`);
}
