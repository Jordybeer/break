import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { DAY_MS, DEVICE_ID, JOB_ID, decodeBase64Url, isRecord, parseJobs, parseSubscription, readJson } from "./push-input.js";
import type { PushJob, Subscription } from "./push-input.js";
import { pushTestAccess } from "./push-test-access.js";

const TEST_COOLDOWN_MS = 10_000;
const TEST_EXPIRY_MS = 45_000;
const PROBE_DELAYS = [1, 5, 10, 30, 60];
const PROBE_WINDOW_MS = 30_000;
const MAX_CLAIMS_PER_DAY = 100;
const MAX_ATTEMPTS = 5;
const MAX_PROVIDER_ATTEMPTS = 3;

interface StoredJob extends PushJob {
  deliveryId: string;
  attempts?: number;
  inFlight?: boolean;
  retryAt?: number;
}

interface PushProbe {
  id: string;
  deliveryId: string;
  mode: "direct" | "scheduled";
  status: "queued" | "sending" | "accepted" | "rejected" | "cancelled" | "queue_error";
  startedAt: number;
  dueAt: number;
  expiresAt: number;
  dispatchedAt?: number;
  providerStatus?: number;
  providerError?: "timeout" | "network";
}

export interface Device {
  secretHash: string;
  subscription: Subscription;
  revision: number;
  jobs: StoredJob[];
  claimed: Array<{ id: string; at: number }>;
  lastTestAt: number | null;
  probe?: PushProbe;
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

type SendResult = number | { status: number; retryAfterSeconds: number } | { error: "timeout" | "network" };

function providerStatusOf(result: SendResult) {
  return typeof result === "number" ? result : "status" in result ? result.status : undefined;
}

function providerRetryAt(result: SendResult, attempts: number, time: number) {
  const status = providerStatusOf(result);
  if (attempts >= MAX_PROVIDER_ATTEMPTS || !status || ![429, 500, 502, 503, 504].includes(status)) return null;
  const backoff = (status === 429 ? 5 : 3) * 2 ** (attempts - 1);
  const retryAfter = typeof result === "object" && "retryAfterSeconds" in result ? result.retryAfterSeconds : 0;
  return time + Math.max(backoff, retryAfter) * 1000;
}

interface Dependencies {
  origin: string;
  publicKey: string;
  testAccessHash?: string;
  now(): number;
  store: DeviceStore;
  enqueue(message: QueueMessage, dueAt: number, expiresAt: number): Promise<void>;
  send(subscription: Subscription, payload: PushPayload): Promise<SendResult>;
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

export class RetryPushDelivery extends Error {
  constructor(readonly afterSeconds: number) { super("Temporary push refusal"); }
}

type FailureStep = "registration_read" | "registration_write" | "registration_delete" | "registration_version" | "queue_publish";

export class PushStepError extends Error {
  constructor(readonly step: FailureStep) { super(step); }
}

async function pushStep<T>(step: FailureStep, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof PushStepError) throw error;
    throw new PushStepError(step);
  }
}

function unavailable(cause: unknown) {
  return error(503, cause instanceof PushStepError ? cause.step : "push_unavailable");
}

