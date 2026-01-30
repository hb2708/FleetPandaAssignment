import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator, StyleSheet, StatusBar } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Provider, useSelector } from 'react-redux';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { store, initializeStore, RootState } from './src/store';

import { LoginScreen } from './src/screens/LoginScreen';
import { ShiftScreen } from './src/screens/ShiftScreen';

import { initDatabase } from './src/services/Database';
import { NetworkMonitor } from './src/services/NetworkMonitor';
import { startQueueProcessor } from './src/services/SyncQueue';

// Register background task at module level
import './src/services/LocationTracker';

type RootStackParamList = {
    Login: undefined;
    Shift: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

function AppNavigator(): React.JSX.Element {
    const isAuthenticated = useSelector(
        (state: RootState) => state.auth.isAuthenticated
    );

    return (
        <Stack.Navigator
            screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: '#0F0F1A' },
            }}
        >
            {isAuthenticated ? (
                <Stack.Screen
                    name="Shift"
                    component={ShiftScreen}
                    options={{
                        animation: 'fade',
                    }}
                />
            ) : (
                <Stack.Screen
                    name="Login"
                    component={LoginScreen}
                    options={{
                        animation: 'fade',
                    }}
                />
            )}
        </Stack.Navigator>
    );
}

function LoadingScreen(): React.JSX.Element {
    return (
        <SafeAreaView style={styles.loadingContainer}>
            <StatusBar barStyle="light-content" backgroundColor="#0F0F1A" />
            <View style={styles.loadingContent}>
                <Text style={styles.loadingLogo}>🚛</Text>
                <Text style={styles.loadingTitle}>FleetPanda</Text>
                <ActivityIndicator
                    size="large"
                    color="#4A90D9"
                    style={styles.loadingSpinner}
                />
                <Text style={styles.loadingText}>Initializing...</Text>
            </View>
        </SafeAreaView>
    );
}

function AppContent(): React.JSX.Element {
    const [isInitialized, setIsInitialized] = useState(false);
    const [initError, setInitError] = useState<string | null>(null);

    /**
     * Initialize all services on app start.
     */
    useEffect(() => {
        async function initialize() {
            try {
                console.log('[App] Starting initialization...');

                // 1. Initialize database (schema, migrations)
                await initDatabase();
                console.log('[App] Database initialized');

                // 2. Initialize store (load persisted data)
                await initializeStore();
                console.log('[App] Store initialized');

                // 3. Initialize network monitor
                await NetworkMonitor.initialize();
                console.log('[App] Network monitor initialized');

                // 4. Start sync queue processor
                startQueueProcessor();
                console.log('[App] Queue processor started');

                setIsInitialized(true);
                console.log('[App] Initialization complete');
            } catch (error) {
                console.error('[App] Initialization error:', error);
                setInitError(
                    error instanceof Error ? error.message : 'Failed to initialize app'
                );
            }
        }

        initialize();

        // Cleanup on unmount
        return () => {
            NetworkMonitor.cleanup();
        };
    }, []);

    // Show loading screen while initializing
    if (!isInitialized) {
        return <LoadingScreen />;
    }

    // Show error if initialization failed
    if (initError) {
        return (
            <SafeAreaView style={styles.errorContainer}>
                <StatusBar barStyle="light-content" backgroundColor="#0F0F1A" />
                <Text style={styles.errorIcon}>⚠️</Text>
                <Text style={styles.errorTitle}>Initialization Error</Text>
                <Text style={styles.errorMessage}>{initError}</Text>
            </SafeAreaView>
        );
    }

    return (
        <NavigationContainer>
            <StatusBar barStyle="light-content" backgroundColor="#0F0F1A" />
            <AppNavigator />
        </NavigationContainer>
    );
}

export default function App(): React.JSX.Element {
    return (
        <Provider store={store}>
            <SafeAreaProvider>
                <AppContent />
            </SafeAreaProvider>
        </Provider>
    );
}

const styles = StyleSheet.create({
    loadingContainer: {
        flex: 1,
        backgroundColor: '#0F0F1A',
    },
    loadingContent: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    loadingLogo: {
        fontSize: 72,
        marginBottom: 16,
    },
    loadingTitle: {
        fontSize: 32,
        fontWeight: 'bold',
        color: '#FFFFFF',
        marginBottom: 32,
    },
    loadingSpinner: {
        marginBottom: 16,
    },
    loadingText: {
        fontSize: 16,
        color: '#8B8B9E',
    },
    errorContainer: {
        flex: 1,
        backgroundColor: '#0F0F1A',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 24,
    },
    errorIcon: {
        fontSize: 64,
        marginBottom: 16,
    },
    errorTitle: {
        fontSize: 24,
        fontWeight: 'bold',
        color: '#EF4444',
        marginBottom: 8,
    },
    errorMessage: {
        fontSize: 16,
        color: '#8B8B9E',
        textAlign: 'center',
    },
});
