# break. v0.2

React + TypeScript + Vite + Motion. `npm install`, `npm run dev`, `npm run build` (model tests + typecheck + production build).

Storage compatibility: reads and writes the original `break-local-v1` structure on the same origin. No automatic migration or reset. Invalid JSON blocks mutations; backup export is available. Tests use synthetic data only. Timers use timestamps, but foreground browser notifications cannot guarantee alerts on a locked iPhone. No server, no account, no cloud synchronization. Shift presets remain examples.

## v0.3 reliability
Build generates a versioned service worker that precaches the entire static app shell. Offline after successful installation; updates are activated explicitly or when all old clients close. No caching of user records, which remain in the original localStorage key. The previous valid snapshot is stored separately when possible and can be exported. Notification permission/test uses service worker notifications where available. Wake lock is opt-in while a timer is active; it may be revoked by iOS. No scheduled push or lock-screen guarantees. Browser data eviction is still possible. Physical iPhone and offline E2E testing remain open.

## v0.4 audit
Current day's unused budget is provisional, not earned reserve. Projection includes the remaining allowance for today. Countdown is derived from the earliest deadline. Import merges missing logs and planning, preserves local shift choices and rejects conflicting/overlapping logs or active timers. No cloud synchronization; Safari and standalone may have separate stores. The UI is more compact, with a bottom-aligned dialog, contrast improvements and selectable graph days. Physical iPhone tests remain open.

## v0.5 interaction
Base UI Drawer for sheets, NumberFlow for minute/second digits, Sonner for explicit successful-save feedback. One timer action in the fixed bottom zone (also on other tabs while active). Existing local storage and model logic are unchanged. Session overruns marked in history, deletion requires confirmation. No haptic workaround, no new backend.

## v0.6 Today
Compact unboxed timer, live work counters based on the planned local shift, condensed metrics, latest break and a separate history sheet. Fixed timer action is retained, with a shorter bottom chrome. The wake-lock toggle is now in settings. Normal portrait viewports target no page scrolling; short/zoomed screens and exceptional states may scroll rather than hide actions. No storage migration.

### Calm counters
Only the active pause timer animates individual digits (240 ms); workday counters use static hours/minutes and do not display seconds. The seconds wheel is base 60. No duplicate elapsed timer in the Today action dock. Workday countdown rounds up; elapsed rounds down. Exact timestamps and warning thresholds unchanged.

## v0.7 calendar
Integrated month navigation, four-category legend, compact week rows, and an explicit multi-select mode for leave/holiday/restore. Absence overlays do not erase shifts; ordinary cycle and bulk operations skip marked days. Absences are excluded from planned working days and reserve, but actual recorded work still counts. Manual marking only, no assumed employer-specific public holiday replacements. Backup import merges optional absence metadata. Existing storage key and historical logs unchanged.

## v0.8 focused polish and local suggestions
Today keeps one animated timer. The existing limit hint can show an optional minute split, not a schedule. No advice outside a planned shift, on leave, during an active pause, with less than 10 minutes left, or without usable budget. Suggestions never exceed 10 minutes per pause or remaining budget; a conservative capacity heuristic avoids cramming. No inference about unrecorded lunches, no notifications, no requirement to spend the full allowance. Recent completed recorded days receive triple weight versus earlier eligible days; context-specific learning requires 3 days and 5 eligible 1–10 minute sessions. Actual reported averages retain outliers. Insights labels recent cross-month trends separately. Calendar selection survives month navigation and previews the intended color. No storage format change.

### Calendar density refinement
Brand header appears only on Today. Calendar uses the full content width without a surrounding card. Week ranges are inferred from the visible dates, with accessible names retained; the shift selector and bulk action remain directly reachable. Calendar help is collapsed by default. No changes to model, storage or advice logic.

