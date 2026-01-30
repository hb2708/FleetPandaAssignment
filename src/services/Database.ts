import * as SQLite from 'expo-sqlite';
import {
    Shift,
    Delivery,
    LocationPoint,
    SyncQueueItem,
    SyncAction,
    FailureReason,
} from '../types';

const DATABASE_NAME = 'fleetpanda.db';
const DATABASE_VERSION = 1;

let db: SQLite.SQLiteDatabase | null = null;

async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
    if (!db) {
        db = await SQLite.openDatabaseAsync(DATABASE_NAME);
    }
    return db;
}

export async function initDatabase(): Promise<void> {
    const database = await getDatabase();

    console.log('[Database] Initializing...');
    const result = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    const currentVersion = result?.user_version ?? 0;

    console.log(`[Database] Current version: ${currentVersion}, Target: ${DATABASE_VERSION}`);

    if (currentVersion < DATABASE_VERSION) {
        await database.execAsync(`PRAGMA user_version = ${DATABASE_VERSION};`);
    }

    await database.execAsync(`
    CREATE TABLE IF NOT EXISTS shifts (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      vehicle_id TEXT NOT NULL,
      vehicle_license_plate TEXT NOT NULL,
      synced INTEGER DEFAULT 1,
      created_at INTEGER DEFAULT (strftime('%s', 'now') * 1000),
      updated_at INTEGER DEFAULT (strftime('%s', 'now') * 1000)
    );

    CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY,
      shift_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      destination_type TEXT NOT NULL,
      destination_name TEXT NOT NULL,
      address TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      products TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      completed_at TEXT,
      failed_at TEXT,
      failure_reason TEXT,
      notes TEXT,
      synced INTEGER DEFAULT 1,
      created_at INTEGER DEFAULT (strftime('%s', 'now') * 1000),
      updated_at INTEGER DEFAULT (strftime('%s', 'now') * 1000),
      FOREIGN KEY (shift_id) REFERENCES shifts(id)
    );

    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      timestamp INTEGER NOT NULL,
      accuracy REAL,
      speed REAL,
      heading REAL,
      synced INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (strftime('%s', 'now') * 1000)
    );

    CREATE TABLE IF NOT EXISTS sync_queue (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      retry_count INTEGER DEFAULT 0,
      max_retries INTEGER DEFAULT 5,
      last_attempt INTEGER,
      status TEXT DEFAULT 'pending',
      error_message TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_deliveries_shift ON deliveries(shift_id);
    CREATE INDEX IF NOT EXISTS idx_locations_synced ON locations(synced);
    CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status);
  `);

    console.log('[Database] Initialization complete');
}

interface ShiftRow {
    id: string;
    driver_id: string;
    start_time: string;
    end_time: string | null;
    status: string;
    vehicle_id: string;
    vehicle_license_plate: string;
    synced: number;
}

interface DeliveryRow {
    id: string;
    shift_id: string;
    sequence: number;
    destination_type: string;
    destination_name: string;
    address: string;
    latitude: number;
    longitude: number;
    products: string;
    status: string;
    completed_at: string | null;
    failed_at: string | null;
    failure_reason: string | null;
    notes: string | null;
    synced: number;
}

interface LocationRow {
    id: number;
    latitude: number;
    longitude: number;
    timestamp: number;
    accuracy: number | null;
    speed: number | null;
    heading: number | null;
    synced: number;
}

interface SyncQueueRow {
    id: string;
    action: string;
    payload: string;
    created_at: number;
    retry_count: number;
    max_retries: number;
    last_attempt: number | null;
    status: string;
    error_message: string | null;
}

export async function saveShift(shift: Shift): Promise<void> {
    const database = await getDatabase();

    await database.runAsync(
        `INSERT OR REPLACE INTO shifts 
     (id, driver_id, start_time, end_time, status, vehicle_id, vehicle_license_plate, synced, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            shift.id,
            shift.driverId,
            shift.startTime,
            shift.endTime || null,
            shift.status,
            shift.vehicle.id,
            shift.vehicle.licensePlate,
            shift.synced ? 1 : 0,
            Date.now(),
        ]
    );

    console.log(`[Database] Saved shift: ${shift.id}`);
}

export async function getTodayShift(): Promise<Shift | null> {
    const database = await getDatabase();
    const today = new Date().toISOString().split('T')[0];

    const row = await database.getFirstAsync<ShiftRow>(
        `SELECT * FROM shifts 
     WHERE date(start_time) = date(?) 
     ORDER BY created_at DESC 
     LIMIT 1`,
        [today]
    );

    if (!row) return null;
    return mapRowToShift(row);
}

function mapRowToShift(row: ShiftRow): Shift {
    return {
        id: row.id,
        driverId: row.driver_id,
        startTime: row.start_time,
        endTime: row.end_time,
        status: row.status as 'active' | 'completed' | 'cancelled',
        vehicle: {
            id: row.vehicle_id,
            licensePlate: row.vehicle_license_plate,
        },
        synced: row.synced === 1,
    };
}

export async function saveDeliveries(deliveries: Delivery[]): Promise<void> {
    const database = await getDatabase();

    await database.withTransactionAsync(async () => {
        for (const delivery of deliveries) {
            await database.runAsync(
                `INSERT OR REPLACE INTO deliveries 
         (id, shift_id, sequence, destination_type, destination_name, address,
          latitude, longitude, products, status, completed_at, failed_at,
          failure_reason, notes, synced, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    delivery.id,
                    delivery.shiftId,
                    delivery.sequence,
                    delivery.destinationType,
                    delivery.destinationName,
                    delivery.address,
                    delivery.latitude,
                    delivery.longitude,
                    JSON.stringify(delivery.products),
                    delivery.status,
                    delivery.completedAt || null,
                    delivery.failedAt || null,
                    delivery.failureReason || null,
                    delivery.notes || null,
                    delivery.synced ? 1 : 0,
                    Date.now(),
                ]
            );
        }
    });

    console.log(`[Database] Saved ${deliveries.length} deliveries`);
}

