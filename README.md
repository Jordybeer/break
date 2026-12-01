# break. v0.2

React + TypeScript + Vite + Motion. `npm install`, `npm run dev`, `npm run build` (model tests + typecheck + production build).

Storage compatibility: reads and writes the original `break-local-v1` structure on the same origin. No automatic migration or reset. Invalid JSON blocks mutations; backup export is available. Tests use synthetic data only. Timers use timestamps, but foreground browser notifications cannot guarantee alerts on a locked iPhone. No server, no account, no cloud synchronization. Shift presets remain examples.
