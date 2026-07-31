package com.dotasara.phytospex.di;

import com.dotasara.phytospex.data.advisory.AdvisoryApi;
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
public final class NetworkModule_ProvideAdvisoryApiFactory implements Factory<AdvisoryApi> {
  private final Provider<Retrofit> retrofitProvider;

  public NetworkModule_ProvideAdvisoryApiFactory(Provider<Retrofit> retrofitProvider) {
    this.retrofitProvider = retrofitProvider;
  }

  @Override
  public AdvisoryApi get() {
    return provideAdvisoryApi(retrofitProvider.get());
  }

  public static NetworkModule_ProvideAdvisoryApiFactory create(
      Provider<Retrofit> retrofitProvider) {
    return new NetworkModule_ProvideAdvisoryApiFactory(retrofitProvider);
  }

  public static AdvisoryApi provideAdvisoryApi(Retrofit retrofit) {
    return Preconditions.checkNotNullFromProvides(NetworkModule.INSTANCE.provideAdvisoryApi(retrofit));
  }
}
