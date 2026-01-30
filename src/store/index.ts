import { configureStore } from '@reduxjs/toolkit';
import authReducer from './slices/authSlice';
import shiftReducer from './slices/shiftSlice';
import syncReducer from './slices/syncSlice';

export const store = configureStore({
    reducer: {
        auth: authReducer,
        shift: shiftReducer,
        sync: syncReducer,
    },
    middleware: (getDefaultMiddleware) =>
        getDefaultMiddleware({
            serializableCheck: false,
        }),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

export async function initializeStore(): Promise<void> {
    console.log('[Store] Initializing...');

    const Database = await import('../services/Database');
    const queueItems = await Database.getAllQueueItems();

    if (queueItems.length > 0) {
        const { loadQueue } = await import('./slices/syncSlice');
        store.dispatch(loadQueue(queueItems));
        console.log(`[Store] Loaded ${queueItems.length} queue items from database`);
    }

    // Load today's shift from database
    const todayShift = await Database.getTodayShift();
    if (todayShift) {
        const deliveries = await Database.getDeliveriesByShiftId(todayShift.id);
        const { setShiftState } = await import('./slices/shiftSlice');
        store.dispatch(setShiftState({ shift: todayShift, deliveries }));
        console.log('[Store] Loaded shift from database');
    }

    console.log('[Store] Initialization complete');
}
