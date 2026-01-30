import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Database from './Database';
import { queueLocationSync } from './SyncQueue';
import { LocationPoint, LocationConfig, LocationAccuracy } from '../types';

export const LOCATION_TASK_NAME = 'BACKGROUND_LOCATION_TASK';

const LOCATION_BATCH_SIZE = 20;
const FORCE_SYNC_INTERVAL = 60000;

let isTracking = false;
let lastSyncTime = 0;
let locationBuffer: LocationPoint[] = [];

const ACCURACY_CONFIGS: Record<LocationAccuracy, LocationConfig> = {
    high: {
        accuracy: 'high',
        timeInterval: 15000,
        distanceInterval: 20,
    },
    balanced: {
        accuracy: 'balanced',
        timeInterval: 30000,
        distanceInterval: 100,
    },
    low: {
        accuracy: 'low',
        timeInterval: 60000,
        distanceInterval: 500,
    },
};

export async function requestPermissions(): Promise<boolean> {
    console.log('[LocationTracker] Requesting permissions...');

    const { status: foregroundStatus } = await Location.requestForegroundPermissionsAsync();

    if (foregroundStatus !== 'granted') {
        console.warn('[LocationTracker] Foreground permission denied');
        return false;
    }

    const { status: backgroundStatus } = await Location.requestBackgroundPermissionsAsync();

    if (backgroundStatus !== 'granted') {
        console.warn('[LocationTracker] Background permission denied. Will track in foreground-only.');
    }

    console.log('[LocationTracker] Permissions granted');
    return true;
}

export async function startTracking(accuracy: LocationAccuracy = 'balanced'): Promise<boolean> {
    if (isTracking) {
        console.log('[LocationTracker] Already tracking');
        return true;
    }

    const { status: foregroundStatus } = await Location.getForegroundPermissionsAsync();
    const { status: backgroundStatus } = await Location.getBackgroundPermissionsAsync();

    if (foregroundStatus !== 'granted') {
        console.error('[LocationTracker] No foreground permission, cannot start');
        return false;
    }

    const config = ACCURACY_CONFIGS[accuracy];
    console.log(`[LocationTracker] Starting tracking with ${accuracy} accuracy`);

    try {
        if (backgroundStatus === 'granted') {
            await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
                accuracy: mapAccuracy(config.accuracy),
                timeInterval: config.timeInterval,
                distanceInterval: config.distanceInterval,
                foregroundService: {
                    notificationTitle: 'FleetPanda Active',
                    notificationBody: 'Tracking your location for deliveries',
                    notificationColor: '#4A90D9',
                },
                activityType: Location.ActivityType.AutomotiveNavigation,
                showsBackgroundLocationIndicator: true,
                deferredUpdatesInterval: config.timeInterval,
                deferredUpdatesDistance: config.distanceInterval,
            });
            console.log('[LocationTracker] Background tracking started');
        } else {
            console.warn('[LocationTracker] Using foreground-only tracking');
            await startForegroundTracking(config);
        }

        isTracking = true;
        lastSyncTime = Date.now();
        return true;
    } catch (error) {
        console.error('[LocationTracker] Failed to start tracking:', error);
        return false;
    }
}

export async function stopTracking(): Promise<void> {
    if (!isTracking) return;

    console.log('[LocationTracker] Stopping tracking...');

    try {
        const isTaskRegistered = await TaskManager.isTaskRegisteredAsync(LOCATION_TASK_NAME);
        if (isTaskRegistered) {
            await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
        }

        await flushLocationBuffer();
        isTracking = false;
        console.log('[LocationTracker] Tracking stopped');
    } catch (error) {
        console.error('[LocationTracker] Error stopping tracking:', error);
    }
}

export async function setAccuracy(accuracy: LocationAccuracy): Promise<void> {
    if (!isTracking) return;

    console.log(`[LocationTracker] Changing accuracy to ${accuracy}`);
    await stopTracking();
    await startTracking(accuracy);
}

export function isTrackingActive(): boolean {
    return isTracking;
}

async function startForegroundTracking(config: LocationConfig): Promise<void> {
    await Location.watchPositionAsync(
        {
            accuracy: mapAccuracy(config.accuracy),
            timeInterval: config.timeInterval,
            distanceInterval: config.distanceInterval,
        },
        (location) => {
            handleLocationUpdate(location);
        }
    );
}

async function handleLocationUpdate(location: Location.LocationObject): Promise<void> {
    const point: LocationPoint = {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        timestamp: location.timestamp,
        accuracy: location.coords.accuracy ?? 0,
        speed: location.coords.speed,
        heading: location.coords.heading,
        synced: false,
    };

    console.log(
        `[LocationTracker] New location: (${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}) ` +
        `accuracy=${point.accuracy?.toFixed(1)}m speed=${point.speed?.toFixed(1)}m/s`
    );

    try {
        const id = await Database.saveLocation(point);
        point.id = id;
        locationBuffer.push(point);
        await checkAndSyncBatch();
        await adaptAccuracyToSpeed(point.speed);
    } catch (error) {
        console.error('[LocationTracker] Error processing location:', error);
    }
}

async function checkAndSyncBatch(): Promise<void> {
    const shouldSync =
        locationBuffer.length >= LOCATION_BATCH_SIZE ||
        Date.now() - lastSyncTime >= FORCE_SYNC_INTERVAL;

    if (shouldSync && locationBuffer.length > 0) {
        await flushLocationBuffer();
    }
}

async function flushLocationBuffer(): Promise<void> {
    if (locationBuffer.length === 0) return;

    const batch = [...locationBuffer];
    locationBuffer = [];
    lastSyncTime = Date.now();

    console.log(`[LocationTracker] Flushing ${batch.length} locations to sync queue`);

    try {
        await queueLocationSync(batch);
    } catch (error) {
        console.error('[LocationTracker] Error flushing buffer:', error);
        locationBuffer = [...batch, ...locationBuffer];
    }
}

async function adaptAccuracyToSpeed(speed: number | null): Promise<void> {
    if (speed === null) return;

    const isTaskRegistered = await TaskManager.isTaskRegisteredAsync(LOCATION_TASK_NAME);
    if (!isTaskRegistered) return;

    let targetAccuracy: LocationAccuracy;
    if (speed > 22) {
        targetAccuracy = 'low';
    } else if (speed > 4.5) {
        targetAccuracy = 'balanced';
    } else {
        targetAccuracy = 'high';
    }

    void targetAccuracy;
}

TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
    if (error) {
        console.error('[LocationTracker] Background task error:', error);
        return;
    }

    if (data) {
        const { locations } = data as { locations: Location.LocationObject[] };
        console.log(`[LocationTracker] Background: received ${locations.length} locations`);

        for (const location of locations) {
            await handleLocationUpdate(location);
        }
    }
});

function mapAccuracy(accuracy: LocationAccuracy): Location.Accuracy {
    switch (accuracy) {
        case 'high':
            return Location.Accuracy.High;
        case 'balanced':
            return Location.Accuracy.Balanced;
        case 'low':
            return Location.Accuracy.Low;
        default:
            return Location.Accuracy.Balanced;
    }
}
