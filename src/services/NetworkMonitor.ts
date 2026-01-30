import * as Network from 'expo-network';
import { store } from '../store';
import { setOnlineStatus } from '../store/slices/syncSlice';

// Callbacks registered by other modules to avoid circular imports
let onComingOnlineCallback: (() => void) | null = null;
let onGoingOfflineCallback: (() => void) | null = null;

/**
 * Register callbacks for network state changes.
 * Used by SyncQueue to avoid circular imports.
 */
export function registerQueueCallbacks(onOnline: () => void, onOffline: () => void): void {
    onComingOnlineCallback = onOnline;
    onGoingOfflineCallback = onOffline;
}

let isOnlineState = true;
type NetworkCallback = (isOnline: boolean) => void;
const listeners: Set<NetworkCallback> = new Set();

export async function initialize(): Promise<void> {
    console.log('[NetworkMonitor] Initializing...');

    const state = await Network.getNetworkStateAsync();
    isOnlineState = state.isConnected === true && state.isInternetReachable !== false;

    console.log(`[NetworkMonitor] Initial state: ${isOnlineState ? 'online' : 'offline'}`);
    store.dispatch(setOnlineStatus(isOnlineState));
    startPolling();
}

export function cleanup(): void {
    stopPolling();
    listeners.clear();
    console.log('[NetworkMonitor] Cleaned up');
}

export async function isOnline(): Promise<boolean> {
    const state = await Network.getNetworkStateAsync();
    const currentlyOnline = state.isConnected === true && state.isInternetReachable !== false;

    if (currentlyOnline !== isOnlineState) {
        handleNetworkChange(currentlyOnline);
    }

    return currentlyOnline;
}

export function isOnlineSync(): boolean {
    return isOnlineState;
}

const POLL_INTERVAL = 5000;
let pollTimer: NodeJS.Timeout | null = null;

function startPolling(): void {
    if (pollTimer) return;

    pollTimer = setInterval(async () => {
        try {
            const state = await Network.getNetworkStateAsync();
            const currentlyOnline =
                state.isConnected === true && state.isInternetReachable !== false;

            if (currentlyOnline !== isOnlineState) {
                handleNetworkChange(currentlyOnline);
            }
        } catch (error) {
            console.error('[NetworkMonitor] Polling error:', error);
        }
    }, POLL_INTERVAL);
}

function stopPolling(): void {
    if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
}

function handleNetworkChange(newOnlineState: boolean): void {
    const wasOnline = isOnlineState;
    isOnlineState = newOnlineState;

    console.log(
        `[NetworkMonitor] Network changed: ${wasOnline ? 'online' : 'offline'} -> ${newOnlineState ? 'online' : 'offline'}`
    );

    store.dispatch(setOnlineStatus(newOnlineState));

    listeners.forEach((callback) => {
        try {
            callback(newOnlineState);
        } catch (error) {
            console.error('[NetworkMonitor] Listener error:', error);
        }
    });

    if (newOnlineState && !wasOnline) {
        console.log('[NetworkMonitor] Coming online, starting queue processor');
        onComingOnlineCallback?.();
    } else if (!newOnlineState && wasOnline) {
        console.log('[NetworkMonitor] Going offline, stopping queue processor');
        onGoingOfflineCallback?.();
    }
}

export const NetworkMonitor = {
    initialize,
    cleanup,
    isOnline,
    isOnlineSync,
};
