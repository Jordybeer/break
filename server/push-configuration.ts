import { createECDH, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { DEVICE_ID, decodeBase64Url, isRecord } from "./push-input.js";
import type { QueueMessage } from "./push-service.js";

export const PUSH_TOPIC = "break-polish-web-push";

export function getPushConfig(env: NodeJS.ProcessEnv) {
  const preview = env.VERCEL_ENV === "preview" && env.VERCEL_GIT_COMMIT_REF === "polish";
  const production = env.VERCEL_ENV === "production" && env.VERCEL_GIT_COMMIT_REF === "main";
  if (!preview && !production) return null;
  const configuredOrigin = preview ? env.PUSH_PREVIEW_ORIGIN : env.PUSH_PRODUCTION_ORIGIN;
  const origin = URL.parse(configuredOrigin ?? "");
  if (!origin || origin.protocol !== "https:" || origin.origin !== configuredOrigin) return null;
  const subject = env.PUSH_VAPID_SUBJECT ?? "";
  const contact = URL.parse(subject);
  if (!contact || (contact.protocol !== "mailto:" && contact.protocol !== "https:")) return null;
  if (contact.protocol === "mailto:" && !contact.pathname.includes("@")) return null;
  if (contact.protocol === "https:" && (contact.hostname === "localhost" || contact.username || contact.password)) return null;
  const publicKey = decodeBase64Url(env.PUSH_VAPID_PUBLIC_KEY, 65);
  const privateKey = decodeBase64Url(env.PUSH_VAPID_PRIVATE_KEY, 32);
  if (!publicKey || !privateKey) return null;
  try {
    const pair = createECDH("prime256v1");
    pair.setPrivateKey(privateKey);
    if (!pair.getPublicKey().equals(publicKey)) return null;
  } catch {
    return null;
  }
  const token = env.BLOB_READ_WRITE_TOKEN?.trim();
  const storeId = env.BLOB_STORE_ID?.trim();
  if (!token && !storeId) return null;
  return {
    environment: production ? "production" as const : "preview" as const,
    origin: origin.origin,
    vapid: { subject, publicKey: publicKey.toString("base64url"), privateKey: privateKey.toString("base64url") },
    blob: token ? { token } : { storeId },
  };
}

export function queueTiming(now: number, dueAt: number, expiresAt: number) {
  return {
    delaySeconds: Math.max(0, Math.ceil((dueAt - now) / 1000)),
    retentionSeconds: Math.max(60, Math.ceil((expiresAt - now) / 1000)),
  };
}

export function signedQueueMessages(vapidPrivateKey: string) {
  const key = Buffer.from(hkdfSync("sha256", Buffer.from(vapidPrivateKey, "base64url"), "", "break/push/queue/v1", 32));
  const digest = ({ deviceId, jobId }: QueueMessage) => createHmac("sha256", key).update(deviceId + "." + jobId).digest();
  return {
    sign(message: QueueMessage): QueueMessage {
      return { deviceId: message.deviceId, jobId: message.jobId + "." + digest(message).toString("base64url") };
    },
    verify(value: unknown): QueueMessage | null {
      if (!isRecord(value) || typeof value.deviceId !== "string" || !DEVICE_ID.test(value.deviceId)) return null;
      if (typeof value.jobId !== "string") return null;
      const match = /^([a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/.exec(value.jobId);
      if (!match) return null;
      const signature = decodeBase64Url(match[2], 32);
      const message = { deviceId: value.deviceId, jobId: match[1] };
      return signature && timingSafeEqual(signature, digest(message)) ? message : null;
    },
  };
}
