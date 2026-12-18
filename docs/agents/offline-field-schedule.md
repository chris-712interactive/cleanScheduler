# Offline field schedule

Read-only PWA for field employees. No migration. No offline queue for check-in, checklists, photos, or payments.

## What is cached

`loadFieldOfflineSnapshot` reads the next 14 tenant-local days of visits assigned to the signed-in user, skipping cancelled rows. It decrypts access notes the same way the visit page does and reads `tenant_visit_checklist_state` when that row exists. A visit with no saved checklist resolves the current template in memory and does **not** insert a checklist snapshot. A missing checklist table or access-code column fails open: the schedule page still renders, and the banner says the copy is not saved yet when the whole read fails.

The browser copy is IndexedDB `cs-field-schedule`, key `` `${tenantId}:${userId}` ``, plus an `active` meta record. `persistFieldOfflineSnapshot` writes only when `active` is that same pair and the session has not been closed.

## Service worker

`public/field-schedule-sw.js` holds the fetch handler. Field employees register `public/support-push-sw.js`, which loads that file with `importScripts`. Both features need scope `/`, and a second worker at that scope would replace the other. Sign-out still deletes the field cache. It unregisters only a leftover `field-schedule-sw.js` registration, not the shared support worker. The fetch handler:

- leaves document requests alone while `navigator.onLine` is true, so sign-in, cookies, and server rendering are unchanged
- while offline, answers a navigation to `/schedule` or `/schedule/{uuid}` with `public/field-offline.html`
- serves the three static shell files from Cache Storage

It does not cache HTML, API responses, auth routes, or cookies. The shell reads IndexedDB. Personalized schedule HTML is never stored in Cache Storage. The shell cache name starts with `cs-field-` and is deleted on sign-out.

`SignOutButton` clears IndexedDB, those caches, and unregisters a leftover field worker before the server sign-out. It does not unregister the shared support worker. The next online `register('/support-push-sw.js')` refills `cs-field-shell-v1`, because `install` does not run again when that script is unchanged. An inactive membership lands on `/access-denied` before the tenant layout, so that page clears the same IndexedDB copy on load and signs out through `SignOutButton`. A non-field session on the tenant host does the same clear so a shared browser does not keep the cleaner’s copy. `user_metadata` is not read. Cookie domain is unchanged.

## Install

Tenant layout metadata points at `public/field-schedule.webmanifest` (`start_url` `/schedule?employee=me&view=today`). The marketing manifest stays `/favicon/manifest.json`. Paths with a dot skip `proxy.ts`, so the worker, shell, and manifest are not rewritten onto a portal prefix.

## UI

`fieldOfflineStatus` is the banner copy. `useOnlineStatus` disables check-in, completion, on-our-way, drop, checklist toggles, checklist photos, and the consultation save while `navigator.onLine` is false. The server render assumes online until the effect runs.
