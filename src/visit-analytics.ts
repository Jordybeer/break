const publicOrigin = "https://break.jordy.beer";
const preferenceKey = "break.visit-counting";

// Analytics is limited to the public app home, without URL parameters.
function publicVisitUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.origin === publicOrigin && url.pathname === "/" && !url.searchParams.has("pushtest")) {
      return publicOrigin + "/";
    }
  } catch {
    // Drop an event with an invalid URL.
  }
  return null;
}

export function visitCountingAvailable() {
  return typeof window !== "undefined" && publicVisitUrl(window.location.href) !== null;
}

export function visitCountingAllowed() {
  if (!visitCountingAvailable()) return false;
  try {
    return window.localStorage.getItem(preferenceKey) === "on";
  } catch {
    return false;
  }
}

/** Returns whether the browser saved the choice. */
export function setVisitCounting(allow: boolean) {
  if (!visitCountingAvailable()) return false;
  try {
    if (allow) window.localStorage.setItem(preferenceKey, "on");
    else window.localStorage.removeItem(preferenceKey);
    return true;
  } catch {
    return false;
  }
}

let started = false;

export function startVisitCounting(): void {
  if (started || !visitCountingAllowed()) return;
  started = true;
  void import("@vercel/analytics")
    .then(({ inject }) => {
      if (!visitCountingAllowed()) {
        started = false;
        return;
      }
      inject({
        mode: "production",
        debug: false,
        beforeSend(event) {
          if (event.type !== "pageview" || !visitCountingAllowed()) return null;
          const url = publicVisitUrl(event.url);
          return url ? { type: "pageview", url } : null;
        },
      });
    })
    .catch(() => { started = false; });
}
