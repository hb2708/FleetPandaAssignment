# Scaling Strategy - Fleet Tracking Platform

## Overview

This document addresses the scalability challenges of a fleet tracking platform, specifically the scenario of **10,000 drivers sending GPS updates every 30 seconds**.

---

## The Scaling Challenge

### Numbers

| Metric | Calculation | Value |
|--------|-------------|-------|
| Drivers | Given | 10,000 |
| Update Interval | Given | 30 seconds |
| Updates per Minute | 10,000 / 0.5 | 20,000 |
| Updates per Hour | 20,000 × 60 | 1,200,000 |
| Updates per Day | 1,200,000 × 24 | 28,800,000 |
| Payload Size (uncompressed) | ~200 bytes | 200 B |
| Daily Data Volume | 28.8M × 200B | ~5.76 GB |

### Peak Load Considerations

- Shift changes cause burst traffic (e.g., 8 AM: all drivers start)
- Need to handle 3-5x sustained load during peaks
- Target: **100,000 writes/minute** at peak

---

## Mobile-Side Optimizations

### 1. Batching Location Updates

Instead of sending each GPS point individually, we batch multiple points:

```typescript
// Configuration
const BATCH_SIZE = 20;        // Locations per batch
const BATCH_INTERVAL = 60000; // Force send every 60 seconds

// Batching logic
class LocationBatcher {
  private buffer: Location[] = [];
  
  addLocation(location: Location) {
    this.buffer.push(location);
    
    if (this.buffer.length >= BATCH_SIZE) {
      this.flush();
    }
  }
  
  flush() {
    if (this.buffer.length === 0) return;
    
    const batch = [...this.buffer];
    this.buffer = [];
    
    // Send batch to server
    syncQueue.add({
      action: 'SYNC_LOCATIONS',
      payload: { locations: batch }
    });
  }
}
```

**Impact**: Reduces API calls by 20x (from 2/min to 0.1/min per driver)

### 2. Compression

#### Protocol Buffers for GPS Data

JSON is verbose. Protobuf reduces payload size by 60-80%:

```protobuf
syntax = "proto3";

message LocationUpdate {
  double latitude = 1;
  double longitude = 2;
  int64 timestamp = 3;
  float accuracy = 4;
  float speed = 5;
}

message LocationBatch {
  string driver_id = 1;
  repeated LocationUpdate locations = 2;
}
```

**Size Comparison**:

| Format | Single Location | Batch of 20 |
|--------|-----------------|-------------|
| JSON | 180 bytes | 3,600 bytes |
| Protobuf | 35 bytes | 720 bytes |
| Protobuf + Gzip | 28 bytes | 380 bytes |

#### Implementation

```typescript
import { encode } from 'protobufjs';
import pako from 'pako';

function compressLocationBatch(locations: Location[]): Uint8Array {
  // 1. Encode to Protobuf
  const proto = LocationBatch.encode({ 
    driverId, 
    locations 
  }).finish();
  
  // 2. Gzip compress
  return pako.gzip(proto);
}

// API call with compressed payload
fetch('/api/v1/locations/batch', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/x-protobuf',
    'Content-Encoding': 'gzip',
  },
  body: compressLocationBatch(batch),
});
```

### 3. Delta Encoding

Only send changes from the previous location:

```typescript
// Instead of absolute coordinates
{ lat: 37.7749295, lng: -122.4194155 }

// Send deltas (smaller numbers = better compression)
{ dLat: +0.0001234, dLng: -0.0000567 }
```

---

## Battery Optimization Strategies

### Adaptive Tracking Based on Context

