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
public final class DeviceViewModel_Factory implements Factory<DeviceViewModel> {
  private final Provider<DeviceRepository> repoProvider;

  public DeviceViewModel_Factory(Provider<DeviceRepository> repoProvider) {
    this.repoProvider = repoProvider;
  }

  @Override
  public DeviceViewModel get() {
    return newInstance(repoProvider.get());
  }

  public static DeviceViewModel_Factory create(Provider<DeviceRepository> repoProvider) {
    return new DeviceViewModel_Factory(repoProvider);
  }

  public static DeviceViewModel newInstance(DeviceRepository repo) {
    return new DeviceViewModel(repo);
  }
}
