import assert from "node:assert/strict";
import { createECDH, createHash } from "node:crypto";
import test from "node:test";
import { createPushService, JobNotDue } from "../server/push-service.js";
import type { Device, QueueMessage } from "../server/push-service.js";

const origin = "https://polish.jordy.beer";
const url = origin + "/api/push";
const testUrl = origin + "/api/push-test";
const testCode = "synthetic-owner-test-code";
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

function setup(testEnabled = false) {
  let now = baseTime;
  let nextVersion = 0;
  let unavailable = false;
  let storageUnavailable = false;
  let providerStatus: Awaited<ReturnType<Parameters<typeof createPushService>[0]['send']>> = 201;
  let afterSend: (() => Promise<void>) | undefined;
  const records = new Map<string, { version: string; value: Device }>();
  const queue = new Map<string, { message: QueueMessage; dueAt: number; expiresAt: number }>();
  const targets: string[] = [];
  const delivered: Array<{ id: string; title: string; body: string; expiresAt: number }> = [];
  const service = createPushService({
    origin,
    publicKey: p256dh,
    testAccessHash: testEnabled ? createHash("sha256").update(testCode).digest("hex") : undefined,
    now: () => now,
    store: {
      async get(key) {
        if (storageUnavailable) throw new Error("sensitive-example must not be exposed");
        return structuredClone(records.get(key) ?? null);
      },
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
    async send(subscription, payload) {
      targets.push(subscription.endpoint);
      delivered.push(payload);
      await afterSend?.();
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
    ...service, post, subscribe, sync, records, queue, delivered, targets,
    goTo: (time: number) => { now = time; },
    setStorageUnavailable: (value: boolean) => { storageUnavailable = value; },
    setUnavailable: (value: boolean) => { unavailable = value; },
    setProviderStatus: (value: typeof providerStatus) => { providerStatus = value; },
    onSend: (trigger?: () => Promise<void>) => { afterSend = trigger; },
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

function testPage(service: ReturnType<typeof setup>) {
  function request(data?: object, cookie?: string, credential?: string, requestOrigin = origin) {
    return service.handle(new Request(testUrl, {
      method: data ? 'POST' : 'GET',
      body: data ? JSON.stringify(data) : undefined,
      headers: {
        origin: requestOrigin,
        'content-type': 'application/json',
        ...(cookie && { cookie }),
        ...(credential && { authorization: 'Bearer ' + credential }),
      },
    }));
  }
  async function login() {
    const response = await request({ action: 'login', code: testCode });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie ?? '', /; Secure; HttpOnly; SameSite=Strict/);
    return cookie!.split(';')[0];
  }
  return { request, login };
}

test('protects the push test page and every test action on the server', async () => {
  const enabled = setup(true), page = testPage(enabled);
  const credential = await enabled.subscribe();
  assert.equal((await testPage(setup()).request()).status, 404);
  assert.equal((await page.request()).status, 401);
  assert.equal((await page.request({ action: 'start', mode: 'direct', id }, undefined, credential)).status, 401);
  assert.equal((await page.request({ action: 'login', code: 'wrong' })).status, 401);
  assert.equal((await page.request({ action: 'login', code: testCode }, undefined, undefined, 'https://other.example')).status, 403);
  const cookie = await page.login();
  assert.equal((await page.request(undefined, cookie)).status, 200);
  assert.equal((await page.request({ action: 'status' }, cookie)).status, 401);
  enabled.goTo(baseTime + 8 * 60 * 60_000 + 1);
  assert.equal((await page.request(undefined, cookie)).status, 401);
  assert.equal(enabled.delivered.length, 0);
});

test('traces direct and queued probes without replacing normal timer jobs', async () => {
  const service = setup(true), page = testPage(service);
  const credential = await service.subscribe(), cookie = await page.login();
  await service.sync(credential, 1, [timer]);
  service.setProviderStatus(429);
  const direct = await page.request({ action: 'start', mode: 'direct', id: otherId }, cookie, credential);
  assert.equal(direct.status, 200);
  const directResult = await direct.json();
  assert.equal(directResult.status, 'rejected');
  assert.equal(directResult.providerStatus, 429);
  assert.equal(service.delivered.length, 1);

  service.goTo(baseTime + 11_000);
  service.setProviderStatus(201);
  const probeId = 'c0c53cbc-c843-484b-8a7b-8c23c1f56aee';
  const start = await page.request({ action: 'start', mode: 'scheduled', id: probeId }, cookie, credential);
  assert.equal(start.status, 200);
  const job = await start.json();
  assert.equal(job.status, 'queued');
  assert.equal(job.dueAt, baseTime + 71_000);
  assert.ok(service.records.values().next().value?.value.jobs.some(job => job.id === id));
  const pending = [...service.queue.values()].find(item => item.dueAt === job.dueAt);
  assert.ok(pending);
  service.goTo(pending.dueAt);
  await service.dispatch(pending.message);
  await service.dispatch(pending.message);
  const trace = await (await page.request({ action: 'status' }, cookie, credential)).json();
  assert.equal(trace.status, 'accepted');
  assert.equal(trace.providerStatus, 201);
  assert.equal(trace.dispatchedAt, job.dueAt);
  assert.equal(service.delivered.filter(p => p.id === probeId).length, 1);
  assert.equal('subscription' in trace, false);
});

test('can cancel a scheduled push test and reports expiration without sending it', async () => {
  const service = setup(true), page = testPage(service);
  const credential = await service.subscribe(), cookie = await page.login();
  const start = (id: string) => page.request({ action: 'start', mode: 'scheduled', id }, cookie, credential);
  const first = await (await start(id)).json();
  const cancel = await page.request({ action: 'cancel' }, cookie, credential);
  assert.equal((await cancel.json()).status, 'cancelled');
  service.goTo(first.dueAt);
  await service.dispatch([...service.queue.values()][0].message);
  const second = await (await start(otherId)).json();
  service.goTo(second.expiresAt);
  await service.dispatch([...service.queue.values()][1].message);
  const trace = await (await page.request({ action: 'status' }, cookie, credential)).json();
  assert.equal(trace.status, 'expired');
  assert.equal(service.delivered.length, 0);
});

test('queues each supported push-test delay and rejects unlisted delays',async()=>{
 const service=setup(true),page=testPage(service);
 const credential=await service.subscribe(),cookie=await page.login();
 const {delays}=await (await page.request(undefined,cookie)).json();
 assert.deepEqual(delays,[1,5,10,30,60]);

 const unsupported=await page.request({action:'start',mode:'scheduled',delayMinutes:61,id},cookie,credential);
 assert.equal(unsupported.status,400);
 assert.equal(service.queue.size,0);

 for(const delayMinutes of delays){
  const time=baseTime+delays.indexOf(delayMinutes)*4_000_000;
  service.goTo(time);
  const probeId=crypto.randomUUID();
  const response=await page.request({action:'start',mode:'scheduled',id:probeId,delayMinutes},cookie,credential);
  assert.equal(response.status,200);
  const probe=await response.json();
  assert.equal(probe.dueAt,time+delayMinutes*60_000);
  assert.equal(probe.expiresAt,probe.dueAt+30_000);
  const entry=[...service.queue.values()].find(item=>item.dueAt===probe.dueAt)!;
  await assert.rejects(service.dispatch(entry.message),JobNotDue);
  service.goTo(probe.dueAt);
  await service.dispatch(entry.message);
  assert.ok(service.delivered.some(message=>message.id===probeId));
 }
});

test("distinguishes registration, queue and provider errors without sharing exception details", async () => {
  const service = setup(true), page = testPage(service);
  const credential = await service.subscribe(), cookie = await page.login();
  service.setStorageUnavailable(true);
  for (const response of [
    await service.sync(credential, 1, [timer]),
    await page.request({action:"status"}, cookie, credential),
  ]) {
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {error:"registration_read"});
  }
  service.setStorageUnavailable(false);
  service.setUnavailable(true);
  const queue = await service.sync(credential, 1, [timer]);
  assert.equal(queue.status, 503);
  assert.deepEqual(await queue.json(), {error:"queue_publish"});
  service.setProviderStatus(429);
  const test = await service.post({action:"test", id},credential);
  assert.equal(test.status, 503);
  assert.deepEqual(await test.json(), {error:"provider_rejected", providerStatus:429});
});

test("retries a temporary refusal before expiry and does not send an accepted message twice",async()=>{
 const service=setup(),credential=await service.subscribe();
 await service.sync(credential,1,[timer]);
 const {message}=Array.from(service.queue.values())[0];
 service.goTo(timer.dueAt);
 service.setProviderStatus(503);
 await assert.rejects(service.dispatch(message),/temporary push refusal/i);
 assert.equal(service.delivered.length,1);
 service.goTo(timer.dueAt+3000);
 service.setProviderStatus(201);
 await service.dispatch(message);
 await service.dispatch(message);
 assert.deepEqual(service.delivered.map(entry=>entry.id),[timer.id,timer.id]);
});

test("honors provider Retry-After and expires a warning instead of retrying it too late",async()=>{
 const service=setup(),credential=await service.subscribe();
 await service.sync(credential,1,[timer]);
 const {message}=Array.from(service.queue.values())[0];
 service.goTo(timer.dueAt);
 service.setProviderStatus({status:429,retryAfterSeconds:8});
 await assert.rejects(service.dispatch(message),{afterSeconds:8});
 service.goTo(timer.dueAt+5000);
 await assert.rejects(service.dispatch(message),{afterSeconds:3});
 assert.equal(service.delivered.length,1);
 service.goTo(timer.dueAt+8000);
 service.setProviderStatus({status:429,retryAfterSeconds:60});
 await service.dispatch(message);
 service.goTo(timer.expiresAt+1);
 await service.dispatch(message);
 assert.equal(service.delivered.length,2);
});

test("a paused or cancelled alert cannot be revived by a failed delivery attempt",async()=>{
 const service=setup(),credential=await service.subscribe();
 await service.sync(credential,1,[timer]);
 const {message}=Array.from(service.queue.values())[0];
 service.goTo(timer.dueAt);
 service.setProviderStatus(503);
 service.onSend(async()=>{assert.equal((await service.sync(credential,2,[])).status,200)});
 await service.dispatch(message);
 service.onSend();
 service.goTo(timer.dueAt+5000);
 await service.dispatch(message);
 assert.equal(service.delivered.length,1);
});

test("an uncertain delivery or permanent refusal cannot duplicate an alert",async()=>{
 for(const failure of [{error:"timeout"} as const,400]){
  const service=setup(),credential=await service.subscribe();
  await service.sync(credential,1,[timer]);
  const {message}=Array.from(service.queue.values())[0];
  service.goTo(timer.dueAt);
  service.setProviderStatus(failure);
  await service.dispatch(message);
  service.setProviderStatus(201);
  service.goTo(timer.dueAt+5000);
  await service.dispatch(message);
  assert.equal(service.delivered.length,1);
 }
});

test("limits regular provider retries to three total attempts",async()=>{
 const service=setup(), credential=await service.subscribe();
 await service.sync(credential,1,[timer]);
 const {message}=Array.from(service.queue.values())[0];
 service.setProviderStatus(503);
 service.goTo(timer.dueAt);
 await assert.rejects(service.dispatch(message),{afterSeconds:3});
 service.goTo(timer.dueAt+3000);
 await assert.rejects(service.dispatch(message),{afterSeconds:6});
 service.goTo(timer.dueAt+9000);
 await service.dispatch(message);
 service.goTo(timer.dueAt+14_000);
 await service.dispatch(message);
 assert.equal(service.delivered.length,3);
});

test("regular retries are isolated across Apple, Google and Mozilla registrations",async()=>{
 const service=setup();
 const endpoints=[
  'https://web.push.apple.com/apple-fixture',
  'https://fcm.googleapis.com/fcm/send/google-fixture',
  'https://updates.push.services.mozilla.com/wpush/v2/mozilla-fixture',
 ];
 const devices=[];
 for(const endpoint of endpoints){
  const registration=await service.post({action:'subscribe',subscription:{...subscription,endpoint}});
  assert.equal(registration.status,200);
  const {credential}=await registration.json();
  devices.push(credential);
  assert.equal((await service.sync(credential,1,[timer])).status,200);
 }
 const [apple,google,mozilla]=Array.from(service.queue.values(), item=>item.message);
 service.goTo(timer.dueAt);
 service.setProviderStatus(503);
 await assert.rejects(service.dispatch(apple),{afterSeconds:3});
 await service.sync(devices[0],2,[timer]);
 service.setProviderStatus(201);
 await service.dispatch(google);
 await service.dispatch(mozilla);
 service.goTo(timer.dueAt+3000);
 await service.dispatch(apple);
 assert.deepEqual(service.targets,[endpoints[0],endpoints[1],endpoints[2],endpoints[0]]);
});
