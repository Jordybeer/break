# break. v0.2

React + TypeScript + Vite + Motion. `npm install`, `npm run dev`, `npm run build` (model tests + typecheck + production build).

Storage compatibility: reads and writes the original `break-local-v1` structure on the same origin. No automatic migration or reset. Invalid JSON blocks mutations; backup export is available. Tests use synthetic data only. Timers use timestamps, but foreground browser notifications cannot guarantee alerts on a locked iPhone. No server, no account, no cloud synchronization. Shift presets remain examples.

## v0.3 reliability
Build generates a versioned service worker that precaches the entire static app shell. Offline after successful installation; updates are activated explicitly or when all old clients close. No caching of user records, which remain in the original localStorage key. The previous valid snapshot is stored separately when possible and can be exported. Notification permission/test uses service worker notifications where available. Wake lock is opt-in while a timer is active; it may be revoked by iOS. No scheduled push or lock-screen guarantees. Browser data eviction is still possible. Physical iPhone and offline E2E testing remain open.
