package com.dotasara.phytospex.data.internet;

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
public final class FieldContextRepository_Factory implements Factory<FieldContextRepository> {
  private final Provider<LocationProvider> locationProvider;

  private final Provider<WeatherApi> weatherApiProvider;

  private final Provider<SoilApi> soilApiProvider;

  public FieldContextRepository_Factory(Provider<LocationProvider> locationProvider,
      Provider<WeatherApi> weatherApiProvider, Provider<SoilApi> soilApiProvider) {
    this.locationProvider = locationProvider;
    this.weatherApiProvider = weatherApiProvider;
    this.soilApiProvider = soilApiProvider;
  }

  @Override
  public FieldContextRepository get() {
    return newInstance(locationProvider.get(), weatherApiProvider.get(), soilApiProvider.get());
  }

  public static FieldContextRepository_Factory create(Provider<LocationProvider> locationProvider,
      Provider<WeatherApi> weatherApiProvider, Provider<SoilApi> soilApiProvider) {
    return new FieldContextRepository_Factory(locationProvider, weatherApiProvider, soilApiProvider);
  }

  public static FieldContextRepository newInstance(LocationProvider location, WeatherApi weatherApi,
      SoilApi soilApi) {
    return new FieldContextRepository(location, weatherApi, soilApi);
  }
}
