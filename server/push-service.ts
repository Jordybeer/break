import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { DAY_MS, DEVICE_ID, JOB_ID, decodeBase64Url, isRecord, parseJobs, parseSubscription, readJson } from "./push-input.js";
import type { PushJob, Subscription } from "./push-input.js";

const TEST_COOLDOWN_MS = 10_000;
const TEST_EXPIRY_MS = 45_000;
const MAX_CLAIMS_PER_DAY = 100;
const MAX_ATTEMPTS = 5;

interface StoredJob extends PushJob {
  deliveryId: string;
}

export interface Device {
  secretHash: string;
  subscription: Subscription;
  revision: number;
  jobs: StoredJob[];
  claimed: Array<{ id: string; at: number }>;
  lastTestAt: number | null;
}

export interface QueueMessage {
  deviceId: string;
  jobId: string;
}

export interface PushPayload {
  id: string;
  title: string;
  body: string;
  expiresAt: number;
}

export interface DeviceStore {
  get(key: string): Promise<{ version: string; value: Device } | null>;
  set(key: string, value: Device, version: string | null): Promise<boolean>;
  remove(key: string, version: string): Promise<boolean>;
}

interface Dependencies {
  origin: string;
  publicKey: string;
  now(): number;
  store: DeviceStore;
  enqueue(message: QueueMessage, dueAt: number, expiresAt: number): Promise<void>;
  send(subscription: Subscription, payload: PushPayload): Promise<number>;
}

