package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.internet.LocationProvider;
import com.dotasara.phytospex.data.local.PlotsRepository;
import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;
import javax.inject.Provider;

@ScopeMetadata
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
public final class PlotsViewModel_Factory implements Factory<PlotsViewModel> {
  private final Provider<PlotsRepository> plotsProvider;

  private final Provider<LocationProvider> locationProvider;

  public PlotsViewModel_Factory(Provider<PlotsRepository> plotsProvider,
      Provider<LocationProvider> locationProvider) {
    this.plotsProvider = plotsProvider;
    this.locationProvider = locationProvider;
  }

  @Override
  public PlotsViewModel get() {
    return newInstance(plotsProvider.get(), locationProvider.get());
  }

  public static PlotsViewModel_Factory create(Provider<PlotsRepository> plotsProvider,
      Provider<LocationProvider> locationProvider) {
    return new PlotsViewModel_Factory(plotsProvider, locationProvider);
  }

  public static PlotsViewModel newInstance(PlotsRepository plots, LocationProvider location) {
    return new PlotsViewModel(plots, location);
  }
}
