import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import test from "node:test";
import { getPushConfig, queueTiming, signedQueueMessages } from "../server/push-configuration.js";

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

test("enables production push only for main with its own configured HTTPS origin", () => {
  const production = { ...env, VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main",
    PUSH_PRODUCTION_ORIGIN: "https://break.jordy.beer" };
  assert.equal(getPushConfig(production)?.origin, "https://break.jordy.beer");
  assert.equal(getPushConfig(production)?.environment, "production");
  assert.equal(getPushConfig(env)?.environment, "preview");
  assert.equal(getPushConfig({ ...production, VERCEL_GIT_COMMIT_REF: "polish" }), null);
  assert.equal(getPushConfig({ ...production, PUSH_PRODUCTION_ORIGIN: undefined }), null);
  assert.equal(getPushConfig({ ...production, PUSH_PRODUCTION_ORIGIN: "https://break.jordy.beer/" }), null);
  assert.equal(getPushConfig({ ...production, BLOB_STORE_ID: undefined }), null);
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

test("compiled Web Push endpoints load in native Node without TypeScript sources", async () => {
  const root = new URL("../", import.meta.url);
  const out = await mkdtemp(join(tmpdir(), "break-push-runtime-"));
  try {
    await writeFile(join(out, "package.json"), '{"type":"module"}');
    await symlink(fileURLToPath(new URL("node_modules", root)), join(out, "node_modules"), "junction");
    for (const directory of ["api", "server"]) {
      await mkdir(join(out, directory));
      const source = new URL(directory + "/", root);
      for (const name of await readdir(source)) {
        if (!name.endsWith(".ts")) continue;
        const input = await readFile(new URL(name, source), "utf8");
        const { outputText } = ts.transpileModule(input, {
          fileName: name,
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        });
        await writeFile(join(out, directory, name.replace(/\.ts$/, ".js")), outputText);
      }
    }
    const inspect = (origin: string, runtimeEnv: NodeJS.ProcessEnv) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `
      import api from './api/push.js';
      import privateTest from './api/push-test.js';
      import queue from './api/push-dispatch.js';
      const origin = ${JSON.stringify(origin)};
      const get = await api.fetch(new Request(origin + '/api/push'));
      const other = await api.fetch(new Request('https://unconfigured.invalid/api/push'));
      const post = await api.fetch(new Request(origin + '/api/push', {method:'POST'}));
      const privatePage = await privateTest.fetch(new Request(origin + '/api/push-test'));
      const callback = await queue.fetch(new Request(origin + '/api/push-dispatch'));
      console.log(JSON.stringify([get.status, (await get.json()).enabled, (await other.json()).enabled, post.status, privatePage.status, callback.status]));
    `], { cwd: out, env: { ...process.env, ...runtimeEnv }, encoding: "utf8" }));
    assert.deepEqual(inspect(env.PUSH_PREVIEW_ORIGIN, {...env, PUSH_PREVIEW_ORIGIN: ""}), [200, false, false, 503, 404, 404]);
    assert.deepEqual(inspect("https://break.jordy.beer", {
      ...env, VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main",
      PUSH_PRODUCTION_ORIGIN: "https://break.jordy.beer", PUSH_TEST_ACCESS_HASH: "1".repeat(64),
    }), [200, true, false, 403, 404, 404]);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
