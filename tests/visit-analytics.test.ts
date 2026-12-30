import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import type { BeforeSend } from "@vercel/analytics";
import { setVisitCounting, startVisitCounting, visitCountingAllowed, visitCountingAvailable } from "../src/visit-analytics";

const home = "https://break.jordy.beer/";

function setGlobal(t: TestContext, name: "window" | "document", value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}

test("Vercel counts only opted-in pageviews on the public homepage", async t => {
  const stored = new Map<string, string>();
  let blockStorage = false;
  const browser = {
    location: new URL(home + "?campaign=private#personal"),
    localStorage: {
      getItem(key: string) {
        if (blockStorage) throw new Error("Storage is unavailable");
        return stored.get(key) ?? null;
      },
      setItem(key: string, value: string) { stored.set(key, value); },
      removeItem(key: string) { stored.delete(key); },
    },
    vaq: [] as [string, unknown?][],
  };
  const scripts: { src: string }[] = [];
  setGlobal(t, "window", browser);
  setGlobal(t, "document", {
    head: {
      querySelector: () => null,
      appendChild: (element: { src: string }) => scripts.push(element),
    },
    createElement: () => ({ dataset: {} }),
  });

  assert.equal(visitCountingAvailable(), true);
  assert.equal(visitCountingAllowed(), false);
  startVisitCounting();
  await setImmediate();
  assert.equal(scripts.length, 0);

  assert.equal(setVisitCounting(true), true);
  assert.equal(visitCountingAllowed(), true);
  startVisitCounting();
  assert.equal(setVisitCounting(false), true);
  await import("@vercel/analytics");
  await setImmediate();
  assert.equal(scripts.length, 0);

  assert.equal(setVisitCounting(true), true);
  startVisitCounting();
  startVisitCounting();
  await setImmediate();
  assert.deepEqual(scripts.map(script => script.src), ["/_vercel/insights/script.js"]);
  const beforeSend = browser.vaq.find(([command]) => command === "beforeSend")?.[1] as BeforeSend;
  assert.equal(typeof beforeSend, "function");
  assert.deepEqual(beforeSend({ type: "pageview", url: browser.location.href }), { type: "pageview", url: home });

  for (const url of [home + "?pushtest", home + "settings", "https://polish.jordy.beer/", "invalid"]) {
    assert.equal(beforeSend({ type: "pageview", url }), null);
    browser.location = new URL(url, home);
    assert.equal(visitCountingAvailable(), false);
    assert.equal(visitCountingAllowed(), false);
  }

  browser.location = new URL(home);
  assert.equal(beforeSend({ type: "event", url: home }), null);
  blockStorage = true;
  assert.equal(beforeSend({ type: "pageview", url: home }), null);
  blockStorage = false;
  assert.equal(setVisitCounting(false), true);
  assert.equal(visitCountingAllowed(), false);
  assert.equal(stored.size, 0);
  assert.equal(beforeSend({ type: "pageview", url: home }), null);
});