export async function getDeliveriesByShiftId(shiftId: string): Promise<Delivery[]> {
    const database = await getDatabase();

    const rows = await database.getAllAsync<DeliveryRow>(
        `SELECT * FROM deliveries WHERE shift_id = ? ORDER BY sequence ASC`,
        [shiftId]
    );

    return rows.map(mapRowToDelivery);
}

function mapRowToDelivery(row: DeliveryRow): Delivery {
    return {
        id: row.id,
        shiftId: row.shift_id,
        sequence: row.sequence,
        destinationType: row.destination_type as 'hub' | 'terminal',
        destinationName: row.destination_name,
        address: row.address,
        latitude: row.latitude,
        longitude: row.longitude,
        products: JSON.parse(row.products),
        status: row.status as 'pending' | 'completed' | 'failed',
        completedAt: row.completed_at,
        failedAt: row.failed_at,
        failureReason: row.failure_reason as FailureReason | null,
        notes: row.notes,
        synced: row.synced === 1,
    };
}

export async function updateDeliveryStatus(
    deliveryId: string,
    updates: Partial<{
        status: string;
        completedAt: string;
        failedAt: string;
        failureReason: string;
        notes: string;
        synced: boolean;
    }>
): Promise<void> {
    const database = await getDatabase();

    const setClauses: string[] = ['updated_at = ?'];
    const values: (string | number | null)[] = [Date.now()];

    if (updates.status !== undefined) {
        setClauses.push('status = ?');
        values.push(updates.status);
    }
    if (updates.completedAt !== undefined) {
        setClauses.push('completed_at = ?');
        values.push(updates.completedAt);
    }
    if (updates.failedAt !== undefined) {
        setClauses.push('failed_at = ?');
        values.push(updates.failedAt);
    }
    if (updates.failureReason !== undefined) {
        setClauses.push('failure_reason = ?');
        values.push(updates.failureReason);
    }
    if (updates.notes !== undefined) {
        setClauses.push('notes = ?');
        values.push(updates.notes);
    }
    if (updates.synced !== undefined) {
        setClauses.push('synced = ?');
        values.push(updates.synced ? 1 : 0);
    }

    values.push(deliveryId);
    await database.runAsync(`UPDATE deliveries SET ${setClauses.join(', ')} WHERE id = ?`, values);
    console.log(`[Database] Updated delivery status: ${deliveryId}`);
}

export async function deleteDelivery(deliveryId: string): Promise<void> {
    const database = await getDatabase();
    await database.runAsync('DELETE FROM deliveries WHERE id = ?', [deliveryId]);
    console.log(`[Database] Deleted delivery: ${deliveryId}`);
}

