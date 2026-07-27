# Embedded Toolkit Architecture (Deno)

A runnable reference implementation of a small embedded-application platform. It keeps host
orchestration, runtime semantics, services, extension modules, transports, and iframe SDK-facing
communication separate.

The project targets Deno 2.x and has no third-party dependencies.

## What is included

- A batteries-included runtime kernel with immutable `provide(service)` and `use(module)` APIs
- Automatically installed, sealed communications, identity, and permissions system services
- Explicit, validated service dependencies and dependency-ordered setup
- `definition -> setup(context) -> runtime -> per-application session` lifecycles
- Host-owned application instances separated from runtime-owned logical applications
- An activator registry supporting iframe, host contribution, and trusted module-script kinds
- Eager and on-demand activation
- Application and connection identities kept separate
- Typed event and request definitions with canonical wire names and local symbol keys
- Request/response correlation, validation, errors, and timeouts
- Scoped application channels
- In-memory and `postMessage`-style transport adapters
- Communications, identity, permissions, and privileged credentials services
- Navigation, resize, and change-detection modules
- Runtime and hosted-application lifecycle states and deterministic disposal
- A complete host/SDK demonstration and automated tests

## Architecture

```text
JSON manifest
    |
    v
ApplicationBootstrapper ------ activation policy / orchestration
    |
    v
ToolkitHost ------------------ iframe, DOM, menu, and other host effects
    |
    +---- HostedApplication (physical/environment-facing instance)
    |
    v
Runtime kernel --------------- composition, logical applications, lifecycle
    |
    +---- Services
    |       communications -> transport adapter
    |       identity
    |       permissions
    |       credentials (privileged)
    |
    +---- Module runtimes
            navigation
            resize
            change detection
                |
                +---- one module session per runtime application
```

The bootstrapper owns the workflow. Activators supplied by the host own environment-specific
effects. The runtime owns platform semantics after an application becomes a runtime participant.

## Run it

```sh
deno task check
deno task lint
deno task test
deno task demo
```

The demo creates an in-memory host/SDK connection and exercises navigation, change subscriptions,
credential acquisition, resize constraints, a host-only menu contribution, and teardown.

## Composition

```ts
const runtime = await createRuntime()
  // Optional domain services still use provide().
  .provide(customDomainService)
  .use(createNavigationModule({ navigate }))
  .use(createResizeModule({ apply }))
  .use(createChangeDetectionModule())
  .build();
```

System behavior is configured when the runtime is created:

```ts
const runtime = await createRuntime({
  communications: {
    defaultRequestTimeoutMs: 8_000,
  },
  identity: resolveApplicationIdentity,
  permissions: permissionPolicy,
  credentials: {
    issue: issueApplicationCredential,
  },
})
  .use(createNavigationModule({ navigate }))
  .build();
```

Consumers do not install communications, identity, or permissions. The runtime installs them before
ordinary services and prevents accidental replacement through `provide()`. Credentials are installed
as a privileged system service only when an issuer is configured.

Services and modules use the same setup boundary, but have different roles:

- Services provide reusable platform capabilities.
- Modules provide application-facing functionality.
- Privilege is controlled by which service contracts a component receives, not by unrestricted
  access to a service locator.

Each module declares dependencies:

```ts
defineModule({
  namespace: "navigation",
  version: 1,
  dependencies: {
    communications: CommunicationsServiceKey,
    identity: IdentityServiceKey,
    permissions: PermissionServiceKey,
  },
  setup({ services }) {
    // services is fully initialized and non-null.
    return {
      api: hostFacingApi,
      createSession(application) {
        // Per-application state belongs here.
        return moduleSession;
      },
      dispose() {},
    };
  },
});
```

The builder rejects missing services and duplicate registrations before applications are created.

## Typed messages

The public contract combines a typed definition object with two identities:

```ts
const LocationChanged = defineEvent<{ path: string }>(
  "@example/navigation/location-changed",
);
```

- `LocationChanged.key` is a local `symbol` suitable for in-memory identity.
- `LocationChanged.wireName` is a canonical string suitable for structured cloning and
  `postMessage`.
- The payload type is inferred by `channel.emit`, `channel.on`, `channel.request`, and
  `channel.handle`.

Incoming requests and responses can define runtime validators. Unknown wire messages are not blindly
interned into the global symbol registry.

## Transport boundary

`Transport` is intentionally small:

```ts
interface Transport {
  send(message: WireMessage): void | Promise<void>;
  subscribe(listener: (message: WireMessage) => void): () => void;
  close(): void | Promise<void>;
}
```

Use `createInMemoryTransportPair()` in tests. In a browser, use `createPostMessageTransport(...)`,
which checks the expected origin and optionally the expected window source before accepting a wire
message. Production code should always use an exact origin, never `"*"`, for credential-bearing
connections.

