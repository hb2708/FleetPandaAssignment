import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { SyncState, SyncQueueItem, SyncStatus } from '../../types';

const initialState: SyncState = {
    queue: [],
    isProcessing: false,
    lastSyncAt: null,
    isOnline: true,
};

const syncSlice = createSlice({
    name: 'sync',
    initialState,
    reducers: {
        addQueueItem: (state, action: PayloadAction<SyncQueueItem>) => {
            state.queue.push(action.payload);
        },

        removeQueueItem: (state, action: PayloadAction<string>) => {
            state.queue = state.queue.filter((item) => item.id !== action.payload);
            state.lastSyncAt = Date.now();
        },

        updateQueueItemStatus: (
            state,
            action: PayloadAction<{
                id: string;
                status: SyncStatus;
                errorMessage?: string;
            }>
        ) => {
            const item = state.queue.find((i) => i.id === action.payload.id);
            if (item) {
                item.status = action.payload.status;
                if (action.payload.errorMessage !== undefined) {
                    item.errorMessage = action.payload.errorMessage;
                }
            }
        },

        setProcessing: (state, action: PayloadAction<boolean>) => {
            state.isProcessing = action.payload;
        },

        setOnlineStatus: (state, action: PayloadAction<boolean>) => {
            state.isOnline = action.payload;
        },

        loadQueue: (state, action: PayloadAction<SyncQueueItem[]>) => {
            state.queue = action.payload;
        },

        clearQueue: (state) => {
            state.queue = [];
        },
    },
});


export const selectPendingCount = (state: { sync: SyncState }): number => {
    return state.sync.queue.filter((item) => item.status === 'pending').length;
};

export const selectHasPendingItems = (state: { sync: SyncState }): boolean => {
    return state.sync.queue.some((item) => item.status === 'pending');
};


export const selectIsOnline = (state: { sync: SyncState }): boolean => {
    return state.sync.isOnline;
};


export const {
    addQueueItem,
    removeQueueItem,
    updateQueueItemStatus,
    setProcessing,
    setOnlineStatus,
    loadQueue,
    clearQueue,
} = syncSlice.actions;

export default syncSlice.reducer;
