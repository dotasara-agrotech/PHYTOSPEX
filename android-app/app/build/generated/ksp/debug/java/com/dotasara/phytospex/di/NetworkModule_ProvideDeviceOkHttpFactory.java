package com.dotasara.phytospex.di;

import com.dotasara.phytospex.data.device.NetworkBinder;
import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.Preconditions;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;
import javax.inject.Provider;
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
public final class NetworkModule_ProvideDeviceOkHttpFactory implements Factory<OkHttpClient> {
  private final Provider<NetworkBinder> binderProvider;

  public NetworkModule_ProvideDeviceOkHttpFactory(Provider<NetworkBinder> binderProvider) {
    this.binderProvider = binderProvider;
  }

  @Override
  public OkHttpClient get() {
    return provideDeviceOkHttp(binderProvider.get());
  }

  public static NetworkModule_ProvideDeviceOkHttpFactory create(
      Provider<NetworkBinder> binderProvider) {
    return new NetworkModule_ProvideDeviceOkHttpFactory(binderProvider);
  }

  public static OkHttpClient provideDeviceOkHttp(NetworkBinder binder) {
    return Preconditions.checkNotNullFromProvides(NetworkModule.INSTANCE.provideDeviceOkHttp(binder));
  }
}
