package com.dotasara.phytospex.di;

import com.dotasara.phytospex.data.internet.SoilApi;
import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.Preconditions;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;
import javax.inject.Provider;
import retrofit2.Retrofit;

@ScopeMetadata("javax.inject.Singleton")
@QualifierMetadata("javax.inject.Named")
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
public final class NetworkModule_ProvideSoilApiFactory implements Factory<SoilApi> {
  private final Provider<Retrofit> retrofitProvider;

  public NetworkModule_ProvideSoilApiFactory(Provider<Retrofit> retrofitProvider) {
    this.retrofitProvider = retrofitProvider;
  }

  @Override
  public SoilApi get() {
    return provideSoilApi(retrofitProvider.get());
  }

  public static NetworkModule_ProvideSoilApiFactory create(Provider<Retrofit> retrofitProvider) {
    return new NetworkModule_ProvideSoilApiFactory(retrofitProvider);
  }

  public static SoilApi provideSoilApi(Retrofit retrofit) {
    return Preconditions.checkNotNullFromProvides(NetworkModule.INSTANCE.provideSoilApi(retrofit));
  }
}
