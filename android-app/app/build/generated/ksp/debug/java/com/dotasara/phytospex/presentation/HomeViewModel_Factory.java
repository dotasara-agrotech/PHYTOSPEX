package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.device.DeviceRepository;
import com.dotasara.phytospex.data.prefs.SessionManager;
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
public final class HomeViewModel_Factory implements Factory<HomeViewModel> {
  private final Provider<SessionManager> sessionProvider;

  private final Provider<DeviceRepository> repoProvider;

  public HomeViewModel_Factory(Provider<SessionManager> sessionProvider,
      Provider<DeviceRepository> repoProvider) {
    this.sessionProvider = sessionProvider;
    this.repoProvider = repoProvider;
  }

  @Override
  public HomeViewModel get() {
    return newInstance(sessionProvider.get(), repoProvider.get());
  }

  public static HomeViewModel_Factory create(Provider<SessionManager> sessionProvider,
      Provider<DeviceRepository> repoProvider) {
    return new HomeViewModel_Factory(sessionProvider, repoProvider);
  }

  public static HomeViewModel newInstance(SessionManager session, DeviceRepository repo) {
    return new HomeViewModel(session, repo);
  }
}
