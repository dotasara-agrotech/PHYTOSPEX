package com.dotasara.phytospex.data.device;

import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;
import javax.inject.Provider;

@ScopeMetadata("javax.inject.Singleton")
@QualifierMetadata
@DaggerGenerated
@Generated(
    value = "dagger.internal.codegen.ComponentProcessor",
    comments = "https://dagger.dev"
)
@SuppressWarnings({
    "unchecked",
    "rawtypes",
    "KotlinInternal",
    "KotlinInternalInJava",
    "cast",
    "deprecation",
    "nullness:initialization.field.uninitialized"
})
public final class DeviceRepository_Factory implements Factory<DeviceRepository> {
  private final Provider<WifiConnector> wifiProvider;

  private final Provider<DeviceApi> apiProvider;

  private final Provider<DeviceWebSocket> webSocketProvider;

  private final Provider<DevicePairingStore> pairingsProvider;

  public DeviceRepository_Factory(Provider<WifiConnector> wifiProvider,
      Provider<DeviceApi> apiProvider, Provider<DeviceWebSocket> webSocketProvider,
      Provider<DevicePairingStore> pairingsProvider) {
    this.wifiProvider = wifiProvider;
    this.apiProvider = apiProvider;
    this.webSocketProvider = webSocketProvider;
    this.pairingsProvider = pairingsProvider;
  }

  @Override
  public DeviceRepository get() {
    return newInstance(wifiProvider.get(), apiProvider.get(), webSocketProvider.get(), pairingsProvider.get());
  }

  public static DeviceRepository_Factory create(Provider<WifiConnector> wifiProvider,
      Provider<DeviceApi> apiProvider, Provider<DeviceWebSocket> webSocketProvider,
      Provider<DevicePairingStore> pairingsProvider) {
    return new DeviceRepository_Factory(wifiProvider, apiProvider, webSocketProvider, pairingsProvider);
  }

  public static DeviceRepository newInstance(WifiConnector wifi, DeviceApi api,
      DeviceWebSocket webSocket, DevicePairingStore pairings) {
    return new DeviceRepository(wifi, api, webSocket, pairings);
  }
}
