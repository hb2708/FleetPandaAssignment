
import * as SecureStore from 'expo-secure-store';
import {
    LoginRequest,
    LoginResponse,
    Shift,
    Delivery,
    CompleteDeliveryPayload,
    FailDeliveryPayload,
    ConflictInfo,
    LocationPoint,
    ApiError,
} from '../types';

const API_BASE_URL = 'https://api.fleetpanda.com/v1';

const MOCK_MODE = true;

const STORAGE_KEYS = {
    ACCESS_TOKEN: 'auth_access_token',
    REFRESH_TOKEN: 'auth_refresh_token',
};

async function getAccessToken(): Promise<string | null> {
    return SecureStore.getItemAsync(STORAGE_KEYS.ACCESS_TOKEN);
}

async function storeTokens(accessToken: string, refreshToken: string): Promise<void> {
    await Promise.all([
        SecureStore.setItemAsync(STORAGE_KEYS.ACCESS_TOKEN, accessToken),
        SecureStore.setItemAsync(STORAGE_KEYS.REFRESH_TOKEN, refreshToken),
    ]);
}

async function clearTokens(): Promise<void> {
    await Promise.all([
        SecureStore.deleteItemAsync(STORAGE_KEYS.ACCESS_TOKEN),
        SecureStore.deleteItemAsync(STORAGE_KEYS.REFRESH_TOKEN),
    ]);
}

async function request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    endpoint: string,
    body?: unknown
): Promise<T> {
    const url = `${API_BASE_URL}${endpoint}`;
    const token = await getAccessToken();

    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
    };

    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }

    console.log(`[ApiClient] ${method} ${endpoint}`);

    const response = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
    });

    if (response.status === 401) {
        const refreshed = await tryRefreshToken();
        if (refreshed) {
            return request(method, endpoint, body);
        }
        throw new Error('Session expired. Please login again.');
    }

    const data = await response.json();

    if (!response.ok) {
        const error = data as ApiError;
        throw new Error(error.message || `Request failed: ${response.status}`);
    }

    return data as T;
}

async function tryRefreshToken(): Promise<boolean> {
    const refreshToken = await SecureStore.getItemAsync(STORAGE_KEYS.REFRESH_TOKEN);
    if (!refreshToken) return false;

    try {
        const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken }),
        });

        if (!response.ok) {
            await clearTokens();
            return false;
        }

        const data = await response.json();
        await SecureStore.setItemAsync(STORAGE_KEYS.ACCESS_TOKEN, data.accessToken);
        return true;
    } catch {
        await clearTokens();
        return false;
    }
}