export function createPushService({ origin, publicKey, testAccessHash, now, store: persistence, enqueue, send }: Dependencies) {
  const store: DeviceStore = {
    get: (...args) => pushStep("registration_read", () => persistence.get(...args)),
    set: (...args) => pushStep("registration_write", () => persistence.set(...args)),
    remove: (...args) => pushStep("registration_delete", () => persistence.remove(...args)),
  };
  const access = pushTestAccess(testAccessHash, now);

  function probeResult(probe?: PushProbe) {
    if (!probe) return pushResponse({ status: "idle" });
    const { id, mode, startedAt, dueAt, expiresAt, dispatchedAt, providerStatus, providerError } = probe;
    const pending = probe.status === "queued" || probe.status === "sending";
    const status = pending && expiresAt <= now() ? "expired" : probe.status;
    return pushResponse({ id, mode, status, startedAt, dueAt, expiresAt, dispatchedAt, providerStatus, providerError });
  }

  async function changeProbe(deviceId: string, change: (probe: PushProbe) => PushProbe | null) {
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const current = await store.get(deviceId);
      if (!current?.value.probe) return null;
      const probe = change(current.value.probe);
      if (!probe) return null;
      if (await store.set(deviceId, { ...current.value, probe }, current.version)) {
        return { probe, subscription: current.value.subscription };
      }
    }
    throw new Error("Push test update conflict");
  }

  async function dispatchProbe(deviceId: string, deliveryId: string) {
    const claimed = await changeProbe(deviceId, probe => {
      const time = now();
      if (probe.deliveryId !== deliveryId || probe.status !== "queued" || probe.expiresAt <= time) return null;
      if (probe.dueAt > time) throw new JobNotDue();
      return { ...probe, status: "sending", dispatchedAt: time };
    });
    if (!claimed) return null;
    const { probe, subscription } = claimed;
    let result: Awaited<ReturnType<Dependencies["send"]>>;
    try {
      result = probe.expiresAt <= now() ? 408 : await send(subscription, {
        id: probe.id,
        title: probe.mode === "direct" ? "break. · directe pushtest" : "break. · geplande pushtest",
        body: "Dit is een testmelding.",
        expiresAt: probe.expiresAt,
      });
    } catch {
      result = { error: "network" };
    }
    const providerStatus = providerStatusOf(result);
    const providerError = typeof result === "object" && "error" in result ? result.error : undefined;
    const status = providerStatus !== undefined && providerStatus >= 200 && providerStatus < 300 ? "accepted" : "rejected";
    const finished = await changeProbe(deviceId, current =>
      current.deliveryId === deliveryId ? { ...current, status, providerStatus, providerError } : null,
    );
    return finished?.probe ?? null;
  }

  async function handleProbe(request: Request) {
    if (!access || new URL(request.url).origin !== origin) return error(404, "not_found");
    if (request.method === "GET") return access.authorized(request) ? pushResponse({ ok: true, delays: PROBE_DELAYS }) : error(401, "locked");
    if (request.method !== "POST") return error(405, "method_not_allowed");
    if (request.headers.get("origin") !== origin) return error(403, "invalid_origin");
    const input = await readJson(request);
    if (!isRecord(input)) return error(400, "invalid_request");
    if (input.action === "login") {
      const cookie = access.login(input.code);
      if (!cookie) return error(401, "locked");
      const response = pushResponse({ ok: true, delays: PROBE_DELAYS });
      response.headers.set("set-cookie", cookie);
      return response;
    }
    if (!access.authorized(request)) return error(401, "locked");
    if (input.action === "logout") {
      const response = pushResponse({ ok: true });
      response.headers.set("set-cookie", access.logout());
      return response;
    }
    const credential = bearer(request);
    if (!credential) return error(401, "unauthorized");
    const { deviceId, hash } = credential;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const current = await store.get(deviceId);
      if (!current || !hasCredential(current.value, hash)) return error(410, "unregistered");
      const device = current.value;
      const previous = device.probe;
      const time = now();
      if (input.action === "status") return probeResult(previous);
      if (input.action === "cancel") {
        if (previous?.status !== "queued" || previous.expiresAt <= time) return probeResult(previous);
        const probe = { ...previous, status: "cancelled" as const };
        if (await store.set(deviceId, { ...device, probe }, current.version)) return probeResult(probe);
        continue;
      }
      const { id, mode } = input;
      if (input.action !== "start" || typeof id !== "string" || !JOB_ID.test(id) ||
          (mode !== "direct" && mode !== "scheduled")) return error(400, "invalid_test");
      if (previous?.id === id) return probeResult(previous);
      if (previous && time - previous.startedAt < TEST_COOLDOWN_MS) return error(429, "try_later");
      if (previous && (previous.status === "queued" || previous.status === "sending") && previous.expiresAt > time) {
        return error(409, "test_pending");
      }
      const delay = input.delayMinutes ?? 1;
      if (mode === "scheduled" && (typeof delay !== "number" || !PROBE_DELAYS.includes(delay))) {
        return error(400, "invalid_delay");
      }
      const dueAt = mode === "direct" ? time : time + Number(delay) * 60_000;
      const probe: PushProbe = {
        id, mode, dueAt, expiresAt: dueAt + PROBE_WINDOW_MS,
        startedAt: time, deliveryId: randomUUID(), status: "queued",
      };
      if (!await store.set(deviceId, { ...device, probe }, current.version)) continue;
      if (mode === "direct") return probeResult(await dispatchProbe(deviceId, probe.deliveryId) ?? probe);
      try {
        await enqueue({ deviceId, jobId: probe.deliveryId }, dueAt, probe.expiresAt);
        return probeResult(probe);
      } catch {
        const failed = await changeProbe(deviceId, active =>
          active.deliveryId === probe.deliveryId && active.status === "queued" ? { ...active, status: "queue_error" } : null,
        );
        return failed ? probeResult(failed.probe) : error(503, "push_unavailable");
      }
    }
    return error(503, "try_again");
  }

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
    await pushStep("queue_publish", () => Promise.all(jobs.filter((job) => !job.inFlight && job.expiresAt > time).map((job) =>
      enqueue({ deviceId, jobId: job.deliveryId }, job.dueAt, job.expiresAt),
    )));
  }

  async function deliver(deviceId: string, device: Device, payload: PushPayload) {
    if (payload.expiresAt <= now()) return 408;
    const result = await send(device.subscription, payload);
    if (providerStatusOf(result) === 404 || providerStatusOf(result) === 410) {
      for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const current = await store.get(deviceId);
        if (!current || await store.remove(deviceId, current.version)) return 410;
      }
      throw new PushStepError("registration_delete");
    }
    return result;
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
        const result = await deliver(deviceId, device, {
          id: testId,
          title: "Testmelding",
          body: "Meldingen werken op dit toestel.",
          expiresAt: time + TEST_EXPIRY_MS,
        });
        if (typeof result === "object" && "error" in result) {
          return error(503, result.error === "timeout" ? "provider_timeout" : "provider_network");
        }
        const status = typeof result === "number" ? result : result.status;
        if (status === 410) return error(410, "unregistered");
        return status >= 200 && status < 300
          ? pushResponse({ ok: true })
          : pushResponse({ error: "provider_rejected", providerStatus: status }, 503);
      }
      if (jobs && typeof revision === "number") {
        if (revision < device.revision) return pushResponse({ ok: true });
        // Retrying a revision publishes pending work without changing what was committed.
        if (revision === device.revision) {
          await publish(deviceId, device.jobs);
          return pushResponse({ ok: true });
        }

        const claimed = keepClaims(device, time);
        const scheduled = jobs.flatMap((job) => {
          const matching = device.jobs.find((old) =>
            old.id === job.id && old.dueAt === job.dueAt && old.expiresAt === job.expiresAt &&
            old.kind === job.kind && old.title === job.title && old.body === job.body,
          );
          if (claimed.some((claim) => claim.id === job.id)) return matching?.inFlight ? [matching] : [];
          return [matching ?? { ...job, deliveryId: randomUUID() }];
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
    const url = new URL(request.url);
    if (url.pathname === "/api/push-test") {
      try {
        return await handleProbe(request);
      } catch (cause) {
        return unavailable(cause);
      }
    }
    const correctUrl = url.origin === origin;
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
    } catch (cause) {
      return unavailable(cause);
    }
  }

  async function finishDelivery(deviceId: string, jobId: string, retryAt: number | null) {
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const current = await store.get(deviceId);
      const job = current?.value.jobs.find(pending => pending.deliveryId === jobId);
      if (!current || !job?.inFlight) return false;
      const device = current.value;
      const retry = retryAt !== null && Math.max(retryAt, now()) < job.expiresAt;
      const updated: Device = {
        ...device,
        jobs: device.jobs.flatMap(pending => pending.deliveryId !== jobId
          ? [pending]
          : retry ? [{...job, inFlight: false, retryAt}] : []),
        claimed: retry ? device.claimed.filter(claim => claim.id !== job.id) : device.claimed,
      };
      if (await store.set(deviceId, updated, current.version)) return retry;
    }
    throw new PushStepError("registration_write");
  }

  async function dispatch(input: unknown) {
    const message = toQueueMessage(input);
    if (!message) return;
    const { deviceId, jobId } = message;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const current = await store.get(deviceId);
      if (!current) return;
      const device = current.value;
      if (access && device.probe?.deliveryId === jobId) {
        await dispatchProbe(deviceId, jobId);
        return;
      }
      const job = device.jobs.find((pending) => pending.deliveryId === jobId);
      const time = now();
      if (!job || job.inFlight || job.expiresAt <= time) return;
      if (job.dueAt > time) throw new JobNotDue();
      if (job.retryAt && job.retryAt > time) throw new RetryPushDelivery(Math.ceil((job.retryAt - time) / 1000));

      const claimed = keepClaims(device, time);
      if (claimed.some((claim) => claim.id === job.id) || claimed.length >= MAX_CLAIMS_PER_DAY) return;
      const attempts = (job.attempts ?? 0) + 1;
      const updated: Device = {
        ...device,
        jobs: device.jobs.map(pending => pending.deliveryId === jobId
          ? {...job, attempts, inFlight: true, retryAt: undefined} : pending),
        claimed: [...claimed, { id: job.id, at: time }],
      };
      if (!await store.set(deviceId, updated, current.version)) continue;
      // Keep the claim on ambiguous failures. Only an explicit refusal can rearm a live job.
      const result = await deliver(deviceId, device, { id: job.id, title: job.title, body: job.body, expiresAt: job.expiresAt });
      const retryAt = providerRetryAt(result, attempts, now());
      if (await finishDelivery(deviceId, jobId, retryAt) && retryAt !== null) {
        throw new RetryPushDelivery(Math.max(1, Math.ceil((retryAt - now()) / 1000)));
      }
      return;
    }
    throw new Error("Push claim conflict");
  }

  return { handle, dispatch };
}
