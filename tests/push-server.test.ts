import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import test from "node:test";
import { createPushService } from "../server/push-service.js";
import type { Device, QueueMessage } from "../server/push-service.js";

const origin = "https://polish.jordy.beer";
const url = origin + "/api/push";
const baseTime = Date.UTC(2026, 11, 3, 11, 0);
const p256dh = createECDH("prime256v1").generateKeys().toString("base64url");
const subscription = {
  endpoint: "https://fcm.googleapis.com/fcm/send/example-subscription-id",
  keys: { p256dh, auth: Buffer.alloc(16, 1).toString("base64url") },
};
const id = "c59555bf-ae46-4636-bbe3-c05fa2ab4452";
const otherId = "836c43d1-46bf-40b8-afb6-09b14c355740";
const timer = {
  id,
  kind: "timer",
  dueAt: baseTime + 10_000,
  expiresAt: baseTime + 40_000,
  title: "Nog even pauze",
  body: "Een synthetische melding",
};
const pause = { ...timer, id: otherId, kind: "pause", dueAt: baseTime + 30_000, expiresAt: baseTime + 60_000 };

function setup() {
  let now = baseTime;
  let nextVersion = 0;
  let unavailable = false;
  let providerStatus = 201;
  const records = new Map<string, { version: string; value: Device }>();
  const queue = new Map<string, { message: QueueMessage; dueAt: number; expiresAt: number }>();
  const delivered: Array<{ id: string; title: string; body: string; expiresAt: number }> = [];
  const service = createPushService({
    origin,
    publicKey: p256dh,
    now: () => now,
    store: {
      async get(key) { return structuredClone(records.get(key) ?? null); },
      async set(key, value, version) {
        if ((records.get(key)?.version ?? null) !== version) return false;
        records.set(key, { version: String(++nextVersion), value: structuredClone(value) });
        return true;
      },
      async remove(key, version) {
        if (records.get(key)?.version !== version) return false;
        return records.delete(key);
      },
    },
    async enqueue(message, dueAt, expiresAt) {
      if (unavailable) throw new Error("Synthetic queue outage");
      if (!queue.has(message.jobId)) queue.set(message.jobId, { message, dueAt, expiresAt });
    },
    async send(_subscription, payload) {
      delivered.push(payload);
      return providerStatus;
    },
  });
  function post(data: unknown, credential?: string, requestOrigin = origin) {
    return service.handle(new Request(url, {
      method: "POST",
      body: JSON.stringify(data),
      headers: {
        "content-type": "application/json",
        origin: requestOrigin,
        ...(credential && { authorization: "Bearer " + credential }),
      },
    }));
  }
  async function subscribe(): Promise<string> {
    const response = await post({ action: "subscribe", subscription });
    assert.equal(response.status, 200);
    const { credential } = await response.json();
    assert.equal(typeof credential, "string");
    return credential;
  }
  function sync(credential: string, revision: number, jobs: unknown[]) {
    return post({ action: "sync", revision, jobs }, credential);
  }
  return {
    ...service, post, subscribe, sync, records, queue, delivered,
    goTo: (time: number) => { now = time; },
    setUnavailable: (value: boolean) => { unavailable = value; },
    setProviderStatus: (value: number) => { providerStatus = value; },
  };
}

test("reports capability only at the configured preview origin", async () => {
  const service = setup();
  const enabled = await service.handle(new Request(url));
  assert.equal(enabled.headers.get("cache-control"), "no-store");
  assert.deepEqual(await enabled.json(), { enabled: true, publicKey: p256dh });
  const alias = await service.handle(new Request("https://other.example/api/push"));
  assert.deepEqual(await alias.json(), { enabled: false });
});

test("requires an exact origin and rejects untrusted provider endpoints before registration", async () => {
  const service = setup();
  const operation = { action: "subscribe", subscription };
  assert.equal((await service.post(operation, undefined, "https://other.example")).status, 403);
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/example",
    "https://fcm.googleapis.com.example.com/fcm/send/example",
    "https://fcm.googleapis.com:8443/fcm/send/example",
    "https://fcm.googleapis.com@localhost/fcm/send/example",
    "https://fcm.googleapis.com/fcm/send/example?redirect=https://localhost",
    "https://fcm.googleapis.com/unrelated-api",
  ]) {
    const response = await service.post({ ...operation, subscription: { ...subscription, endpoint } });
    assert.equal(response.status, 400, endpoint);
  }
  assert.equal(service.records.size, 0);
  const apple = await service.post({
    ...operation, subscription: { ...subscription, endpoint: "https://web.push.apple.com/QExample_apple-token" },
  });
  assert.equal(apple.status, 200);
});

