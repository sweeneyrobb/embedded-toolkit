import {
  CommunicationsServiceKey,
  createInMemoryTransportPair,
  createRuntime,
  defineEvent,
  defineRequest,
} from "../mod.ts";

const Ping = defineRequest<{ value: number }, { value: number }>("test/ping", {
  validateRequest: (value): value is { value: number } =>
    !!value && typeof value === "object" && typeof (value as { value: unknown }).value === "number",
  validateResponse: (value): value is { value: number } =>
    !!value && typeof value === "object" && typeof (value as { value: unknown }).value === "number",
});
const Notice = defineEvent<{ message: string }>("test/notice", {
  validate: (value): value is { message: string } =>
    !!value && typeof value === "object" &&
    typeof (value as { message: unknown }).message === "string",
});

Deno.test("communications supports typed requests and events over in-memory transport", async () => {
  const leftRuntime = await createRuntime().build();
  const rightRuntime = await createRuntime().build();
  const [leftTransport, rightTransport] = createInMemoryTransportPair();
  const left = leftRuntime.getService(CommunicationsServiceKey).attach(
    "app-1",
    "connection-1",
    leftTransport,
  );
  const right = rightRuntime.getService(CommunicationsServiceKey).attach(
    "app-1",
    "connection-1",
    rightTransport,
  );

  right.handle(Ping, ({ value }) => ({ value: value + 1 }));
  const response = await left.request(Ping, { value: 41 });
  assertEquals(response.value, 42);

  const notice = new Promise<string>((resolve) =>
    right.on(Notice, ({ message }) => resolve(message))
  );
  await left.emit(Notice, { message: "ready" });
  assertEquals(await notice, "ready");

  await leftRuntime.dispose();
  await rightRuntime.dispose();
});

function assertEquals<T>(actual: T, expected: T): void {
  if (actual !== expected) throw new Error(`Expected ${expected}, received ${actual}.`);
}
