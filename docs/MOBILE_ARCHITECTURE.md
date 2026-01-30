# Mobile Architecture: Fleet Tracking & Logistics

This document outlines the technical architecture for the driver-facing mobile application. The system is designed for high reliability in field environments, with a focus on robust offline handling and background GPS continuity.

## 1. System Overview

The application follows a local-first pattern where the device remains the primary state holder, synchronizing with the backend as connectivity allows.

![System Overview](https://mermaid.ink/img/Zmxvd2NoYXJ0IFRCCiAgICBzdWJncmFwaCBNb2JpbGVbIvCfk7EgTW9iaWxlIENsaWVudCAoUmVhY3QgTmF0aXZlKSJdCiAgICAgICAgVUlbVXNlciBJbnRlcmZhY2VdCiAgICAgICAgUmVkdXhbU3RhdGUgTWFuYWdlbWVudF0KICAgICAgICBTUUxpdGVbKExvY2FsIFN0b3JhZ2UpXQogICAgICAgIFN5bmNFbmdpbmVbU3luY2hyb25pemF0aW9uIEVuZ2luZV0KICAgICAgICBMb2NhdGlvblNlcnZpY2VbR1BTIFNlcnZpY2VdCiAgICBlbmQKICAgIAogICAgc3ViZ3JhcGggQmFja2VuZFsi4piB77iPIEJhY2tlbmQgKE5vZGUuanMvR28pIl0KICAgICAgICBBUElbQVBJIEdhdGV3YXldCiAgICAgICAgSW5nZXN0aW9uW0dQUyBJbmdlc3Rpb25dCiAgICAgICAgUG9zdGdyZXNbKFJlbGF0aW9uYWwgREIpXQogICAgICAgIFRpbWVTZXJpZXNbKFRpbWVzY2FsZURCKV0KICAgIGVuZAogICAgCiAgICBVSSAtLT4gUmVkdXgKICAgIFJlZHV4IDwtLT4gU1FMaXRlCiAgICBSZWR1eCAtLT4gU3luY0VuZ2luZQogICAgU3luY0VuZ2luZSA8LS0-IEFQSQogICAgTG9jYXRpb25TZXJ2aWNlIC0tPiBTUUxpdGUKICAgIExvY2F0aW9uU2VydmljZSAtLi0-IEluZ2VzdGlvbgogICAgQVBJIC0tPiBQb3N0Z3JlcwogICAgSW5nZXN0aW9uIC0tPiBUaW1lU2VyaWVz)

### Key Components

- **Local Data Persistence**: SQLite serves as the source of truth. All transactional data (shifts, deliveries) is persisted locally before synchronization.
- **Background GPS Service**: A specialized module using Expo TaskManager to maintain tracking continuity even if the app is backgrounded or suspended.
- **Sync Engine**: A FIFO-based queue that manages retry logic and state reconciliation between the mobile client and the server.

## 2. Synchronization & Offline Strategy

The app implements a **Persistent Queue** pattern. Every mutation (e.g., completing a delivery) is first recorded as a task in the local database.

### Sync Flow
1. **Mutation**: User completes an action in the UI.
2. **Persistence**: Action is saved to the `sync_queue` table in SQLite.
3. **Execution**: The Sync Engine attempts to push the oldest item to the server.
4. **Resilience**: If the network fails, the item remains in the queue. The engine uses exponential backoff to handle retries.

### Offline Capabilities

| Feature | Support | Detail |
|---------|---------|--------|
| Shift Management | Full | View stops and route details offline. |
| Delivery Workflow | Full | Mark items as completed/failed; changes sync on reconnect. |
| GPS Tracking | Full | Points are buffered locally and batch-uploaded. |
| Map Visibility | Partial | Relies on tile caching/pre-fetching. |

## 3. Background Persistence & GPS

To ensure zero data loss for driver routes, GPS points are written to disk *before* they are queued for upload.

### Implementation Details
- **Android**: Uses a Foreground Service with a persistent notification to prevent the OS from killing the tracking process.
- **iOS**: Utilizes Significant Location Changes and automotive-standard activity types to balance accuracy and power consumption.
- **Adaptive Tracking**: Adjusts polling frequency based on movement speed (e.g., lower frequency at highway speeds, high precision during delivery stops).

## 4. Security & Data Privacy

- **Sensitive Data**: Authentication tokens are stored in the device's secure hardware (Keychain/Keystore) via `expo-secure-store`.
- **Encryption**: TLS 1.3 is enforced for all traffic. Local data is subject to OS-level disk encryption.
- **Privacy**: Tracking is strictly bound to the "Active Shift" state; GPS ceases completely when a driver clocks out.

## 5. Technology Stack

- **Framework**: React Native (Expo)
- **State**: Redux Toolkit
- **Storage**: SQLite
- **Networking**: Axios + Custom Sync Engine
- **Background**: Expo TaskManager
