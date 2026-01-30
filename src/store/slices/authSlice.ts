
import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import { AuthState, LoginRequest, User } from '../../types';
import { ApiClient } from '../../services/ApiClient';

const initialState: AuthState = {
    user: null,
    accessToken: null,
    refreshToken: null,
    isAuthenticated: false,
    isLoading: false,
    error: null,
};

export const login = createAsyncThunk(
    'auth/login',
    async (credentials: LoginRequest, { rejectWithValue }) => {
        try {
            const response = await ApiClient.login(credentials);
            return response;
        } catch (error) {
            return rejectWithValue(error instanceof Error ? error.message : 'Login failed');
        }
    }
);

export const logout = createAsyncThunk('auth/logout', async () => {
    await ApiClient.logout();
});

export const checkSession = createAsyncThunk('auth/checkSession', async () => {
    const hasSession = await ApiClient.hasValidSession();
    return hasSession;
});

const authSlice = createSlice({
    name: 'auth',
    initialState,
    reducers: {
        setUser: (state, action: PayloadAction<User>) => {
            state.user = action.payload;
            state.isAuthenticated = true;
        },

        clearError: (state) => {
            state.error = null;
        },
    },

    extraReducers: (builder) => {
        builder.addCase(login.pending, (state) => {
            state.isLoading = true;
            state.error = null;
        });
        builder.addCase(login.fulfilled, (state, action) => {
            state.isLoading = false;
            state.isAuthenticated = true;
            state.user = action.payload.user;
            state.accessToken = action.payload.accessToken;
            state.refreshToken = action.payload.refreshToken;
        });
        builder.addCase(login.rejected, (state, action) => {
            state.isLoading = false;
            state.error = action.payload as string;
        });

        builder.addCase(logout.fulfilled, (_state) => {
            return initialState;
        });
        builder.addCase(checkSession.fulfilled, (state, action) => {
            if (!action.payload) {
                return initialState;
            }
            state.isAuthenticated = action.payload;
        });
    },
});

export const { setUser, clearError } = authSlice.actions;
export default authSlice.reducer;
