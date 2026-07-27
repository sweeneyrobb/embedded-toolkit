import {
  ActivatorRegistry,
  type ApplicationActivator,
  CommunicationsServiceKey,
  createApplicationBootstrapper,
  createContributionActivator,
  createInMemoryTransportPair,
  createRuntime,
  createToolkitHost,
  type IframeApplicationDefinition,
} from "../mod.ts";

Deno.test("bootstrapper activates embedded applications and host-only contributions", async () => {
  const sdkRuntime = await createRuntime().build();
  const runtime = await createRuntime().build();
  const host = createToolkitHost(runtime);
  let contributionActive = false;

  const iframeActivator: ApplicationActivator<IframeApplicationDefinition> = {
    activate(definition) {
      const [hostTransport, sdkTransport] = createInMemoryTransportPair();
      const connectionId = crypto.randomUUID();
      sdkRuntime.getService(CommunicationsServiceKey).attach(
        definition.id,
        connectionId,
        sdkTransport,
      );
      return {
        runtime: {
          transport: hostTransport,
          connectionId,
        },
        dispose: () => sdkRuntime.getService(CommunicationsServiceKey).detach(definition.id),
      };
    },
  };

  const activators = new ActivatorRegistry()
    .register("iframe", iframeActivator)
    .register(
      "contribution",
      createContributionActivator({
        menu: {
          activate() {
            contributionActive = true;
            return () => {
              contributionActive = false;
            };
          },
        },
      }),
    );

  const bootstrapper = createApplicationBootstrapper({
    host,
    activators,
  });

  const handle = await bootstrapper.bootstrap({
    version: 1,
    items: [
      {
        kind: "iframe",
        id: "app-1",
        applicationId: "app",
        src: "https://example.test",
        container: "#app",
      },
      {
        kind: "contribution",
        id: "menu-1",
        applicationId: "menu",
        target: "menu",
        value: { label: "Example" },
      },
      {
        kind: "iframe",
        id: "lazy-1",
        applicationId: "lazy",
        src: "https://example.test/lazy",
        container: "#lazy",
        activation: "on-demand",
      },
    ],
  });

  assertEquals(handle.applications.length, 2);
  assertEquals(contributionActive, true);
  await handle.activate("lazy-1");
  assertEquals(handle.applications.length, 3);
  await handle.dispose();
  assertEquals(contributionActive, false);
  await host.dispose();
  await sdkRuntime.dispose();
});

function assertEquals<T>(actual: T, expected: T): void {
  if (actual !== expected) throw new Error(`Expected ${expected}, received ${actual}.`);
}