function mockId(): string {
    return `mock-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

const MOCK_SHIFT: Shift = {
    id: 'shift-001',
    driverId: 'driver-001',
    startTime: new Date().toISOString(),
    endTime: null,
    status: 'active',
    vehicle: {
        id: 'vehicle-001',
        licensePlate: 'ABC-1234',
    },
    synced: true,
};

const MOCK_DELIVERIES: Delivery[] = [
    {
        id: 'delivery-001',
        shiftId: 'shift-001',
        sequence: 1,
        destinationType: 'terminal',
        destinationName: 'Viman Nagar Fuel Station',
        address: 'Near Phoenix Marketcity, Viman Nagar, Pune 411014',
        latitude: 18.5679,
        longitude: 73.9143,
        products: [
            { type: 'diesel', quantityGallons: 500 },
            { type: 'petrol', quantityGallons: 300 },
        ],
        status: 'pending',
        completedAt: null,
        failedAt: null,
        failureReason: null,
        notes: null,
        synced: true,
    },
    {
        id: 'delivery-002',
        shiftId: 'shift-001',
        sequence: 2,
        destinationType: 'hub',
        destinationName: 'Hinjewadi IT Park Hub',
        address: 'Phase 1, Hinjewadi, Pune 411057',
        latitude: 18.5913,
        longitude: 73.7389,
        products: [{ type: 'diesel', quantityGallons: 1000 }],
        status: 'pending',
        completedAt: null,
        failedAt: null,
        failureReason: null,
        notes: null,
        synced: true,
    },
    {
        id: 'delivery-003',
        shiftId: 'shift-001',
        sequence: 3,
        destinationType: 'terminal',
        destinationName: 'Baner Highstreet Terminal',
        address: 'Baner Road, Balewadi Phata, Pune 411045',
        latitude: 18.5597,
        longitude: 73.7799,
        products: [{ type: 'petrol', quantityGallons: 400 }],
        status: 'pending',
        completedAt: null,
        failedAt: null,
        failureReason: null,
        notes: null,
        synced: true,
    },
    {
        id: 'delivery-004',
        shiftId: 'shift-001',
        sequence: 4,
        destinationType: 'terminal',
        destinationName: 'Kothrud Depot Terminal',
        address: 'Paud Road, Kothrud, Pune 411038',
        latitude: 18.5074,
        longitude: 73.8077,
        products: [{ type: 'diesel', quantityGallons: 1200 }],
        status: 'pending',
        completedAt: null,
        failedAt: null,
        failureReason: null,
        notes: null,
        synced: true,
    },
    {
        id: 'delivery-005',
        shiftId: 'shift-001',
        sequence: 5,
        destinationType: 'hub',
        destinationName: 'Magarpatta City Hub',
        address: 'Hadapsar, Pune 411028',
        latitude: 18.5156,
        longitude: 73.9272,
        products: [{ type: 'diesel', quantityGallons: 2000 }],
        status: 'pending',
        completedAt: null,
        failedAt: null,
        failureReason: null,
        notes: null,
        synced: true,
    },
];

async function login(credentials: LoginRequest): Promise<LoginResponse> {
    if (MOCK_MODE) {
        console.log('[ApiClient] Mock login');
        await new Promise((resolve) => setTimeout(resolve, 800));

        const response: LoginResponse = {
            accessToken: 'mock-access-token-' + mockId(),
            refreshToken: 'mock-refresh-token-' + mockId(),
            expiresIn: 3600,
            user: {
                id: 'driver-001',
                name: 'John Driver',
                email: credentials.email,
                vehicleId: 'vehicle-001',
            },
        };

        await storeTokens(response.accessToken, response.refreshToken);
        return response;
    }

    const response = await request<LoginResponse>('POST', '/auth/login', credentials);
    await storeTokens(response.accessToken, response.refreshToken);
    return response;
}

async function logout(): Promise<void> {
    await clearTokens();
    console.log('[ApiClient] Logged out');
}

async function getTodayShift(): Promise<{
    shift: Shift;
    deliveries: Delivery[];
}> {
    if (MOCK_MODE) {
        console.log('[ApiClient] Mock getTodayShift');
        await new Promise((resolve) => setTimeout(resolve, 500));
        return {
            shift: MOCK_SHIFT,
            deliveries: [...MOCK_DELIVERIES],
        };
    }

    return request('GET', '/shifts/today');
}

async function completeDelivery(
    deliveryId: string,
    payload: CompleteDeliveryPayload
): Promise<{
    success: boolean;
    delivery: Delivery;
    conflict: ConflictInfo | null;
}> {
    if (MOCK_MODE) {
        console.log('[ApiClient] Mock completeDelivery', deliveryId);
        await new Promise((resolve) => setTimeout(resolve, 600));

        const original = MOCK_DELIVERIES.find((d) => d.id === deliveryId);
        const delivery: Delivery = original
            ? {
                ...original,
                status: 'completed',
                completedAt: payload.completedAt,
            }
            : {
                id: deliveryId,
                shiftId: 'shift-001',
                sequence: 1,
                destinationType: 'terminal',
                destinationName: 'Unknown',
                address: 'Unknown',
                latitude: 0,
                longitude: 0,
                products: [],
                status: 'completed',
                completedAt: payload.completedAt,
                failedAt: null,
                failureReason: null,
                notes: null,
                synced: true,
            };

        return {
            success: true,
            delivery,
            conflict: null,
        };
    }

    return request('POST', `/deliveries/${deliveryId}/complete`, payload);
}

async function failDelivery(
    deliveryId: string,
    payload: FailDeliveryPayload
): Promise<{
    success: boolean;
    delivery: Delivery;
    conflict: ConflictInfo | null;
}> {
    if (MOCK_MODE) {
        console.log('[ApiClient] Mock failDelivery', deliveryId);
        await new Promise((resolve) => setTimeout(resolve, 600));

        const original = MOCK_DELIVERIES.find((d) => d.id === deliveryId);
        const delivery: Delivery = original
            ? {
                ...original,
                status: 'failed',
                failedAt: payload.failedAt,
                failureReason: payload.reason,
            }
            : {
                id: deliveryId,
                shiftId: 'shift-001',
                sequence: 1,
                destinationType: 'terminal',
                destinationName: 'Unknown',
                address: 'Unknown',
                latitude: 0,
                longitude: 0,
                products: [],
                status: 'failed',
                completedAt: null,
                failedAt: payload.failedAt,
                failureReason: payload.reason,
                notes: null,
                synced: true,
            };

        return {
            success: true,
            delivery,
            conflict: null,
        };
    }

    return request('POST', `/deliveries/${deliveryId}/fail`, payload);
}

async function syncLocations(locations: LocationPoint[]): Promise<{
    received: number;
    lastProcessed: string;
}> {
    if (MOCK_MODE) {
        console.log('[ApiClient] Mock syncLocations', locations.length);
        await new Promise((resolve) => setTimeout(resolve, 400));
        return {
            received: locations.length,
            lastProcessed: new Date().toISOString(),
        };
    }

    return request('POST', '/locations/batch', { locations });
}

async function hasValidSession(): Promise<boolean> {
    const token = await getAccessToken();
    return token !== null;
}

export const ApiClient = {
    login,
    logout,
    getTodayShift,
    completeDelivery,
    failDelivery,
    syncLocations,
    hasValidSession,
    clearTokens,
};
