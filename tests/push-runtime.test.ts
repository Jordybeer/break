import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import test from "node:test";
import { getPushConfig, queueTiming, signedQueueMessages } from "../server/push-configuration.ts";

const pair = createECDH("prime256v1");
pair.setPrivateKey(Buffer.alloc(32, 1));
const env = {
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "polish",
  PUSH_PREVIEW_ORIGIN: "https://polish.jordy.beer",
  PUSH_VAPID_SUBJECT: "mailto:test@example.com",
  PUSH_VAPID_PUBLIC_KEY: pair.getPublicKey().toString("base64url"),
  PUSH_VAPID_PRIVATE_KEY: pair.getPrivateKey().toString("base64url"),
  BLOB_STORE_ID: "store_preview",
};

test("enables the runtime only for the configured preview with a matching VAPID pair and Blob", () => {
  assert.ok(getPushConfig(env));
  assert.equal(getPushConfig({ ...env, VERCEL_ENV: "production" }), null);
  assert.equal(getPushConfig({ ...env, VERCEL_GIT_COMMIT_REF: "main" }), null);
  assert.equal(getPushConfig({ ...env, PUSH_PREVIEW_ORIGIN: "http://polish.jordy.beer" }), null);
  assert.equal(getPushConfig({ ...env, PUSH_VAPID_PRIVATE_KEY: Buffer.alloc(32, 99).toString("base64url") }), null);
  assert.equal(getPushConfig({ ...env, BLOB_STORE_ID: undefined }), null);
});

test("authenticates both opaque IDs in each scheduler message", () => {
  const config = getPushConfig(env)!;
  const messages = signedQueueMessages(config.vapid.privateKey);
  const original = {
    deviceId: "PuHfVXTGdoDYesnuoUGfVA",
    jobId: "092a96c9-0967-4547-a6f2-5f0e7ccd650e",
  };
  const signed = messages.sign(original);
  assert.deepEqual(Object.keys(signed).sort(), ["deviceId", "jobId"]);
  assert.notEqual(signed.jobId, original.jobId);
  assert.deepEqual(messages.verify(signed), original);
  assert.equal(messages.verify(original), null);
  assert.equal(messages.verify({ ...signed, deviceId: "tuWDhtv26N1rV-HshtymkQ" }), null);
  assert.equal(messages.verify({ ...signed, jobId: signed.jobId.replace(/^0/, "1") }), null);
});

test("rounds queue delay up and keeps the queue record without extending provider expiry", () => {
  assert.deepEqual(queueTiming(1000, 1501, 31501), { delaySeconds: 1, retentionSeconds: 60 });
  assert.deepEqual(queueTiming(1000, 101000, 401000), { delaySeconds: 100, retentionSeconds: 400 });
  assert.deepEqual(queueTiming(1000, 500, 1500), { delaySeconds: 0, retentionSeconds: 60 });
});