![Adaptive Tracking](https://mermaid.ink/img/Zmxvd2NoYXJ0IFRECiAgICBTdGFydFtTdGFydCBUcmFja2luZ10gLS0-IE1vdGlvbntNb3Rpb24gRGV0ZWN0ZWQ_fQogICAgTW90aW9uIC0tPnxZZXN8IFNwZWVke1NwZWVkIENoZWNrfQogICAgTW90aW9uIC0tPnxOb3wgTG93UG93ZXJbTG93IFBvd2VyIE1vZGU8YnIvPjEgdXBkYXRlLzUgbWluXQogICAgCiAgICBTcGVlZCAtLT58IkhpZ2h3YXkgKD41MG1waCkifCBIaWdod2F5W0xvdyBBY2N1cmFjeTxici8-MSB1cGRhdGUvbWluXQogICAgU3BlZWQgLS0-fCJVcmJhbiAoMTAtNTBtcGgpInwgVXJiYW5bTWVkaXVtIEFjY3VyYWN5PGJyLz4xIHVwZGF0ZS8zMHNdCiAgICBTcGVlZCAtLT58IldhbGtpbmcgKDwxMG1waCkifCBXYWxraW5nW0hpZ2ggQWNjdXJhY3k8YnIvPjEgdXBkYXRlLzE1c10KICAgIAogICAgSGlnaHdheSAmIFVyYmFuICYgV2Fsa2luZyAtLT4gQ29udGludWVbQ29udGludWUgVHJhY2tpbmddCiAgICBMb3dQb3dlciAtLT4gTW90aW9u)

### Implementation

```typescript
import * as Location from 'expo-location';

function getTrackingOptions(speed: number): LocationOptions {
  if (speed > 22) { // > 50 mph
    return {
      accuracy: Location.Accuracy.Low,
      timeInterval: 60000,
      distanceInterval: 500,
    };
  } else if (speed > 4.5) { // 10-50 mph
    return {
      accuracy: Location.Accuracy.Balanced,
      timeInterval: 30000,
      distanceInterval: 100,
    };
  } else { // < 10 mph or walking
    return {
      accuracy: Location.Accuracy.High,
      timeInterval: 15000,
      distanceInterval: 20,
    };
  }
}
```

### Geofencing for Delivery Stops

```typescript
// When arriving at delivery location
await Location.startGeofencingAsync('DELIVERY_GEOFENCE', [
  {
    latitude: delivery.lat,
    longitude: delivery.lng,
    radius: 100, // 100 meters
    notifyOnExit: true,
  },
]);

// Stop continuous tracking, wait for exit event
await Location.stopLocationUpdatesAsync('BACKGROUND_LOCATION');
```

### Battery Impact Summary

| Strategy | Battery Savings | Trade-off |
|----------|-----------------|-----------|
| Batching | 15-20% | Slight delay in server updates |
| Adaptive accuracy | 25-35% | Lower accuracy at high speeds |
| Geofencing at stops | 40-50% | Requires delivery location data |
| Motion detection | 20-30% | Brief delay detecting movement |

---

## Backend Infrastructure Recommendations

### Architecture for Scale

![Backend Architecture](https://mermaid.ink/img/Zmxvd2NoYXJ0IFRCCiAgICBzdWJncmFwaCBJbmdlc3Rpb25bIkluZ2VzdGlvbiBMYXllciJdCiAgICAgICAgTEJbTG9hZCBCYWxhbmNlcjxici8-SEFQcm94eS9BTEJdCiAgICAgICAgSTFbSW5nZXN0aW9uIFBvZCAxXQogICAgICAgIEkyW0luZ2VzdGlvbiBQb2QgMl0KICAgICAgICBJM1tJbmdlc3Rpb24gUG9kIE5dCiAgICBlbmQKICAgIAogICAgc3ViZ3JhcGggTWVzc2FnaW5nWyJNZXNzYWdlIFF1ZXVlIl0KICAgICAgICBLYWZrYVtBcGFjaGUgS2Fma2E8YnIvPlBhcnRpdGlvbmVkIGJ5IGRyaXZlcl9pZF0KICAgIGVuZAogICAgCiAgICBzdWJncmFwaCBQcm9jZXNzaW5nWyJQcm9jZXNzaW5nIExheWVyIl0KICAgICAgICBDb25zdW1lcjFbQ29uc3VtZXIgR3JvdXAgMV0KICAgICAgICBDb25zdW1lcjJbQ29uc3VtZXIgR3JvdXAgMl0KICAgIGVuZAogICAgCiAgICBzdWJncmFwaCBTdG9yYWdlWyJTdG9yYWdlIExheWVyIl0KICAgICAgICBUaW1lc2NhbGVEQlsoVGltZXNjYWxlREI8YnIvPlRpbWUtc2VyaWVzIGRhdGEpXQogICAgICAgIFJlZGlzWyhSZWRpczxici8-TGF0ZXN0IHBvc2l0aW9ucyldCiAgICAgICAgUzNbKFMzL0dDUzxici8-SGlzdG9yaWNhbCBhcmNoaXZlKV0KICAgIGVuZAogICAgCiAgICBzdWJncmFwaCBTZXJ2aW5nWyJTZXJ2aW5nIExheWVyIl0KICAgICAgICBBUElbUkVTVCBBUEldCiAgICAgICAgV1NbV2ViU29ja2V0IFNlcnZlcl0KICAgIGVuZAogICAgCiAgICBMQiAtLT4gSTEgJiBJMiAmIEkzCiAgICBJMSAmIEkyICYgSTMgLS0-IEthZmthCiAgICBLYWZrYSAtLT4gQ29uc3VtZXIxICYgQ29uc3VtZXIyCiAgICBDb25zdW1lcjEgJiBDb25zdW1lcjJbCiAgICBDb25zdW1lcjIgLS0-IFRpbWVzY2FsZURCICYgUmVkaXMKICAgIFRpbWVzY2FsZURCIC0tPnwiMzAtZGF5IHJvbGxvZmYifCBTMwogICAgUmVkaXMgLS0-IFdTCiAgICBUaW1lc2NhbGVEQiAtLT4gQVBJ)

### Component Sizing

| Component | Sizing | Justification |
|-----------|--------|---------------|
| **Ingestion Pods** | 5-10 pods, 2 vCPU each | Handle burst traffic, horizontal scale |
| **Kafka** | 10 partitions, 3 replicas | Partition by driver_id for ordering |
| **TimescaleDB** | 16 vCPU, 64GB RAM | Time-series optimized, hypertables |
| **Redis** | 8GB RAM, cluster mode | Store 10K latest positions |

### Database Design for GPS Data

**TimescaleDB Hypertable** (time-series optimized PostgreSQL):

```sql
-- Create hypertable for location data
CREATE TABLE locations (
    time        TIMESTAMPTZ NOT NULL,
    driver_id   TEXT NOT NULL,
    latitude    DOUBLE PRECISION NOT NULL,
    longitude   DOUBLE PRECISION NOT NULL,
    accuracy    REAL,
    speed       REAL
);

SELECT create_hypertable('locations', 'time');

-- Create continuous aggregate for dashboard
CREATE MATERIALIZED VIEW driver_positions_5min
WITH (timescaledb.continuous) AS
SELECT 
    time_bucket('5 minutes', time) AS bucket,
    driver_id,
    last(latitude, time) AS latitude,
    last(longitude, time) AS longitude,
    avg(speed) AS avg_speed
FROM locations
GROUP BY bucket, driver_id;

-- Retention policy: 30 days hot, then archive
SELECT add_retention_policy('locations', INTERVAL '30 days');
```

### Redis for Real-Time Positions

```typescript
// Store latest position per driver (for admin dashboard)
await redis.hset(`driver:${driverId}`, {
  lat: location.latitude,
  lng: location.longitude,
  timestamp: location.timestamp,
  speed: location.speed,
});

// Set TTL for automatic cleanup of inactive drivers
await redis.expire(`driver:${driverId}`, 300); // 5 minutes
```

---

## CDN Strategy for Map Tiles

### Problem

- Map tiles are large (10-50KB each)
- Drivers repeatedly traverse same routes
- Offline access needed for low-connectivity areas

### Solution: Multi-Tier Caching

![CDN Strategy](https://mermaid.ink/img/Zmxvd2NoYXJ0IExSCiAgICBzdWJncmFwaCBEZXZpY2VbIvCfk7EgRGV2aWNlIl0KICAgICAgICBBcHBDYWNoZVtBcHAgVGlsZSBDYWNoZTxici8-NTAwTUIgbGltaXRdCiAgICBlbmQKICAgIAogICAgc3ViZ3JhcGggRWRnZVsi8J-MkCBDRE4gRWRnZSJdCiAgICAgICAgQ2xvdWRGcm9udFtDbG91ZEZyb250L0Zhc3RseTxici8-UmVnaW9uYWwgUE9Qc10KICAgIGVuZAogICAgCiAgICBzdWJncmFwaCBPcmlnaW5bIvCfl7rvuI8gT3JpZ2luIl0KICAgICAgICBUaWxlU2VydmVyW1RpbGUgU2VydmVyPGJyLz5QcmUtcmVuZGVyZWQgdGlsZXNdCiAgICAgICAgR29vZ2xlW0dvb2dsZSBNYXBzIEFQSTxici8-RmFsbGJhY2tdCiAgICBlbmQKICAgIAogICAgQXBwQ2FjaGUgLS0-fE1pc3N8IENsb3VkRnJvbnQKICAgIENsb3VkRnJvbnQgLS0-fE1pc3N8IFRpbGVTZXJ2ZXIKICAgIFRpbGVTZXJ2ZXIgLS0-fE1pc3N8IEdvb2dsZQ==)

### Implementation

1. **Device Cache**: Expo's `Image.prefetch` for frequently visited areas
2. **CDN Edge**: CloudFront with 24-hour TTL for tiles
3. **Tile Pre-rendering**: Generate tiles for common delivery zones

```typescript
// Pre-cache tiles for driver's route
async function cacheRoutesTiles(deliveries: Delivery[]) {
  for (const delivery of deliveries) {
    const tileUrl = getTileUrl(delivery.lat, delivery.lng, 15);
    await Image.prefetch(tileUrl);
  }
}
```

---

## Summary: Scaling Checklist

### Mobile Optimizations
- [x] Batch 20 locations per API call
- [x] Protobuf + Gzip compression (80% size reduction)
- [x] Adaptive tracking based on speed
- [x] Geofencing to pause at delivery stops
- [x] Motion detection to pause when stationary

### Backend Optimizations
- [x] Kafka for ingestion buffering
- [x] TimescaleDB for time-series storage
- [x] Redis for real-time position cache
- [x] Horizontal scaling of ingestion pods
- [x] Partitioning by driver_id

### Network Optimizations
- [x] CDN for map tiles
- [x] Device-level tile caching
- [x] Delta encoding for location updates
- [x] Gzip transport compression
