package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.device.DeviceRepository;
import com.dotasara.phytospex.data.local.ResultsRepository;
import com.dotasara.phytospex.data.prefs.SessionManager;
import com.dotasara.phytospex.util.StringProvider;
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

  private final Provider<ResultsRepository> resultsProvider;

  private final Provider<StringProvider> stringsProvider;

  public HomeViewModel_Factory(Provider<SessionManager> sessionProvider,
      Provider<DeviceRepository> repoProvider, Provider<ResultsRepository> resultsProvider,
      Provider<StringProvider> stringsProvider) {
    this.sessionProvider = sessionProvider;
    this.repoProvider = repoProvider;
    this.resultsProvider = resultsProvider;
    this.stringsProvider = stringsProvider;
  }

  @Override
  public HomeViewModel get() {
    return newInstance(sessionProvider.get(), repoProvider.get(), resultsProvider.get(), stringsProvider.get());
  }

  public static HomeViewModel_Factory create(Provider<SessionManager> sessionProvider,
      Provider<DeviceRepository> repoProvider, Provider<ResultsRepository> resultsProvider,
      Provider<StringProvider> stringsProvider) {
    return new HomeViewModel_Factory(sessionProvider, repoProvider, resultsProvider, stringsProvider);
  }

  public static HomeViewModel newInstance(SessionManager session, DeviceRepository repo,
      ResultsRepository results, StringProvider strings) {
    return new HomeViewModel(session, repo, results, strings);
  }
}
