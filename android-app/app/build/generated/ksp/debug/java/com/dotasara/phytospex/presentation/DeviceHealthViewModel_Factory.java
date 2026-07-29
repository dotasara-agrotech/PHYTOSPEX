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
public final class DeviceHealthViewModel_Factory implements Factory<DeviceHealthViewModel> {
  private final Provider<DeviceRepository> repoProvider;

  public DeviceHealthViewModel_Factory(Provider<DeviceRepository> repoProvider) {
    this.repoProvider = repoProvider;
  }

  @Override
  public DeviceHealthViewModel get() {
    return newInstance(repoProvider.get());
  }

  public static DeviceHealthViewModel_Factory create(Provider<DeviceRepository> repoProvider) {
    return new DeviceHealthViewModel_Factory(repoProvider);
  }

  public static DeviceHealthViewModel newInstance(DeviceRepository repo) {
    return new DeviceHealthViewModel(repo);
  }
}
