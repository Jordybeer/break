import { ECDH } from "node:crypto";

export const DAY_MS = 86_400_000;
export const JOB_ID = /^[A-Za-z0-9_-]{16,64}$/;
export const DEVICE_ID = /^[A-Za-z0-9_-]{22}$/;
const BODY_LIMIT = 12_288;
const MAX_JOBS = 10;
const expiryByKind = { pause: 120_000, shift: 300_000, timer: 30_000 } as const;

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushJob {
  id: string;
  kind: keyof typeof expiryByKind;
  dueAt: number;
  expiresAt: number;
  title: string;
  body: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function decodeBase64Url(value: unknown, size: number): Buffer | null {
  if (typeof value !== "string" || value.length !== Math.ceil(size * 4 / 3)) return null;
  const bytes = Buffer.from(value, "base64url");
  return bytes.length === size && bytes.toString("base64url") === value ? bytes : null;
}

export function parseSubscription(value: unknown): Subscription | null {
  if (!isRecord(value) || !isRecord(value.keys)) return null;
  const { endpoint, keys } = value;
  if (typeof endpoint !== "string" || endpoint.length > 2048) return null;
  const url = URL.parse(endpoint);
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password) return null;
  if (url.search || url.hash || url.href !== endpoint) return null;

  const providerPath = url.hostname === "fcm.googleapis.com"
    ? /^\/fcm\/send\/[A-Za-z0-9_:.=%-]+$/
    : url.hostname === "updates.push.services.mozilla.com"
      ? /^\/wpush\/v[12]\/[A-Za-z0-9_:.=%-]+$/
      : /^[a-z0-9-]+\.push\.apple\.com$/.test(url.hostname)
        ? /^\/[A-Za-z0-9_:.=%-]+$/
        : null;
  if (!providerPath?.test(url.pathname)) return null;

  const publicKey = decodeBase64Url(keys.p256dh, 65);
  const auth = decodeBase64Url(keys.auth, 16);
  if (!publicKey || publicKey[0] !== 4 || !auth) return null;
  try {
    ECDH.convertKey(publicKey, "prime256v1");
  } catch {
    return null;
  }
  return { endpoint, keys: { p256dh: publicKey.toString("base64url"), auth: auth.toString("base64url") } };
}

function parseJob(value: unknown, now: number): PushJob | null {
  if (!isRecord(value)) return null;
  const { id, kind, dueAt, expiresAt, title, body } = value;
  if (typeof id !== "string" || !JOB_ID.test(id)) return null;
  if (kind !== "pause" && kind !== "shift" && kind !== "timer") return null;
  if (typeof dueAt !== "number" || !Number.isSafeInteger(dueAt) || dueAt <= 0 || dueAt > now + DAY_MS) return null;
  if (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt <= dueAt) return null;
  if (typeof title !== "string" || !title.trim() || title.length > 80) return null;
  if (typeof body !== "string" || body.length > 160 || /[\u0000-\u001f\u007f]/.test(title + body)) return null;
  return { id, kind, dueAt, expiresAt: Math.min(expiresAt, dueAt + expiryByKind[kind]), title, body };
}

export function parseJobs(input: unknown, now: number): PushJob[] | null {
  if (!Array.isArray(input) || input.length > MAX_JOBS) return null;
  const jobs: PushJob[] = [];
  const seen = new Set<string>();
  for (const value of input) {
    const job = parseJob(value, now);
    if (!job || seen.has(job.id)) return null;
    seen.add(job.id);
    if (job.expiresAt > now) jobs.push(job);
  }
  return jobs;
}

export async function readJson(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json" || !request.body) return null;
  const reader = request.body.getReader();
  const buffer = Buffer.alloc(BODY_LIMIT);
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (size + chunk.value.length > BODY_LIMIT) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      buffer.set(chunk.value, size);
      size += chunk.value.length;
    }
    return JSON.parse(buffer.toString("utf8", 0, size)) as unknown;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
