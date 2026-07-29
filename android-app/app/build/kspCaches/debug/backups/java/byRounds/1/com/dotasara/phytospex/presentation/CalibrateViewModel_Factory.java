package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.device.DeviceRepository;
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
public final class CalibrateViewModel_Factory implements Factory<CalibrateViewModel> {
  private final Provider<DeviceRepository> deviceProvider;

  public CalibrateViewModel_Factory(Provider<DeviceRepository> deviceProvider) {
    this.deviceProvider = deviceProvider;
  }

  @Override
  public CalibrateViewModel get() {
    return newInstance(deviceProvider.get());
  }

  public static CalibrateViewModel_Factory create(Provider<DeviceRepository> deviceProvider) {
    return new CalibrateViewModel_Factory(deviceProvider);
  }

  public static CalibrateViewModel newInstance(DeviceRepository device) {
    return new CalibrateViewModel(device);
  }
}
