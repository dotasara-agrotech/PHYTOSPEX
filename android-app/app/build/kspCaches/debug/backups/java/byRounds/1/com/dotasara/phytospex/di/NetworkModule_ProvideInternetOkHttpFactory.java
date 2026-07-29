package com.dotasara.phytospex.di;

import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.Preconditions;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;
import okhttp3.OkHttpClient;

@ScopeMetadata("javax.inject.Singleton")
@QualifierMetadata("com.dotasara.phytospex.di.InternetClient")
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
public final class NetworkModule_ProvideInternetOkHttpFactory implements Factory<OkHttpClient> {
  @Override
  public OkHttpClient get() {
    return provideInternetOkHttp();
  }

  public static NetworkModule_ProvideInternetOkHttpFactory create() {
    return InstanceHolder.INSTANCE;
  }

  public static OkHttpClient provideInternetOkHttp() {
    return Preconditions.checkNotNullFromProvides(NetworkModule.INSTANCE.provideInternetOkHttp());
  }

  private static final class InstanceHolder {
    private static final NetworkModule_ProvideInternetOkHttpFactory INSTANCE = new NetworkModule_ProvideInternetOkHttpFactory();
  }
}
