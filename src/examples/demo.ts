import {
  ActivatorRegistry,
  type ApplicationActivator,
  CommunicationsServiceKey,
  createApplicationBootstrapper,
  createChangeDetectionModule,
  createContributionActivator,
  createInMemoryTransportPair,
  createModuleScriptActivator,
  createNavigationModule,
  createResizeModule,
  createRuntime,
  createToolkitHost,
  DimensionsChanged,
  type IframeApplicationDefinition,
  LocationChanged,
  Measure,
  Navigate,
  SubscribeChanges,
  ValuesChanged,
} from "../../mod.ts";

const sdkRuntime = await createRuntime().build();
const sdkCommunications = sdkRuntime.getService(CommunicationsServiceKey);

const hostRuntime = await createRuntime({
  identity: (instanceId, applicationId) => ({
    instanceId,
    applicationId,
    subject: "demo-user",
    claims: { role: "editor" },
  }),
  permissions: (_identity, capability) =>
    ["credentials:read", "navigation:write"].includes(capability),
  credentials: {
    issue: (_request, identity) => ({
      token: `demo-token-for-${identity.applicationId}`,
      tokenType: "Bearer",
      expiresAt: Date.now() + 60_000,
    }),
  },
})
  .use(createNavigationModule({
    navigate(request, source) {
      console.log(`[host] ${source.applicationId} navigated to ${request.path}`);
    },
  }))
  .use(createResizeModule({
    minHeight: 200,
    maxHeight: 900,
    apply(instanceId, dimensions) {
      console.log(`[host] ${instanceId} resized to`, dimensions);
    },
  }))
  .use(createChangeDetectionModule())
  .build();

const host = createToolkitHost(hostRuntime);
let iframeSdkChannel: ReturnType<typeof sdkCommunications.attach> | undefined;

const iframeActivator: ApplicationActivator<IframeApplicationDefinition> = {
  activate(definition) {
    const [hostTransport, sdkTransport] = createInMemoryTransportPair();
    const connectionId = crypto.randomUUID();
    iframeSdkChannel = sdkCommunications.attach(
      definition.id,
      connectionId,
      sdkTransport,
    );
    return {
      runtime: {
        transport: hostTransport,
        connectionId,
        capabilities: definition.capabilities,
      },
      dispose: () => sdkCommunications.detach(definition.id),
    };
  },
};

const activators = new ActivatorRegistry()
  .register("iframe", iframeActivator)
  .register(
    "contribution",
    createContributionActivator({
      "navigation.menu": {
        activate(definition) {
          console.log("[host] menu contribution installed:", definition.value);
          return () => console.log("[host] menu contribution removed");
        },
      },
    }),
  )
  .register(
    "module-script",
    createModuleScriptActivator({
      baseUrl: import.meta.url,
      allowedOrigins: new Set([new URL(import.meta.url).origin]),
    }),
  );

const bootstrapped = await createApplicationBootstrapper({
  host,
  activators,
}).bootstrap({
  version: 1,
  items: [
    {
      kind: "iframe",
      id: "invoice-editor-1",
      applicationId: "invoice-editor",
      src: "https://apps.example.test/invoices",
      container: "#invoice-editor",
      capabilities: ["navigation", "resize", "change-detection"],
    },
    {
      kind: "contribution",
      id: "billing-menu",
      applicationId: "billing",
      target: "navigation.menu",
      value: { label: "Billing", route: "/billing" },
    },
    {
      kind: "module-script",
      id: "trusted-bundle-1",
      applicationId: "trusted-bundle",
      src: "./example_bundle.ts",
      trust: "host-trusted",
      capabilities: ["navigation"],
      configuration: { feature: "demo" },
    },
  ],
});

if (!iframeSdkChannel) throw new Error("Iframe SDK channel was not created.");
const channel = iframeSdkChannel;

channel.on(LocationChanged, ({ path }) => console.log("[app] location changed:", path));
channel.on(ValuesChanged, ({ values }) => console.log("[app] values changed:", values));
channel.handle(Measure, () => {
  void channel.emit(DimensionsChanged, { width: 640, height: 1_200 });
  return { requested: true };
});

await channel.request(Navigate, { path: "/invoices/42" });
await channel.request(SubscribeChanges, { paths: ["customer.name"] });

await hostRuntime.modules.navigation.locationChanged("invoice-editor-1", "/invoices/42");
await hostRuntime.modules.navigation.locationChanged("trusted-bundle-1", "/bundle-started");
await hostRuntime.modules["change-detection"].publish("customer.name", "Ada");
await hostRuntime.modules.resize.requestMeasurement("invoice-editor-1");

await new Promise((resolve) => setTimeout(resolve, 0));
console.log("[host] active applications:", bootstrapped.applications.length);

await bootstrapped.dispose();
await host.dispose();
await sdkRuntime.dispose();
