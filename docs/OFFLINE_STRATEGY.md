# Offline & Reconciliation Strategy

This document outlines the offline-first implementation for the fleet tracking platform, specifically focusing on data integrity during network transitions and server-side reconciliation of delivery statuses.

## 1. Offline Capability Mapping

| Flow | Offline Support | Local Source | Sync Trigger |
|------|-----------------|--------------|--------------|
| Shift Initialization | Required | SQLite | On application boot |
| Delivery Workflow | Full support | SQLite | Queue-based (FIFO) |
| GPS Telemetry | Full support | SQLite | Batch-based (20 pts) |
| Map Visibility | Limited | Tile Cache | Pre-fetching on shift start |

## 2. The Persistence Queue

 Mutation events (e.g., completing a delivery) are treated as transactional units. When an action is performed, it is simultaneously persisted to the domain table (e.g., `deliveries`) and recorded in the `sync_queue`.

### Queue Processing Rules
- **Order Guarantees**: Actions are processed in FIFO order to ensure sequential integrity (e.g., "Arrived" must sync before "Completed").
- **Idempotency**: All mutations carry a client-generated `offlineId`. The server uses this as an idempotency key to prevent double-processing on retry.
- **Retry Mechanism**: Failed sync tasks are retried with an exponential backoff (base 1s, max 60s) to prevent overwhelming the API gateway during recovery.

## 3. Conflict Resolution

We employ a **Server Authority** model for state reconciliation. While the UI updates optimistically, the server remains the final arbiter of truth.

### Reconciliation Scenario: Reassignment
A common edge case occurs when a driver completes a delivery offline that has been reassigned by an admin in the interim.

**Resolution Steps**:
1. **Detection**: The Sync Engine attempts to push the `COMPLETE_DELIVERY` action.
2. **Rejection**: The server returns a `409 Conflict` (REASSIGNED) because the delivery's `assigned_to` field no longer matches the current driver.
3. **Rollback**: The mobile client discards the sync task and reverts the local status of the delivery.
4. **Notification**: The user is notified via a non-blocking toast or banner that the delivery state has changed at the server level.

### Common Conflict Types
- `ORDER_REASSIGNED`: Command discarded; local record updated to match server.
- `ORDER_CANCELLED`: Local record removed; user notified.
- `VERSION_MISMATCH`: Client must pull latest state and retry/reconcile.

## 4. Operational Recovery

- **Queue Persistence**: The `sync_queue` table lives in SQLite and is hydratable. If the process is terminated, the queue is re-initialized on the next boot.
- **Network Awareness**: The engine utilizes `NetInfo` listeners to automatically pause/resume queue processing, reducing unnecessary wake-ups during deep-zone operations.
- **Stale Tasks**: Tasks older than 24 hours are marked as failed and require manual driver intervention to prevent synchronizing irrelevant historical state.
