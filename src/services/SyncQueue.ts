import * as Database from './Database';
import { NetworkMonitor, registerQueueCallbacks } from './NetworkMonitor';
import { ApiClient } from './ApiClient';
import {
    SyncQueueItem,
    ConflictInfo,
    CompleteDeliveryPayload,
    FailDeliveryPayload,
    LocationPoint,
} from '../types';
import { store } from '../store';
import { removeDelivery, updateDeliveryInStore } from '../store/slices/shiftSlice';
import {
    addQueueItem,
    removeQueueItem,
    updateQueueItemStatus,
    setProcessing,
} from '../store/slices/syncSlice';

const RETRY_CONFIG = {
    baseDelay: 1000,
    maxDelay: 60000,
    maxRetries: 5,
    jitterRange: 1000,
};

const QUEUE_CHECK_INTERVAL = 5000;

let isProcessing = false;
let checkInterval: NodeJS.Timeout | null = null;

function generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

export async function queueCompleteDelivery(payload: CompleteDeliveryPayload): Promise<void> {
    const queueItem: Omit<
        SyncQueueItem,
        'retryCount' | 'maxRetries' | 'lastAttempt' | 'status' | 'errorMessage'
    > = {
        id: generateId(),
        action: 'COMPLETE_DELIVERY',
        payload: JSON.stringify(payload),
        createdAt: Date.now(),
    };

    await Database.transaction(async () => {
        await Database.updateDeliveryStatus(payload.deliveryId, {
            status: 'completed',
            completedAt: payload.completedAt,
            notes: payload.notes,
            synced: false,
        });

        await Database.addToSyncQueue(queueItem);
    });

    store.dispatch(
        addQueueItem({
            ...queueItem,
            retryCount: 0,
            maxRetries: RETRY_CONFIG.maxRetries,
            lastAttempt: null,
            status: 'pending',
            errorMessage: null,
        })
    );

    store.dispatch(
        updateDeliveryInStore({
            id: payload.deliveryId,
            changes: {
                status: 'completed',
                completedAt: payload.completedAt,
                synced: false,
            },
        })
    );

    console.log(`[SyncQueue] Queued COMPLETE_DELIVERY for ${payload.deliveryId}`);
    await processQueueIfOnline();
}

export async function queueFailDelivery(payload: FailDeliveryPayload): Promise<void> {
    const queueItem: Omit<
        SyncQueueItem,
        'retryCount' | 'maxRetries' | 'lastAttempt' | 'status' | 'errorMessage'
    > = {
        id: generateId(),
        action: 'FAIL_DELIVERY',
        payload: JSON.stringify(payload),
        createdAt: Date.now(),
    };

    await Database.transaction(async () => {
        await Database.updateDeliveryStatus(payload.deliveryId, {
            status: 'failed',
            failedAt: payload.failedAt,
            failureReason: payload.reason,
            notes: payload.notes,
            synced: false,
        });

        await Database.addToSyncQueue(queueItem);
    });

    store.dispatch(
        addQueueItem({
            ...queueItem,
            retryCount: 0,
            maxRetries: RETRY_CONFIG.maxRetries,
            lastAttempt: null,
            status: 'pending',
            errorMessage: null,
        })
    );

    store.dispatch(
        updateDeliveryInStore({
            id: payload.deliveryId,
            changes: {
                status: 'failed',
                failedAt: payload.failedAt,
                failureReason: payload.reason,
                synced: false,
            },
        })
    );

    console.log(`[SyncQueue] Queued FAIL_DELIVERY for ${payload.deliveryId}`);
    await processQueueIfOnline();
}

export async function queueLocationSync(locations: LocationPoint[]): Promise<void> {
    if (locations.length === 0) return;

    const queueItem: Omit<
        SyncQueueItem,
        'retryCount' | 'maxRetries' | 'lastAttempt' | 'status' | 'errorMessage'
    > = {
        id: generateId(),
        action: 'SYNC_LOCATIONS',
        payload: JSON.stringify({ locations }),
        createdAt: Date.now(),
    };

    await Database.addToSyncQueue(queueItem);

    store.dispatch(
        addQueueItem({
            ...queueItem,
            retryCount: 0,
            maxRetries: RETRY_CONFIG.maxRetries,
            lastAttempt: null,
            status: 'pending',
            errorMessage: null,
        })
    );

    console.log(`[SyncQueue] Queued SYNC_LOCATIONS with ${locations.length} points`);
    await processQueueIfOnline();
}

export function startQueueProcessor(): void {
    if (checkInterval) return;

    console.log('[SyncQueue] Starting queue processor');

    registerQueueCallbacks(
        () => processQueue(),
        () => stopQueueProcessor()
    );

    processQueue();

    checkInterval = setInterval(() => {
        processQueueIfOnline();
    }, QUEUE_CHECK_INTERVAL);
}

export function stopQueueProcessor(): void {
    if (checkInterval) {
        clearInterval(checkInterval);
        checkInterval = null;
        console.log('[SyncQueue] Stopped queue processor');
    }
}

async function processQueueIfOnline(): Promise<void> {
    const isOnline = await NetworkMonitor.isOnline();
    if (!isOnline) return;

    await processQueue();
}

async function processQueue(): Promise<void> {
    if (isProcessing) return;

    const pendingCount = await Database.getPendingQueueCount();
    if (pendingCount === 0) return;

    isProcessing = true;
    store.dispatch(setProcessing(true));

    let processedCount = 0;
    try {
        console.log(`[SyncQueue] Starting processing ${pendingCount} items`);
        let item = await Database.getNextPendingQueueItem();

        while (item) {
            const isOnline = await NetworkMonitor.isOnline();
            if (!isOnline) {
                console.log('[SyncQueue] Lost connection, pausing processing');
                break;
            }

            await processItem(item);
            processedCount++;
            item = await Database.getNextPendingQueueItem();
        }

        if (processedCount > 0) {
            console.log(`[SyncQueue] Processing complete. Total items: ${processedCount}`);
        }
    } catch (error) {
        console.error('[SyncQueue] Error during processing:', error);
    } finally {
        isProcessing = false;
        store.dispatch(setProcessing(false));
    }
}