export async function saveLocation(location: LocationPoint): Promise<number> {
    const database = await getDatabase();

    const result = await database.runAsync(
        `INSERT INTO locations (latitude, longitude, timestamp, accuracy, speed, heading, synced)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
            location.latitude,
            location.longitude,
            location.timestamp,
            location.accuracy ?? null,
            location.speed ?? null,
            location.heading ?? null,
            location.synced ? 1 : 0,
        ]
    );

    return result.lastInsertRowId;
}

export async function getUnsyncedLocations(limit: number = 50): Promise<LocationPoint[]> {
    const database = await getDatabase();

    const rows = await database.getAllAsync<LocationRow>(
        `SELECT * FROM locations WHERE synced = 0 ORDER BY timestamp ASC LIMIT ?`,
        [limit]
    );

    return rows.map(mapRowToLocation);
}

function mapRowToLocation(row: LocationRow): LocationPoint {
    return {
        id: row.id,
        latitude: row.latitude,
        longitude: row.longitude,
        timestamp: row.timestamp,
        accuracy: row.accuracy ?? 0,
        speed: row.speed ?? null,
        heading: row.heading ?? null,
        synced: row.synced === 1,
    };
}

export async function markLocationsSynced(ids: number[]): Promise<void> {
    if (ids.length === 0) return;

    const database = await getDatabase();
    const placeholders = ids.map(() => '?').join(',');

    await database.runAsync(`UPDATE locations SET synced = 1 WHERE id IN (${placeholders})`, ids);
    console.log(`[Database] Marked ${ids.length} locations as synced`);
}

export async function getUnsyncedLocationCount(): Promise<number> {
    const database = await getDatabase();

    const result = await database.getFirstAsync<{ count: number }>(
        `SELECT COUNT(*) as count FROM locations WHERE synced = 0`
    );

    return result?.count ?? 0;
}

export async function cleanupOldLocations(): Promise<number> {
    const database = await getDatabase();
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

    const threshold = await database.getFirstAsync<{ id: number }>(
        `SELECT id FROM locations WHERE synced = 1 AND timestamp < ? LIMIT 1`,
        [sevenDaysAgo]
    );

    if (!threshold) return 0;

    const result = await database.runAsync(
        `DELETE FROM locations WHERE synced = 1 AND timestamp < ?`,
        [sevenDaysAgo]
    );

    console.log(`[Database] Cleaned up ${result.changes} old locations`);
    return result.changes;
}

export async function addToSyncQueue(
    item: Omit<
        SyncQueueItem,
        'retryCount' | 'maxRetries' | 'lastAttempt' | 'status' | 'errorMessage'
    >
): Promise<void> {
    const database = await getDatabase();

    await database.runAsync(
        `INSERT INTO sync_queue (id, action, payload, created_at, retry_count, max_retries, status)
     VALUES (?, ?, ?, ?, 0, 5, 'pending')`,
        [item.id, item.action, item.payload, item.createdAt]
    );

    console.log(`[Database] Added to sync queue: ${item.action}`);
}

export async function getNextPendingQueueItem(): Promise<SyncQueueItem | null> {
    const database = await getDatabase();

    const row = await database.getFirstAsync<SyncQueueRow>(
        `SELECT * FROM sync_queue 
     WHERE status = 'pending' 
     ORDER BY created_at ASC 
     LIMIT 1`
    );

    if (!row) return null;
    return mapRowToSyncQueueItem(row);
}

export async function getAllQueueItems(): Promise<SyncQueueItem[]> {
    const database = await getDatabase();

    const rows = await database.getAllAsync<SyncQueueRow>(
        `SELECT * FROM sync_queue ORDER BY created_at ASC`
    );

    return rows.map(mapRowToSyncQueueItem);
}

function mapRowToSyncQueueItem(row: SyncQueueRow): SyncQueueItem {
    return {
        id: row.id,
        action: row.action as SyncAction,
        payload: row.payload,
        createdAt: row.created_at,
        retryCount: row.retry_count,
        maxRetries: row.max_retries,
        lastAttempt: row.last_attempt,
        status: row.status as 'pending' | 'processing' | 'failed' | 'conflict',
        errorMessage: row.error_message,
    };
}

export async function updateQueueItem(
    id: string,
    updates: Partial<{
        status: string;
        retryCount: number;
        lastAttempt: number;
        errorMessage: string;
    }>
): Promise<void> {
    const database = await getDatabase();

    const setClauses: string[] = [];
    const values: (string | number | null)[] = [];

    if (updates.status !== undefined) {
        setClauses.push('status = ?');
        values.push(updates.status);
    }
    if (updates.retryCount !== undefined) {
        setClauses.push('retry_count = ?');
        values.push(updates.retryCount);
    }
    if (updates.lastAttempt !== undefined) {
        setClauses.push('last_attempt = ?');
        values.push(updates.lastAttempt);
    }
    if (updates.errorMessage !== undefined) {
        setClauses.push('error_message = ?');
        values.push(updates.errorMessage);
    }

    if (setClauses.length === 0) return;
    values.push(id);
    await database.runAsync(`UPDATE sync_queue SET ${setClauses.join(', ')} WHERE id = ?`, values);
}

export async function removeFromSyncQueue(id: string): Promise<void> {
    const database = await getDatabase();
    await database.runAsync('DELETE FROM sync_queue WHERE id = ?', [id]);
    console.log(`[Database] Removed from sync queue: ${id}`);
}

export async function getPendingQueueCount(): Promise<number> {
    const database = await getDatabase();

    const result = await database.getFirstAsync<{ count: number }>(
        `SELECT COUNT(*) as count FROM sync_queue WHERE status = 'pending'`
    );

    return result?.count ?? 0;
}

export async function transaction(callback: () => Promise<void>): Promise<void> {
    const database = await getDatabase();
    await database.withTransactionAsync(callback);
}

export async function clearAllData(): Promise<void> {
    const database = await getDatabase();

    await database.execAsync(`
        DELETE FROM sync_queue;
        DELETE FROM locations;
        DELETE FROM deliveries;
        DELETE FROM shifts;
    `);

    console.log('[Database] All data cleared');
}
