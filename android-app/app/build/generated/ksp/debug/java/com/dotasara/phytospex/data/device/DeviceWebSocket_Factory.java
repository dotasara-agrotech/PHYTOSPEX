package com.dotasara.phytospex.data.device;

import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;
import javax.inject.Provider;
import kotlinx.serialization.json.Json;
import okhttp3.OkHttpClient;

@ScopeMetadata("javax.inject.Singleton")
@QualifierMetadata("com.dotasara.phytospex.di.DeviceClient")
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
public final class DeviceWebSocket_Factory implements Factory<DeviceWebSocket> {
  private final Provider<OkHttpClient> clientProvider;

  private final Provider<Json> jsonProvider;

  public DeviceWebSocket_Factory(Provider<OkHttpClient> clientProvider,
      Provider<Json> jsonProvider) {
    this.clientProvider = clientProvider;
    this.jsonProvider = jsonProvider;
  }

  @Override
  public DeviceWebSocket get() {
    return newInstance(clientProvider.get(), jsonProvider.get());
  }

  public static DeviceWebSocket_Factory create(Provider<OkHttpClient> clientProvider,
      Provider<Json> jsonProvider) {
    return new DeviceWebSocket_Factory(clientProvider, jsonProvider);
  }

  public static DeviceWebSocket newInstance(OkHttpClient client, Json json) {
    return new DeviceWebSocket(client, json);
  }
}
