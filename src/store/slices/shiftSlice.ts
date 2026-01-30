
import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import { ShiftState, Shift, Delivery } from '../../types';
import { ApiClient } from '../../services/ApiClient';
import * as Database from '../../services/Database';

const initialState: ShiftState = {
    currentShift: null,
    deliveries: [],
    isLoading: false,
    error: null,
    lastUpdated: null,
};

export const fetchTodayShift = createAsyncThunk(
    'shift/fetchToday',
    async (_, { rejectWithValue }) => {
        try {
            // First, try to load from local DB (offline-first)
            const localShift = await Database.getTodayShift();

            if (localShift) {
                const deliveries = await Database.getDeliveriesByShiftId(localShift.id);
                return { shift: localShift, deliveries, fromCache: true };
            }

            // If no local data, fetch from API
            const response = await ApiClient.getTodayShift();

            // Store in local DB
            await Database.saveShift(response.shift);
            await Database.saveDeliveries(response.deliveries);

            return { ...response, fromCache: false };
        } catch (error) {
            // On error, try to return cached data
            const localShift = await Database.getTodayShift();
            if (localShift) {
                const deliveries = await Database.getDeliveriesByShiftId(localShift.id);
                return { shift: localShift, deliveries, fromCache: true };
            }

            return rejectWithValue(
                error instanceof Error ? error.message : 'Failed to fetch shift'
            );
        }
    }
);

export const refreshShift = createAsyncThunk('shift/refresh', async (_, { rejectWithValue }) => {
    try {
        const response = await ApiClient.getTodayShift();

        // Get existing local deliveries to preserve their status
        const localShift = await Database.getTodayShift();
        let mergedDeliveries = response.deliveries;

        if (localShift) {
            const localDeliveries = await Database.getDeliveriesByShiftId(localShift.id);

            // Create a map of local delivery statuses
            const localStatusMap = new Map(localDeliveries.map((d) => [d.id, d]));

            // Merge: preserve local status for deliveries that have been modified
            mergedDeliveries = response.deliveries.map((serverDelivery) => {
                const localDelivery = localStatusMap.get(serverDelivery.id);

                // If local delivery exists and has been completed/failed, preserve that status
                if (localDelivery && localDelivery.status !== 'pending') {
                    return {
                        ...serverDelivery,
                        status: localDelivery.status,
                        completedAt: localDelivery.completedAt,
                        failedAt: localDelivery.failedAt,
                        failureReason: localDelivery.failureReason,
                        notes: localDelivery.notes,
                        synced: localDelivery.synced,
                    };
                }

                return serverDelivery;
            });
        }

        // Update local DB with merged data
        await Database.saveShift(response.shift);
        await Database.saveDeliveries(mergedDeliveries);

        return { shift: response.shift, deliveries: mergedDeliveries };
    } catch (error) {
        // On error, return cached data
        const localShift = await Database.getTodayShift();
        if (localShift) {
            const deliveries = await Database.getDeliveriesByShiftId(localShift.id);
            return { shift: localShift, deliveries };
        }

        return rejectWithValue(error instanceof Error ? error.message : 'Failed to refresh shift');
    }
});

const shiftSlice = createSlice({
    name: 'shift',
    initialState,
    reducers: {
        updateDeliveryInStore: (
            state,
            action: PayloadAction<{ id: string; changes: Partial<Delivery> }>
        ) => {
            const { id, changes } = action.payload;
            const index = state.deliveries.findIndex((d) => d.id === id);

            if (index !== -1) {
                state.deliveries[index] = {
                    ...state.deliveries[index],
                    ...changes,
                };
            }
        },

        removeDelivery: (state, action: PayloadAction<string>) => {
            state.deliveries = state.deliveries.filter((d) => d.id !== action.payload);
        },

        setShiftState: (state, action: PayloadAction<{ shift: Shift; deliveries: Delivery[] }>) => {
            state.currentShift = action.payload.shift;
            state.deliveries = action.payload.deliveries;
            state.lastUpdated = Date.now();
        },

        clearShift: (_state) => {
            return initialState;
        },
    },

    extraReducers: (builder) => {
        // Fetch today's shift
        builder.addCase(fetchTodayShift.pending, (state) => {
            state.isLoading = true;
            state.error = null;
        });
        builder.addCase(fetchTodayShift.fulfilled, (state, action) => {
            state.isLoading = false;
            state.currentShift = action.payload.shift;
            state.deliveries = action.payload.deliveries;
            state.lastUpdated = Date.now();
        });
        builder.addCase(fetchTodayShift.rejected, (state, action) => {
            state.isLoading = false;
            state.error = action.payload as string;
        });

        // Refresh shift
        builder.addCase(refreshShift.pending, (state) => {
            state.isLoading = true;
        });
        builder.addCase(refreshShift.fulfilled, (state, action) => {
            state.isLoading = false;
            state.currentShift = action.payload.shift;
            state.deliveries = action.payload.deliveries;
            state.lastUpdated = Date.now();
        });
        builder.addCase(refreshShift.rejected, (state, action) => {
            state.isLoading = false;
            state.error = action.payload as string;
        });
    },
});

export const { updateDeliveryInStore, removeDelivery, setShiftState, clearShift } =
    shiftSlice.actions;

export default shiftSlice.reducer;