async function processItem(item: SyncQueueItem): Promise<void> {
    console.log(`[SyncQueue] Processing ${item.action} (${item.id})`);

    await Database.updateQueueItem(item.id, { status: 'processing' });
    store.dispatch(updateQueueItemStatus({ id: item.id, status: 'processing' }));

    try {
        const result = await executeAction(item);

        if (result.success) {
            await handleSuccess(item);
        } else if (result.conflict) {
            await handleConflict(item, result.conflict);
        } else {
            await handleError(item, result.error || 'Unknown error');
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        await handleError(item, message);
    }
}

async function executeAction(item: SyncQueueItem): Promise<{
    success: boolean;
    conflict?: ConflictInfo;
    error?: string;
}> {
    const payload = JSON.parse(item.payload);

    switch (item.action) {
        case 'COMPLETE_DELIVERY': {
            const response = await ApiClient.completeDelivery(payload.deliveryId, payload);
            return {
                success: response.success,
                conflict: response.conflict || undefined,
            };
        }

        case 'FAIL_DELIVERY': {
            const response = await ApiClient.failDelivery(payload.deliveryId, payload);
            return {
                success: response.success,
                conflict: response.conflict || undefined,
            };
        }

        case 'SYNC_LOCATIONS': {
            const response = await ApiClient.syncLocations(payload.locations);
            return { success: response.received > 0 };
        }

        default:
            return { success: false, error: `Unknown action: ${item.action}` };
    }
}

async function handleSuccess(item: SyncQueueItem): Promise<void> {
    console.log(`[SyncQueue] Success: ${item.action} (${item.id})`);

    const payload = JSON.parse(item.payload);

    await Database.transaction(async () => {
        await Database.removeFromSyncQueue(item.id);

        if (item.action === 'COMPLETE_DELIVERY' || item.action === 'FAIL_DELIVERY') {
            await Database.updateDeliveryStatus(payload.deliveryId, { synced: true });
        } else if (item.action === 'SYNC_LOCATIONS') {
            const locationIds = payload.locations.map((l: LocationPoint) => l.id).filter(Boolean);
            if (locationIds.length > 0) {
                await Database.markLocationsSynced(locationIds);
            }
        }
    });

    store.dispatch(removeQueueItem(item.id));

    if (item.action === 'COMPLETE_DELIVERY' || item.action === 'FAIL_DELIVERY') {
        store.dispatch(
            updateDeliveryInStore({
                id: payload.deliveryId,
                changes: { synced: true },
            })
        );
    }
}

async function handleConflict(item: SyncQueueItem, conflict: ConflictInfo): Promise<void> {
    console.log(`[SyncQueue] Conflict: ${conflict.type} for ${item.id}`);

    const payload = JSON.parse(item.payload);

    switch (conflict.type) {
        case 'ORDER_REASSIGNED':
        case 'ORDER_CANCELLED':
        case 'ORDER_ALREADY_DONE':
            await Database.transaction(async () => {
                await Database.removeFromSyncQueue(item.id);
                await Database.deleteDelivery(payload.deliveryId);
            });

            store.dispatch(removeQueueItem(item.id));
            store.dispatch(removeDelivery(payload.deliveryId));
            console.warn(`[SyncQueue] User notification: ${conflict.message}`);
            break;

        case 'VERSION_MISMATCH':
            await Database.updateQueueItem(item.id, {
                status: 'conflict',
                errorMessage: conflict.message,
            });
            store.dispatch(
                updateQueueItemStatus({
                    id: item.id,
                    status: 'conflict',
                    errorMessage: conflict.message,
                })
            );
            break;

        default:
            console.error(`[SyncQueue] Unknown conflict type: ${conflict.type}`);
    }
}

async function handleError(item: SyncQueueItem, errorMessage: string): Promise<void> {
    const newRetryCount = item.retryCount + 1;

    console.log(`[SyncQueue] Error (attempt ${newRetryCount}/${item.maxRetries}): ${errorMessage}`);

    if (newRetryCount >= item.maxRetries) {
        await Database.updateQueueItem(item.id, {
            status: 'failed',
            retryCount: newRetryCount,
            lastAttempt: Date.now(),
            errorMessage,
        });

        store.dispatch(
            updateQueueItemStatus({
                id: item.id,
                status: 'failed',
                errorMessage,
            })
        );

        console.warn(`[SyncQueue] Max retries reached for ${item.id}`);
    } else {
        const delay = calculateBackoff(newRetryCount);

        await Database.updateQueueItem(item.id, {
            status: 'pending',
            retryCount: newRetryCount,
            lastAttempt: Date.now(),
            errorMessage,
        });

        store.dispatch(
            updateQueueItemStatus({
                id: item.id,
                status: 'pending',
                errorMessage,
            })
        );

        console.log(`[SyncQueue] Will retry ${item.id} in ${delay}ms`);
        await sleep(delay);
    }
}

function calculateBackoff(retryCount: number): number {
    const exponential = RETRY_CONFIG.baseDelay * Math.pow(2, retryCount);
    const capped = Math.min(exponential, RETRY_CONFIG.maxDelay);
    const jitter = Math.random() * RETRY_CONFIG.jitterRange;
    return Math.floor(capped + jitter);
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
