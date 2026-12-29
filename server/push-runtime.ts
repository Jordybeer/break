import {
  BlobAccessError, BlobError, BlobPreconditionFailedError, BlobServiceNotAvailable,
  BlobServiceRateLimited, BlobStoreNotFoundError, BlobStoreSuspendedError, del, get, put,
} from "@vercel/blob";
import { CLOUD_EVENT_TYPE_V2BETA, QueueClient } from "@vercel/queue";
import { sendNotification, WebPushError } from "web-push";
import { getPushConfig, PUSH_TOPIC, queueTiming, signedQueueMessages } from "./push-configuration.js";
import { createPushService, JobNotDue, PushStepError, RetryPushDelivery, pushResponse } from "./push-service.js";
import type { Device, DeviceStore } from "./push-service.js";

const config = getPushConfig(process.env);

function requireDeviceVersion(version: string): string {
  if (!version.trim() || /^W\//i.test(version.trim())) throw new PushStepError("registration_version");
  return version;
}

function blobWriteFailure(error: unknown) {
  if (error instanceof BlobAccessError) return "access_denied";
  if (error instanceof BlobStoreNotFoundError) return "store_not_found";
  if (error instanceof BlobStoreSuspendedError) return "store_suspended";
  if (error instanceof BlobServiceRateLimited) return "rate_limited";
  if (error instanceof BlobServiceNotAvailable) return "service_unavailable";
  if (!(error instanceof BlobError)) return "unexpected";
  // The SDK exposes these specific authentication failures through BlobError.
  if (error.message.startsWith("Vercel Blob: OIDC is enabled for this project, but not for the ")) return "oidc_environment";
  if (error.message.startsWith("Vercel Blob: No blob credentials found.")) return "missing_credentials";
  return "blob_error";
}

type PushConfig = NonNullable<typeof config>;

export function privateDeviceStore(auth: PushConfig["blob"], blob = { get, put, del },
  environment: PushConfig["environment"] = "preview"): DeviceStore {
  const prefix = environment === "production" ? "break-production-web-push" : "break-polish-web-push";
  const path = (key: string) => prefix + "/v1/devices/" + key + ".json";
  return {
    async get(key) {
      // Conditional mutations need the version for the uncompressed stored representation.
      const result = await blob.get(path(key), {
        ...auth, access: "private", useCache: false,
        headers: { "accept-encoding": "identity" },
      });
      if (!result || result.statusCode !== 200 || !result.stream) return null;
      const value = await new Response(result.stream).json() as Device;
      return { version: requireDeviceVersion(result.blob.etag), value };
    },
    async set(key, value, version) {
      const match = version === null ? {} : { ifMatch: requireDeviceVersion(version) };
      try {
        await blob.put(path(key), JSON.stringify(value), {
          ...auth,
          access: "private",
          contentType: "application/json",
          addRandomSuffix: false,
          allowOverwrite: version !== null,
          ttlDays: 30,
          ...match,
        });
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) return false;
        console.warn("Push device storage unavailable", { step: "registration_write", reason: blobWriteFailure(error) });
        throw error;
      }
    },
    async remove(key, version) {
      try {
        await blob.del(path(key), { ...auth, ifMatch: requireDeviceVersion(version) });
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) return false;
        throw error;
      }
    },
  };
}

function retryAfterSeconds(value: unknown, now: number) {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  const seconds = /^\d+$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - now) / 1000);
  return Number.isSafeInteger(seconds) ? Math.max(0, seconds) : undefined;
}

function initialize(options: PushConfig) {
  const queue = new QueueClient({ telemetry: { isEnabled: false } });
  const signed = signedQueueMessages(options.vapid.privateKey);
  const service = createPushService({
    origin: options.origin,
    publicKey: options.vapid.publicKey,
    testAccessHash: options.environment === "preview" ? process.env.PUSH_TEST_ACCESS_HASH : undefined,
    store: privateDeviceStore(options.blob, undefined, options.environment),
    now: Date.now,
    async enqueue(message, dueAt, expiresAt) {
      const now = Date.now();
      if (now >= expiresAt) return;
      await queue.send(PUSH_TOPIC, signed.sign(message), {
        ...queueTiming(now, dueAt, expiresAt),
        idempotencyKey: "push-" + message.jobId,
      });
    },
    async send(subscription, payload) {
      const remaining = payload.expiresAt - Date.now();
      if (remaining <= 0) return 408;
      try {
        const response = await sendNotification(subscription, JSON.stringify(payload), {
          vapidDetails: options.vapid,
          TTL: Math.floor(remaining / 1000),
          urgency: "high",
          timeout: Math.min(5_000, remaining),
        });
        return response.statusCode;
      } catch (error) {
        // Push provider errors may include the private endpoint and response body.
        if (error instanceof WebPushError) {
          const retryAfter = retryAfterSeconds(error.headers["retry-after"], Date.now());
          return retryAfter === undefined ? error.statusCode : {status:error.statusCode,retryAfterSeconds:retryAfter};
        }
        return { error: error instanceof Error && error.message === "Socket timeout" ? "timeout" : "network" };
      }
    },
  });
  const callback = queue.handleCallback(async (payload, { topicName }) => {
    const message = topicName === PUSH_TOPIC ? signed.verify(payload) : null;
    if (!message) return;
    try {
      await service.dispatch(message);
    } catch (error) {
      if (error instanceof JobNotDue || error instanceof RetryPushDelivery) throw error;
      throw new Error("Push state temporarily unavailable");
    }
  }, {
    retry: (error, { deliveryCount }) => deliveryCount >= 5
      ? { acknowledge: true }
      : { afterSeconds: error instanceof RetryPushDelivery ? error.afterSeconds : error instanceof JobNotDue ? 1 : 3 },
  });
  return { service, callback };
}

const runtime = config ? initialize(config) : null;

export async function push(request: Request) {
  if (runtime) return runtime.service.handle(request);
  return request.method === "GET"
    ? pushResponse({ enabled: false })
    : pushResponse({ error: "push_unavailable" }, 503);
}

export async function pushTest(request: Request) {
  return runtime && config?.environment === "preview"
    ? runtime.service.handle(request)
    : pushResponse({ error: "not_found" }, 404);
}

export async function consumePush(request: Request) {
  if (!runtime || request.method !== "POST" ||
      request.headers.get("ce-type") !== CLOUD_EVENT_TYPE_V2BETA ||
      request.headers.get("ce-vqsqueuename") !== PUSH_TOPIC) {
    return new Response(null, { status: 404 });
  }
  return runtime.callback(request);
}
