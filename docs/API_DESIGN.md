# Fleet Tracking API Specification

This document defines the interface between the mobile client and the backend services. The protocol is designed for high-latency environments with specific focus on idempotency and offline reconciliation.

## 1. Protocol & Versioning

- **Transport**: HTTPS/TLS 1.3
- **Base URL**: `https://api.fleetpanda.com/v1`
- **Versioning**: Major versioning in the URL path. Minor/patch changes are non-breaking.

### Deprecation Headers
When a version is slated for sunset, the following headers will be present:
- `X-API-Sunset-Date`: ISO timestamp of planned decommissioning.
- `X-API-Sunset-URL`: Link to migration guide.

## 2. Authentication Flow

Authentication uses JWT tokens. Refresh tokens should be stored in secure hardware on the device.

![Authentication Flow](https://mermaid.ink/img/c2VxdWVuY2VEaWFncmFtCiAgICBwYXJ0aWNpcGFudCBDbGllbnQKICAgIHBhcnRpY2lwYW50IEFQSQogICAgCiAgICBDbGllbnQtPj5BUEk6IFBPU1QgL2F1dGgvbG9naW4geyBlbWFpbCwgcGFzc3dvcmQgfQogICAgQVBJLS0-PkNsaWVudDogeyBhY2Nlc3NUb2tlbiwgcmVmcmVzaFRva2VuLCBleHBpcmVzSW4gfQogICAgCiAgICBOb3RlIG92ZXIgQ2xpZW50OiBUb2tlbiBleHBpcmVzICgxaHIpCiAgICAKICAgIENsaWVudC0-PkFQSTogUE9TVCAvYXV0aC9yZWZyZXNoIHsgcmVmcmVzaFRva2VuIH0KICAgIEFQSS0tPj5DbGllbnQ6IHsgbmV3QWNjZXNzVG9rZW4gfQ==)

### Endpoints

#### `POST /auth/login`
**Payload**:
```typescript
{
  email: string;
  password: string;
  deviceId: string; // Used for unique session tracking and push targeting
}
```

## 3. Operations & Delivery Workflow

### `GET /shifts/today`
Retrieves the driver's active shift and all assigned deliveries for the day.
**Response**:
```typescript
{
  shift: { id: string; startTime: string; status: string; };
  deliveries: Array<{
    id: string;
    sequence: number;
    destinationName: string;
    address: string;
    latitude: number;
    longitude: number;
    products: Array<{ type: string; quantity: number }>;
    status: 'pending' | 'completed' | 'failed';
  }>;
}
```

### `POST /deliveries/:id/complete`
Marks a delivery as successful. Includes idempotency check via `offlineId`.
**Payload**:
```typescript
{
  completedAt: string;
  actualQuantities: Array<{ type: string; gallons: number }>;
  signature?: string; // base64
  notes?: string;
  offlineId: string; // Client-generated UUID to prevent double-processing
}
```

### `POST /deliveries/:id/fail`
Records a failed delivery attempt.
**Payload**:
```typescript
{
  failedAt: string;
  reason: 'ACCESS_ISSUE' | 'VEHICLE_ISSUE' | 'UNAVAILABLE' | 'OTHER';
  offlineId: string;
}
```

## 4. GPS & Location Ingestion

### `POST /locations/batch`
Batched telemetry upload. Frequency and polling are managed client-side.
**Payload**:
```typescript
{
  locations: Array<{
    lat: number;
    lng: number;
    ts: number; // Unix epoch (ms)
    acc: number; // horizontal accuracy in decimal
  }>;
}
```
*Note: This endpoint is optimized for high volume. Client should batch at least 15-20 points per request.*

## 5. Conflict Resolution Strategy

Conflicts are primarily detected via `VERSION_MISMATCH` or `ORDER_REASSIGNED` statuses in response to POST requests.

| Conflict | Behavior |
|----------|----------|
| `ORDER_REASSIGNED` | Client removes local record; sync task is discarded. |
| `VERSION_MISMATCH` | Client pulls latest state and presents resolution UI if necessary. |

### Idempotency
Clients **must** provide a unique `id` (offlineId) for every state-changing mutation. The server caches these IDs for 24 hours to ensure that retrying a sync task does not result in duplicate records.

## 6. Error Codes

- `401`: Token expired or invalid.
- `409`: Conflict detected (see payload for server state).
- `429`: Rate limit exceeded (client should pause sync queue).
- `503`: Service unavailable (client should retry with exponential backoff).
