import React, { useEffect, useCallback, useState } from 'react';
import {
    View,
    Text,
    FlatList,
    TouchableOpacity,
    StyleSheet,
    RefreshControl,
    Alert,
    ActivityIndicator,
    Linking,
    Platform,
    Modal,
    StatusBar,
} from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDispatch, useSelector } from 'react-redux';
import { AppDispatch, RootState } from '../store';
import { fetchTodayShift, refreshShift } from '../store/slices/shiftSlice';
import { logout } from '../store/slices/authSlice';
import { selectPendingCount, selectIsOnline } from '../store/slices/syncSlice';
import { queueCompleteDelivery, queueFailDelivery } from '../services/SyncQueue';
import * as LocationTracker from '../services/LocationTracker';
import * as Database from '../services/Database';
import { Delivery } from '../types';

export function ShiftScreen(): React.JSX.Element {
    const dispatch = useDispatch<AppDispatch>();

    const { currentShift, deliveries, isLoading } = useSelector((state: RootState) => state.shift);
    const pendingCount = useSelector(selectPendingCount);
    const isOnline = useSelector(selectIsOnline);
    const user = useSelector((state: RootState) => state.auth.user);

    const [isMapFullScreen, setIsMapFullScreen] = useState(false);
    const insets = useSafeAreaInsets();

    const startLocationTracking = useCallback(async () => {
        const hasPermission = await LocationTracker.requestPermissions();
        if (hasPermission) {
            await LocationTracker.startTracking('balanced');
        }
    }, []);

    const stopLocationTracking = useCallback(async () => {
        await LocationTracker.stopTracking();
    }, []);

    const mapRef = React.useRef<MapView>(null);

    useEffect(() => {
        dispatch(fetchTodayShift());
        startLocationTracking();

        return () => {
            stopLocationTracking();
        };
    }, [dispatch, startLocationTracking, stopLocationTracking]);

    useEffect(() => {
        if (deliveries.length > 0 && mapRef.current) {
            mapRef.current.animateToRegion({
                latitude: deliveries[0].latitude,
                longitude: deliveries[0].longitude,
                latitudeDelta: 0.1,
                longitudeDelta: 0.1,
            });
        }
    }, [deliveries]);

    const handleRefresh = useCallback(() => {
        dispatch(refreshShift());
    }, [dispatch]);

    const handleCompleteDelivery = (delivery: Delivery) => {
        Alert.alert(
            'Complete Delivery',
            `Mark delivery to "${delivery.destinationName}" as complete?`,
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Complete',
                    onPress: async () => {
                        await queueCompleteDelivery({
                            deliveryId: delivery.id,
                            completedAt: new Date().toISOString(),
                            actualQuantities: delivery.products,
                            notes: 'Completed via prototype app',
                        });
                    },
                },
            ]
        );
    };

    const handleFailDelivery = (delivery: Delivery) => {
        Alert.alert('Fail Delivery', `Mark delivery to "${delivery.destinationName}" as failed?`, [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Customer Unavailable',
                onPress: async () => {
                    await queueFailDelivery({
                        deliveryId: delivery.id,
                        failedAt: new Date().toISOString(),
                        reason: 'CUSTOMER_UNAVAILABLE',
                        notes: 'Failed via prototype app',
                    });
                },
            },
        ]);
    };

    const handleLogout = () => {
        Alert.alert('Logout', 'Are you sure you want to logout?', [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Logout',
                style: 'destructive',
                onPress: () => dispatch(logout()),
            },
        ]);
    };

    const handleGetDirections = (delivery: Delivery) => {
        const { latitude, longitude, destinationName } = delivery;
        const label = encodeURIComponent(destinationName);

        const url = Platform.select({
            ios: `maps:0,0?q=${label}@${latitude},${longitude}`,
            android: `geo:0,0?q=${latitude},${longitude}(${label})`,
            default: `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`,
        });

        Linking.canOpenURL(url).then((supported) => {
            if (supported) {
                Linking.openURL(url);
            } else {
                Alert.alert('Error', 'Could not open maps application');
            }
        });
    };

    const handleReset = () => {
        Alert.alert(
            'Reset Data',
            'This will clear all deliveries and reload fresh test data. Continue?',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Reset',
                    style: 'destructive',
                    onPress: async () => {
                        try {
                            // Clear database
                            await Database.clearAllData();
                            // Reload shift data
                            dispatch(fetchTodayShift());
                            Alert.alert('Success', 'Data reset! Fresh deliveries loaded.');
                        } catch (error) {
                            console.error('[ShiftScreen] Reset error:', error);
                            Alert.alert('Error', 'Failed to reset data.');
                        }
                    },
                },
            ]
        );
    };

    const renderDeliveryCard = ({ item: delivery }: { item: Delivery }) => {
        const isCompleted = delivery.status === 'completed';
        const isFailed = delivery.status === 'failed';
        const isPending = delivery.status === 'pending';

        return (
            <View
                style={[
                    styles.card,
                    isCompleted && styles.cardCompleted,
                    isFailed && styles.cardFailed,
                ]}
            >
                <View style={styles.cardHeader}>
                    <View style={styles.sequenceBadge}>
                        <Text style={styles.sequenceText}>{delivery.sequence}</Text>
                    </View>
                    <View style={styles.typeBadge}>
                        <Text style={styles.typeText}>
                            {delivery.destinationType.toUpperCase()}
                        </Text>
                    </View>
                    {!delivery.synced && (
                        <View style={styles.unsyncedBadge}>
                            <Text style={styles.unsyncedText}>⏳ Pending sync</Text>
                        </View>
                    )}
                </View>

                <Text style={styles.destinationName}>{delivery.destinationName}</Text>
                <Text style={styles.address}>{delivery.address}</Text>

                <View style={styles.productsContainer}>
                    {delivery.products.map((product, index) => (
                        <View key={index} style={styles.productBadge}>
                            <Text style={styles.productText}>
                                {product.type}: {product.quantityGallons} gal
                            </Text>
                        </View>
                    ))}
                </View>

                <View style={styles.statusRow}>
                    {isCompleted && <Text style={styles.statusCompleted}>✅ Completed</Text>}
                    {isFailed && (
                        <Text style={styles.statusFailed}>❌ Failed: {delivery.failureReason}</Text>
                    )}
                </View>

                {isPending && (
                    <View style={styles.actions}>
                        <TouchableOpacity
                            style={styles.completeButton}
                            onPress={() => handleCompleteDelivery(delivery)}
                        >
                            <Text style={styles.completeButtonText}>Complete</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={styles.failButton}
                            onPress={() => handleFailDelivery(delivery)}
                        >
                            <Text style={styles.failButtonText}>Fail</Text>
                        </TouchableOpacity>
                    </View>
                )}

                <TouchableOpacity
                    style={styles.directionsButton}
                    onPress={() => handleGetDirections(delivery)}
                >
                    <Text style={styles.directionsButtonText}>📍 Get Directions</Text>
                </TouchableOpacity>
            </View>
        );
    };

    const renderHeader = () => (
        <View style={styles.header}>
            <View style={styles.headerTextContainer}>
                <Text style={styles.greeting}>Hello, {user?.name || 'Driver'} 👋</Text>
                {currentShift && (
                    <View style={styles.shiftInfo}>
                        <Text style={styles.shiftLabel}>Today's Shift</Text>
                        <Text style={styles.vehicleInfo}>
                            🚛 Vehicle: {currentShift.vehicle.licensePlate}
                        </Text>
                    </View>
                )}
            </View>

            <View style={styles.mapContainer}>
                <MapView
                    ref={mapRef}
                    provider={PROVIDER_GOOGLE}
                    style={styles.map}
                    initialRegion={{
                        latitude: deliveries[0]?.latitude || 18.5204,
                        longitude: deliveries[0]?.longitude || 73.8567,
                        latitudeDelta: 0.1,
                        longitudeDelta: 0.1,
                    }}
                    showsUserLocation={true}
                    loadingEnabled={true}
                    loadingIndicatorColor="#4A90D9"
                    loadingBackgroundColor="#1A1A2E"
                >
                    <Polyline
                        coordinates={deliveries.map((d: Delivery) => ({
                            latitude: d.latitude,
                            longitude: d.longitude,
                        }))}
                        strokeColor="#4A90D9"
                        strokeWidth={3}
                        lineDashPattern={[5, 5]}
                    />

                    {deliveries.map((delivery) => (
                        <Marker
                            key={delivery.id}
                            coordinate={{
                                latitude: delivery.latitude,
                                longitude: delivery.longitude,
                            }}
                            title={delivery.destinationName}
                            description={delivery.address}
                            pinColor={
                                delivery.status === 'completed'
                                    ? '#22C55E'
                                    : delivery.status === 'failed'
                                        ? '#EF4444'
                                        : '#F59E0B'
                            }
                        />
                    ))}
                </MapView>

                <TouchableOpacity
                    style={styles.expandButton}
                    onPress={() => setIsMapFullScreen(true)}
                >
                    <Text style={styles.expandButtonText}>⛶ Expand</Text>
                </TouchableOpacity>
            </View>
        </View>
    );

    const renderEmpty = () => (
        <View style={styles.emptyContainer}>
            {isLoading ? (
                <ActivityIndicator size="large" color="#4A90D9" />
            ) : (
                <>
                    <Text style={styles.emptyIcon}>📦</Text>
                    <Text style={styles.emptyText}>No deliveries for today</Text>
                </>
            )}
        </View>
    );

    return (
        <SafeAreaView style={styles.safeArea}>
            <View style={styles.container}>
                <View style={styles.statusBar}>
                    {!isOnline && (
                        <View style={styles.offlineBadge}>
                            <Text style={styles.offlineText}>📵 Offline Mode</Text>
                        </View>
                    )}

                    {isOnline && pendingCount === 0 && (
                        <View style={styles.onlineBadge}>
                            <View style={styles.onlineDot} />
                            <Text style={styles.onlineText}>Connected</Text>
                        </View>
                    )}

                    {pendingCount > 0 && (
                        <View style={styles.syncBadge}>
                            <Text style={styles.syncText}>
                                ⏳ {pendingCount} pending {isOnline ? '(syncing...)' : ''}
                            </Text>
                        </View>
                    )}

                    <TouchableOpacity style={styles.resetButton} onPress={handleReset}>
                        <Text style={styles.resetText}>🔄 Reset</Text>
                    </TouchableOpacity>

                    <TouchableOpacity style={styles.logoutButton} onPress={handleLogout}>
                        <Text style={styles.logoutText}>Logout</Text>
                    </TouchableOpacity>
                </View>

                <Modal
                    visible={isMapFullScreen}
                    animationType="slide"
                    transparent={false}
                    onRequestClose={() => setIsMapFullScreen(false)}
                >
                    <View style={styles.modalContainer}>
                        <StatusBar barStyle="light-content" backgroundColor="#0F0F1A" />

                        <View style={[
                            styles.modalHeader,
                            { paddingTop: Math.max(insets.top, 16) }
                        ]}>
                            <Text style={styles.modalTitle}>Route Overview</Text>
                            <TouchableOpacity
                                style={styles.closeButton}
                                onPress={() => setIsMapFullScreen(false)}
                            >
                                <Text style={styles.closeButtonText}>Close</Text>
                            </TouchableOpacity>
                        </View>

                        <MapView
                            provider={PROVIDER_GOOGLE}
                            style={styles.fullMap}
                            initialRegion={{
                                latitude: deliveries[0]?.latitude || 18.5204,
                                longitude: deliveries[0]?.longitude || 73.8567,
                                latitudeDelta: 0.2,
                                longitudeDelta: 0.2,
                            }}
                            showsUserLocation={true}
                        >
                            <Polyline
                                coordinates={deliveries.map((d: Delivery) => ({
                                    latitude: d.latitude,
                                    longitude: d.longitude,
                                }))}
                                strokeColor="#4A90D9"
                                strokeWidth={4}
                                lineDashPattern={[5, 5]}
                            />
                            {deliveries.map((delivery) => (
                                <Marker
                                    key={delivery.id}
                                    coordinate={{
                                        latitude: delivery.latitude,
                                        longitude: delivery.longitude,
                                    }}
                                    title={delivery.destinationName}
                                    description={delivery.address}
                                    pinColor={
                                        delivery.status === 'completed'
                                            ? '#22C55E'
                                            : delivery.status === 'failed'
                                                ? '#EF4444'
                                                : '#F59E0B'
                                    }
                                />
                            ))}
                        </MapView>
                    </View>
                </Modal>

                <FlatList
                    data={deliveries}
                    keyExtractor={(item) => item.id}
                    renderItem={renderDeliveryCard}
                    ListHeaderComponent={renderHeader}
                    ListEmptyComponent={renderEmpty}
                    contentContainerStyle={styles.listContent}
                    refreshControl={
                        <RefreshControl
                            refreshing={isLoading}
                            onRefresh={handleRefresh}
                            colors={['#4A90D9']}
                            tintColor="#4A90D9"
                        />
                    }
                />
            </View>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    safeArea: {
        flex: 1,
        backgroundColor: '#0F0F1A',
    },
    container: {
        flex: 1,
        backgroundColor: '#0F0F1A',
    },
    statusBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        paddingHorizontal: 16,
        paddingVertical: 12,
        backgroundColor: '#1A1A2E',
        gap: 8,
        flexWrap: 'wrap',
        minHeight: 48,
    },
    offlineBadge: {
        backgroundColor: 'rgba(239, 68, 68, 0.2)',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: 'rgba(239, 68, 68, 0.4)',
    },
    offlineText: {
        color: '#EF4444',
        fontSize: 11,
        fontWeight: '600',
    },
    onlineBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(34, 197, 94, 0.1)',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: 'rgba(34, 197, 94, 0.3)',
    },
    onlineDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: '#22C55E',
        marginRight: 6,
    },
    onlineText: {
        color: '#22C55E',
        fontSize: 12,
        fontWeight: '600',
    },
    syncBadge: {
        backgroundColor: 'rgba(245, 158, 11, 0.2)',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: 'rgba(245, 158, 11, 0.4)',
    },
    syncText: {
        color: '#F59E0B',
        fontSize: 11,
        fontWeight: '600',
    },
    resetButton: {
        backgroundColor: 'rgba(74, 144, 217, 0.2)',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: 'rgba(74, 144, 217, 0.4)',
    },
    resetText: {
        color: '#4A90D9',
        fontSize: 12,
        fontWeight: '600',
    },
    logoutButton: {
        paddingHorizontal: 12,
        paddingVertical: 6,
    },
    logoutText: {
        color: '#8B8B9E',
        fontSize: 14,
    },
    listContent: {
        padding: 16,
        paddingBottom: 32,
    },
    header: {
        marginBottom: 20,
    },
    headerTextContainer: {
        marginBottom: 16,
    },
    greeting: {
        fontSize: 28,
        fontWeight: 'bold',
        color: '#FFFFFF',
        marginBottom: 12,
    },
    shiftInfo: {
        backgroundColor: '#1A1A2E',
        borderRadius: 12,
        padding: 16,
    },
    shiftLabel: {
        fontSize: 14,
        color: '#8B8B9E',
        marginBottom: 4,
    },
    vehicleInfo: {
        fontSize: 18,
        color: '#FFFFFF',
        fontWeight: '600',
    },
    mapContainer: {
        height: 250,
        width: '100%',
        borderRadius: 16,
        overflow: 'hidden',
        marginTop: 16,
        borderWidth: 1,
        borderColor: '#2A2A4E',
    },
    map: {
        ...StyleSheet.absoluteFillObject,
    },
    expandButton: {
        position: 'absolute',
        top: 12,
        right: 12,
        backgroundColor: 'rgba(26, 26, 46, 0.9)',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: '#2A2A4E',
    },
    expandButtonText: {
        color: '#FFFFFF',
        fontSize: 12,
        fontWeight: 'bold',
    },
    modalContainer: {
        flex: 1,
        backgroundColor: '#0F0F1A',
    },
    modalHeader: {
        minHeight: 60,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingBottom: 16,
        borderBottomWidth: 1,
        borderBottomColor: '#2A2A4E',
    },
    modalTitle: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    closeButton: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: '#1A1A2E',
    },
    closeButtonText: {
        color: '#4A90D9',
        fontWeight: '600',
    },
    fullMap: {
        flex: 1,
    },
    card: {
        backgroundColor: '#1A1A2E',
        borderRadius: 16,
        padding: 16,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: '#2A2A4E',
    },
    cardCompleted: {
        borderColor: 'rgba(34, 197, 94, 0.4)',
        backgroundColor: 'rgba(34, 197, 94, 0.05)',
    },
    cardFailed: {
        borderColor: 'rgba(239, 68, 68, 0.4)',
        backgroundColor: 'rgba(239, 68, 68, 0.05)',
    },
    cardHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginBottom: 12,
    },
    sequenceBadge: {
        width: 28,
        height: 28,
        borderRadius: 14,
        backgroundColor: '#4A90D9',
        alignItems: 'center',
        justifyContent: 'center',
    },
    sequenceText: {
        color: '#FFFFFF',
        fontWeight: 'bold',
        fontSize: 14,
    },
    typeBadge: {
        backgroundColor: 'rgba(139, 139, 158, 0.2)',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 8,
    },
    typeText: {
        color: '#8B8B9E',
        fontSize: 12,
        fontWeight: '600',
    },
    unsyncedBadge: {
        backgroundColor: 'rgba(245, 158, 11, 0.2)',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 8,
        marginLeft: 'auto',
    },
    unsyncedText: {
        color: '#F59E0B',
        fontSize: 11,
        fontWeight: '600',
    },
    destinationName: {
        fontSize: 18,
        fontWeight: '600',
        color: '#FFFFFF',
        marginBottom: 4,
    },
    address: {
        fontSize: 14,
        color: '#8B8B9E',
        marginBottom: 12,
    },
    productsContainer: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginBottom: 12,
    },
    productBadge: {
        backgroundColor: 'rgba(74, 144, 217, 0.2)',
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
    },
    productText: {
        color: '#4A90D9',
        fontSize: 13,
        fontWeight: '500',
    },
    statusRow: {
        marginBottom: 12,
    },
    statusCompleted: {
        color: '#22C55E',
        fontSize: 14,
        fontWeight: '600',
    },
    statusFailed: {
        color: '#EF4444',
        fontSize: 14,
        fontWeight: '600',
    },
    actions: {
        flexDirection: 'row',
        gap: 12,
    },
    completeButton: {
        flex: 1,
        backgroundColor: '#22C55E',
        borderRadius: 10,
        paddingVertical: 12,
        alignItems: 'center',
    },
    completeButtonText: {
        color: '#FFFFFF',
        fontWeight: '600',
        fontSize: 15,
    },
    failButton: {
        flex: 1,
        backgroundColor: 'transparent',
        borderRadius: 10,
        paddingVertical: 12,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: '#EF4444',
    },
    failButtonText: {
        color: '#EF4444',
        fontWeight: '600',
        fontSize: 15,
    },
    directionsButton: {
        marginTop: 12,
        paddingVertical: 8,
        alignItems: 'center',
        borderTopWidth: 1,
        borderTopColor: '#2A2A4E',
    },
    directionsButtonText: {
        color: '#4A90D9',
        fontSize: 14,
        fontWeight: '500',
    },
    emptyContainer: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 60,
    },
    emptyIcon: {
        fontSize: 48,
        marginBottom: 16,
    },
    emptyText: {
        color: '#8B8B9E',
        fontSize: 16,
    },
});