## v0.9 shift presets
Vroege 08:00–16:30, normale 08:30–17:00, late 13:30–22:00, zotte Mon 10:00–19:00, Tue/Thu/Fri 10:30–19:00, Wed paid free, Sat 08:30–17:00. Preset selection preserves existing day/location choices. The week bulk button uses Mon/Tue/Thu/Fri/Sat for zotte; paid Wednesday overlays but does not delete the previous assignment. Sunday is non-working in zotte. Calendar continues to use existing month-row week keys, so a week straddling a month is edited in each visible part. Paid free days do not accrue reserve without actual recorded work. Backup validation accepts the additional preset; no new dependencies or storage migration.

## v0.10 polish and scheduling safety
Today uses larger, responsive type and spacing, a clearer active stop button, minute-level secondary timing except near the limit, and confirmation before starting outside planned work. Zotte rows show weekday-specific times beneath the date tiles. Changing a shift applies to the whole calendar week, synchronizing existing month-row keys only on explicit edits; old conflicting split weeks are not silently migrated. Paid Wednesday suppresses leave without deleting it; explicit holiday remains visible. Zotte-only Saturday is inactive under another shift and restored by returning to zotte or explicitly selecting the Saturday. Legacy Saturdays assigned to zotte have no provenance; on switching away they are treated as zotte-only unless explicitly restored. Explicit ordinary Saturday assignments are retained. The bulk action still affects visible dates only. Existing logs, timer timestamps, storage key and dependencies unchanged. Lunch entry not added pending explicit choice of interaction.

## v0.11: day exceptions and notifications
Today’s existing shift row opens a day editor; Calendar > Aanpassen > Eindtijd lets you choose any planned working date. Earlier end is a reversible per-date overlay; it does not prorate the daily 30-minute allowance, change the weekly shift, or delete logs. A temporarily incompatible override is ignored until valid again. Notification preferences are local: select advance warnings from 5/3/2/1:30/1/0:30 minutes, independently enable session and day-limit notifications, and optionally get one reminder before the effective shift end. Existing defaults preserved. Browser notifications remain best-effort while suspended or locked; no server or native scheduling added. Backup merge retains local preferences and date overrides including explicit reset.

## v0.12 coherent audit
Keep elapsed stopwatch as primary; ring fills to the earlier effective session/day allowance; exact warning near limit. Whole-week fill/clear includes adjacent dates, preserves absences and offers scoped undo restoring missing assignments only (never overwrites subsequent edits). Legacy conflicting split presets require explicit week choice first. Adjacent dates carry month labels; Zotte hours collapse independently of day editing. Early-end, notification and storage features retained. Semantic contrast tokens distinguish controls, indicators and calendar fills. Dutch wording is simplified; no new dependencies. Physical device and browser-layout validation still required.

## v0.13 lunch-aware pause planning
Assigned lunch entered per date, fixed 30 min, no inferred lunch. Quick +5/10/15 minute changes are saved locally. Suggestions respect shift start/end and lunch ±30 min, whole duration, 10 min per pause and 30 min total; no duration-exhaustion target. Intervals use conservative 90-minute default and bounded learned gaps from recorded lunch days. Smart notifications default on, once per pause anchor with one-hour cooldown; best effort PWA only. Paid free day configurable by week, with next-week effective date when current-week past dates have planning or records; Wednesday remains legacy default. Other shift times remain fixed (Wednesday working assumed 10:30–19:00). New installs receive a skippable single-step free-day setup. No automatic external scheduling integration or full custom shift editor. Starting in a known forbidden period requires confirmation but can still record actual time. Existing averages/backup/storage preserved.

## v0.14 first-impression consolidation
Settings uses five categories in the existing drawer, with accessible switches and preserved notification/backup controls. Today shows a completed-day state and settles unused allowance at the effective shift end (unless an active pause continues); unplanned logged days remain provisional until midnight. Compact calendar puts the Zotte hours toggle in the week header. Actual footer height is measured to preserve scroll access. Onboarding remains one skippable step; no new dependencies or storage migration. Physical iPhone and browser layout checks remain required.
