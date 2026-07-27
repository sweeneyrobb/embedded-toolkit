import {
  CommunicationsServiceKey,
  createCommunicationsService,
  createRuntime,
  defineModule,
  defineService,
  defineServiceKey,
  MissingDependencyError,
} from "../mod.ts";

interface Clock {
  now(): number;
}
const ClockKey = defineServiceKey<Clock>("test/clock");

Deno.test("builder resolves explicit service dependencies and infers module APIs", async () => {
  const clock = defineService({
    key: ClockKey,
    dependencies: {},
    setup: () => ({ now: () => 123 }),
  });
  const module = defineModule({
    namespace: "sample",
    version: 1,
    dependencies: { clock: ClockKey },
    setup({ services }) {
      return {
        api: { time: () => services.clock.now() },
        createSession: () => ({ dispose() {} }),
        dispose() {},
      };
    },
  });

  const runtime = await createRuntime().provide(clock).use(module).build();
  assertEquals(runtime.modules.sample.time(), 123);

  const app = await runtime.createApplication({
    id: "instance-1",
    applicationId: "sample-app",
    capabilities: ["sample"],
  });
  await app.transition("connected", "connection-1");
  assertEquals(app.snapshot().state, "connected");
  await app.dispose();
  assertEquals(app.snapshot().state, "disposed");
  await runtime.dispose();
});

Deno.test("builder rejects a module with a missing service", async () => {
  const module = defineModule({
    namespace: "broken",
    version: 1,
    dependencies: { clock: ClockKey },
    setup: () => ({
      api: {},
      createSession: () => ({ dispose() {} }),
      dispose() {},
    }),
  });
  let caught: unknown;
  try {
    await createRuntime().use(module).build();
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof MissingDependencyError)) {
    throw new Error("Expected MissingDependencyError.");
  }
});

Deno.test("runtime installs and seals required system services", async () => {
  const builder = createRuntime();
  let caught: unknown;
  try {
    builder.provide(createCommunicationsService());
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof Error) || !caught.message.includes("System service")) {
    throw new Error("Expected the system service replacement to be rejected.");
  }

  const runtime = await builder.build();
  if (!runtime.getService(CommunicationsServiceKey)) {
    throw new Error("Expected communications to be installed automatically.");
  }
  await runtime.dispose();
});

function assertEquals<T>(actual: T, expected: T): void {
  if (actual !== expected) throw new Error(`Expected ${expected}, received ${actual}.`);
}