The broker semantics live in `CommunicationsService`: routing, connection scoping, correlation,
timeouts, payload validation, and error normalization. Modules never call `postMessage` directly.

## Application lifecycle

The host owns a physical `HostedApplication`; the runtime owns its logical `RuntimeApplication`. An
iframe activator supplies a transport and the connection ID learned during the handshake. The host
attaches that exact connection and advances the runtime application through:

```text
created -> connected -> ready -> disconnected/disposed
```

The complete state type also includes `activating`, `handshaking`, and `failed`, so a browser
activator can model iframe load, retryable/idempotent bootstrap, handshake timeout, and hard failure
without changing runtime contracts.

A production browser activator should:

1. Create the iframe and wait for its browser `load` event.
2. Send an idempotent bootstrap envelope until the SDK acknowledges it.
3. Treat the retry deadline as a failure detector, not a sequencing delay.
4. Return the transport and negotiated connection ID.
5. Let the host bind the runtime application and advance it to `ready`.

The supplied `PostMessageTransport` is the adapter needed for that activator; DOM creation is
deliberately host policy and is not baked into the runtime.

## Credentials

Credentials use the same service composition mechanism but remain privileged:

```text
SDK async request
    -> communications broker
    -> credential service
    -> identity resolution
    -> permission assertion
    -> host-supplied issuer
```

Applications receive an SDK-shaped async API through `GetCredential`; no behavior crosses the frame
boundary and no ordinary extension module can replace the protected handler.

## Manifest and activators

The bootstrapper supports SDK-backed applications and declarative host contributions:

```ts
const manifest = {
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
  ],
} as const;
```

Contributions describe desired host state rather than executable expressions. Their target-specific
activators can install and remove menus, routes, or other host artifacts without creating a runtime
or SDK session.

The bootstrapper does not switch on application kinds. It resolves them through an
`ActivatorRegistry`:

```ts
const activators = new ActivatorRegistry()
  .register(
    "iframe",
    createIframeActivator({
      root: document,
      handshakeTimeoutMs: 10_000,
    }),
  )
  .register(
    "contribution",
    createContributionActivator(contributionTargets),
  )
  .register(
    "module-script",
    createModuleScriptActivator({
      allowedOrigins: new Set([
        "https://trusted-apps.example.com",
      ]),
    }),
  );

const bootstrapper = createApplicationBootstrapper({
  host,
  activators,
});
```

Every activator returns host cleanup behavior and may optionally return a runtime connection. This
lets iframe, worker, Web Component, script bundle, and host-only kinds use different activation
mechanics without changing the runtime.

## Trusted JavaScript bundle applications

A module-script definition loads an ES module into the host realm:

```json
{
  "kind": "module-script",
  "id": "billing-bundle-1",
  "applicationId": "billing-bundle",
  "src": "https://trusted-apps.example.com/billing.js",
  "trust": "host-trusted",
  "capabilities": ["navigation", "change-detection"],
  "configuration": {
    "menuLocation": "primary"
  }
}
```

The bundle exports `activate(context)`:

```ts
export async function activate(context: ModuleScriptContext) {
  await context.sdk.channel.request(Navigate, {
    path: "/billing",
  });

  return {
    ready() {
      // The host connection and module sessions are established.
    },
    dispose() {
      // Remove bundle-owned listeners and effects.
    },
  };
}
```

The activator creates an in-memory transport pair. The runtime receives one endpoint and the
bundle's SDK receives the other, so the bundle uses the same typed requests and events as an iframe
SDK without depending on `postMessage`.

Module scripts execute with the host page's authority. They can access the DOM and potentially
bypass SDK policy, so they must explicitly declare `trust: "host-trusted"` and their resolved URL
must match the activator's origin allowlist. Use iframe applications for untrusted or independently
controlled code.

## Project map

```text
mod.ts
src/
  contracts/       typed event/request definitions
  core/            component contracts, errors, runtime builder and lifecycle
  services/        communications, transport, identity, permissions, credentials
  modules/         navigation, resize, change detection
  host/            hosted application registry and runtime bridge
                    activator registry, contributions, module-script loader
  bootstrapper/    manifest orchestration and activation
  examples/        runnable end-to-end demo
tests/              composition, communication, and bootstrap tests
```

## Deliberate extension points

- Add a transport by implementing `Transport`.
- Add a platform capability with `defineService`.
- Add application functionality with `defineModule`.
- Add a manifest kind by defining its shape and registering a host activator.
- Add schema validation at each definition’s `validate`, `validateRequest`, or `validateResponse`
  boundary.

The runtime kernel and communications semantics are intentionally not replaceable by ordinary
modules. That keeps ordering, lifecycle, authorization, correlation, and error behavior consistent
across the platform.