test("requires a bearer credential and stores no plaintext credential", async () => {
  const service = setup();
  const credential = await service.subscribe();
  assert.equal((await service.post({ action: "sync", revision: 1, jobs: [timer] })).status, 401);
  const raw = JSON.stringify([...service.records.values()]);
  assert.equal(raw.includes(credential.split(".")[1]), false);
  const forged = credential.slice(0, -3) + "abc";
  assert.equal((await service.sync(forged, 1, [timer])).status, 410);
  assert.equal(service.queue.size, 0);
});

test("publishes only random identifiers and dispatches a due job at most once", async () => {
  const service = setup();
  const credential = await service.subscribe();
  assert.equal((await service.sync(credential, 1, [timer])).status, 200);
  const [job] = [...service.queue.values()];
  assert.deepEqual(Object.keys(job.message).sort(), ["deviceId", "jobId"]);
  assert.notEqual(job.message.jobId, id);
  assert.equal(job.dueAt, baseTime + 10_000);
  await assert.rejects(service.dispatch(job.message));
  assert.equal(service.delivered.length, 0);
  service.goTo(baseTime + 10_000);
  await Promise.all([service.dispatch(job.message), service.dispatch(job.message)]);
  assert.deepEqual(service.delivered, [{
    id, title: "Nog even pauze", body: "Een synthetische melding", expiresAt: baseTime + 40_000,
  }]);
});

test("invalidates old schedules, ignores older revisions, and cancels pending jobs", async () => {
  const service = setup();
  const credential = await service.subscribe();
  await service.sync(credential, 1, [timer, pause]);
  const [old, cancelled] = [...service.queue.values()];
  await service.sync(credential, 2, [{ ...timer, dueAt: baseTime + 20_000 }]);
  assert.equal((await service.sync(credential, 1, [timer, pause])).status, 200);
  const replacement = [...service.queue.values()].at(-1)!;
  service.goTo(baseTime + 30_000);
  await service.dispatch(old.message);
  await service.dispatch(cancelled.message);
  assert.equal(service.delivered.length, 0);
  await service.dispatch(replacement.message);
  assert.equal(service.delivered.length, 1);
});

test("does not dispatch a claimed job again when its ID is removed and scheduled again", async () => {
  const service = setup();
  const credential = await service.subscribe();
  await service.sync(credential, 1, [timer]);
  service.goTo(baseTime + 10_000);
  await service.dispatch([...service.queue.values()][0].message);
  await service.sync(credential, 2, []);
  await service.sync(credential, 3, [{ ...timer, dueAt: baseTime + 20_000 }]);
  service.goTo(baseTime + 20_000);
  for (const job of service.queue.values()) await service.dispatch(job.message);
  assert.equal(service.delivered.length, 1);
});

test("a failed publish can retry the same revision without reviving canceled work", async () => {
  const service = setup();
  const credential = await service.subscribe();
  service.setUnavailable(true);
  assert.equal((await service.sync(credential, 1, [timer])).status, 503);
  service.setUnavailable(false);
  assert.equal((await service.sync(credential, 1, [timer])).status, 200);
  assert.equal(service.queue.size, 1);
  assert.equal((await service.sync(credential, 1, [pause])).status, 200);
  assert.equal(service.queue.size, 1);
});

test("caps short timer expiry and suppresses delivery at or after the deadline", async () => {
  const service = setup();
  const credential = await service.subscribe();
  await service.sync(credential, 1, [{ ...timer, expiresAt: baseTime + 300_000 }]);
  const [job] = [...service.queue.values()];
  assert.equal(job.expiresAt, baseTime + 40_000);
  service.goTo(baseTime + 40_000);
  await service.dispatch(job.message);
  assert.equal(service.delivered.length, 0);
});

test("sends an explicitly requested test once in its cooldown and unregisters invalid subscriptions", async () => {
  const service = setup();
  const credential = await service.subscribe();
  const testRequest = { action: "test", id };
  assert.equal((await service.post(testRequest, credential)).status, 200);
  assert.equal(service.delivered[0].id, id);
  assert.equal((await service.post(testRequest, credential)).status, 429);
  assert.equal(service.delivered.length, 1);
  service.goTo(baseTime + 11_000);
  service.setProviderStatus(410);
  assert.equal((await service.post(testRequest, credential)).status, 410);
  assert.equal(service.records.size, 0);
  assert.equal((await service.sync(credential, 1, [timer])).status, 410);
});

test("unsubscribing is idempotent and revokes jobs already in the queue", async () => {
  const service = setup();
  const credential = await service.subscribe();
  await service.sync(credential, 1, [timer]);
  const [job] = [...service.queue.values()];
  const unsubscribe = { action: "unsubscribe" };
  assert.equal((await service.post(unsubscribe, credential)).status, 200);
  assert.equal((await service.post(unsubscribe, credential)).status, 200);
  assert.equal(service.records.size, 0);
  service.goTo(baseTime + 10_000);
  await service.dispatch(job.message);
  assert.equal(service.delivered.length, 0);
});
