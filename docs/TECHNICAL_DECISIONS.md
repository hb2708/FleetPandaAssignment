# Technical Decisions: Fleet Tracking Platform

This document records the rationale behind our primary technology stack choices, focusing on how each tool supports our requirements for offline-first reliability and large-scale GPS telemetry.

## 1. Core Framework: React Native (Expo)

We chose **React Native** (Expo managed workflow) as the primary framework.

### Rationale
- **Delivery Velocity**: For a prototype or MVP, the managed workflow handles the boilerplate of native builds and permissions (especially for background location) out of the box.
- **Background Continuity**: Expo's `TaskManager` provides a reliable bridge to native background APIs (Foreground Services on Android and Significant Location changes on iOS) without requiring custom native modules in the early stages.
- **Maintainability**: A single TypeScript codebase for both platforms ensures that complex sync logic doesn't drift between iOS and Android.

## 2. Local Persistence: SQLite

For structured, relational data, we utilize **Expo SQLite**.

### Rationale
- **ACID Compliance**: Crucial for ensuring that a location point is never lost; we can wrap location capture and database writes in a single atomic operation.
- **Relational Integrity**: Managing shifts and deliveries requires foreign key constraints and ordered queries (FIFO) that simple key-value stores (AsyncStorage/MMKV) cannot handle efficiently at scale.
- **Query Performance**: The Sync Queue requires frequent lookups for pending actions; SQL indexes provide the necessary performance as local state grows.

## 3. State Management: Redux Toolkit

The application state is managed via **Redux Toolkit**.

### Rationale
- **Predictable Sync Logic**: The unidirectional data flow makes it easier to trace the state of an offline action from "Pending" to "Processing" to "Synced."
- **Hydration Support**: Redux integrates well with our SQLite-based hydration pattern (loading the last known state on boot).
- **Tooling**: Standardized `createAsyncThunk` patterns help manage API loading states and error recovery consistently across the app.

## 4. Location & Connectivity

- **Tracking**: `expo-location` is used for both foreground and background telemetry.
- **Networking**: `expo-network` monitors connectivity changes, allowing the Sync Queue to automatically resume processing once the device regains signal.
- **Secure Storage**: Authentication tokens are strictly isolated in `expo-secure-store`, utilizing hardware-backed biometrics/keychains where available.

## 5. Summary Table

| Domain | Choice | Key Driver |
|--------|--------|------------|
| Framework | React Native (Expo) | Cross-platform logic parity |
| Persistence | SQLite | Relational integrity for sync queue |
| State | Redux Toolkit | Traceability of async actions |
| Security | SecureStore | Hardware-backed encryption |
| Mapping | RN Maps (Google) | Enterprise standard data |