export function pushResponse(body: object, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function error(status: number, message: string) {
  return pushResponse({ error: message }, status);
}

function sha256(secret: Buffer) {
  return createHash("sha256").update(secret).digest();
}

function bearer(request: Request) {
  const match = /^Bearer ([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) return null;
  const secret = decodeBase64Url(match[2], 32);
  return secret ? { deviceId: match[1], hash: sha256(secret) } : null;
}

function hasCredential(device: Device, hash: Buffer) {
  return timingSafeEqual(Buffer.from(device.secretHash, "base64url"), hash);
}

function keepClaims(device: Device, now: number) {
  return device.claimed.filter((claim) => claim.at > now - DAY_MS);
}

function toQueueMessage(value: unknown): QueueMessage | null {
  if (!isRecord(value)) return null;
  const { deviceId, jobId } = value;
  if (typeof deviceId !== "string" || !DEVICE_ID.test(deviceId)) return null;
  if (typeof jobId !== "string" || !/^[a-f0-9-]{36}$/.test(jobId)) return null;
  return { deviceId, jobId };
}

export class JobNotDue extends Error {}

export function createPushService({ origin, publicKey, now, store, enqueue, send }: Dependencies) {
  async function subscribe(subscription: Subscription) {
    const deviceId = randomBytes(16).toString("base64url");
    const secret = randomBytes(32);
    const value: Device = {
      secretHash: sha256(secret).toString("base64url"),
      subscription,
      revision: 0,
      jobs: [],
      claimed: [],
      lastTestAt: null,
    };
    if (!await store.set(deviceId, value, null)) throw new Error("Push registration collision");
    return pushResponse({ credential: deviceId + "." + secret.toString("base64url") });
  }

  async function publish(deviceId: string, jobs: StoredJob[]) {
    const time = now();
    await Promise.all(jobs.filter((job) => job.expiresAt > time).map((job) =>
      enqueue({ deviceId, jobId: job.deliveryId }, job.dueAt, job.expiresAt),
    ));
  }

  async function deliver(deviceId: string, device: Device, payload: PushPayload) {
    if (payload.expiresAt <= now()) return 408;
    const status = await send(device.subscription, payload);
    if (status === 404 || status === 410) {
      for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const current = await store.get(deviceId);
        if (!current || await store.remove(deviceId, current.version)) return 410;
      }
      throw new Error("Push cleanup conflict");
    }
    return status;
  }

  async function mutate(request: Request, input: Record<string, unknown>) {
    const credential = bearer(request);
    if (!credential) return error(401, "unauthorized");
    const { deviceId, hash } = credential;
    const { action } = input;
    const revision = input.revision;
    const testId = input.id ?? randomUUID();
    const jobs = action === "sync" ? parseJobs(input.jobs, now()) : null;
    if (action === "sync" && (!jobs || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1)) {
      return error(400, "invalid_schedule");
    }
    if (action === "test" && (typeof testId !== "string" || !JOB_ID.test(testId))) return error(400, "invalid_id");

    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const current = await store.get(deviceId);
      if (!current || !hasCredential(current.value, hash)) {
        return action === "unsubscribe" ? pushResponse({ ok: true }) : error(410, "unregistered");
      }
      const device = current.value;
      const time = now();
      if (action === "unsubscribe") {
        if (await store.remove(deviceId, current.version)) return pushResponse({ ok: true });
        continue;
      }
      if (action === "test" && typeof testId === "string") {
        if (device.lastTestAt !== null && time - device.lastTestAt < TEST_COOLDOWN_MS) return error(429, "try_later");
        if (!await store.set(deviceId, { ...device, lastTestAt: time }, current.version)) continue;
        const status = await deliver(deviceId, device, {
          id: testId,
          title: "Testmelding",
          body: "Meldingen werken op dit toestel.",
          expiresAt: time + TEST_EXPIRY_MS,
        });
        if (status === 410) return error(410, "unregistered");
        return status >= 200 && status < 300 ? pushResponse({ ok: true }) : error(503, "push_unavailable");
      }
      if (jobs && typeof revision === "number") {
        if (revision < device.revision) return pushResponse({ ok: true });
        // Retrying a revision publishes pending work without changing what was committed.
        if (revision === device.revision) {
          await publish(deviceId, device.jobs);
          return pushResponse({ ok: true });
        }

        const claimed = keepClaims(device, time);
        const desired = jobs.filter((job) => !claimed.some((claim) => claim.id === job.id));
        const scheduled = desired.map((job) => {
          const matching = device.jobs.find((old) =>
            old.id === job.id && old.dueAt === job.dueAt && old.expiresAt === job.expiresAt,
          );
          return { ...job, deliveryId: matching?.deliveryId ?? randomUUID() };
        });
        if (!await store.set(deviceId, { ...device, revision, jobs: scheduled, claimed }, current.version)) continue;
        await publish(deviceId, scheduled);
        return pushResponse({ ok: true });
      }
      return error(400, "invalid_action");
    }
    return error(503, "try_again");
  }

  async function handle(request: Request) {
    const correctUrl = new URL(request.url).origin === origin;
    if (request.method === "GET") return pushResponse(correctUrl ? { enabled: true, publicKey } : { enabled: false });
    if (request.method !== "POST") return error(405, "method_not_allowed");
    if (!correctUrl || request.headers.get("origin") !== origin) return error(403, "invalid_origin");
    const input = await readJson(request);
    if (!isRecord(input)) return error(400, "invalid_request");
    try {
      if (input.action === "subscribe") {
        const subscription = parseSubscription(input.subscription);
        return subscription ? await subscribe(subscription) : error(400, "invalid_subscription");
      }
      if (input.action === "sync" || input.action === "test" || input.action === "unsubscribe") {
        return await mutate(request, input);
      }
      return error(400, "invalid_action");
    } catch {
      return error(503, "push_unavailable");
    }
  }

  async function dispatch(input: unknown) {
    const message = toQueueMessage(input);
    if (!message) return;
    const { deviceId, jobId } = message;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const current = await store.get(deviceId);
      if (!current) return;
      const device = current.value;
      const job = device.jobs.find((pending) => pending.deliveryId === jobId);
      const time = now();
      if (!job || job.expiresAt <= time) return;
      if (job.dueAt > time) throw new JobNotDue();

      const claimed = keepClaims(device, time);
      if (claimed.some((claim) => claim.id === job.id) || claimed.length >= MAX_CLAIMS_PER_DAY) return;
      const updated: Device = {
        ...device,
        jobs: device.jobs.filter((pending) => pending.deliveryId !== jobId),
        claimed: [...claimed, { id: job.id, at: time }],
      };
      if (!await store.set(deviceId, updated, current.version)) continue;
      // Commit the claim before calling the provider. A timeout could otherwise send twice.
      await deliver(deviceId, device, { id: job.id, title: job.title, body: job.body, expiresAt: job.expiresAt });
      return;
    }
    throw new Error("Push claim conflict");
  }

  return { handle, dispatch };
}
