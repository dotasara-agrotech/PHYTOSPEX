package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.prefs.SessionManager;
import com.dotasara.phytospex.data.prefs.SettingsRepository;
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
public final class SettingsViewModel_Factory implements Factory<SettingsViewModel> {
  private final Provider<SessionManager> sessionProvider;

  private final Provider<SettingsRepository> settingsProvider;

  public SettingsViewModel_Factory(Provider<SessionManager> sessionProvider,
      Provider<SettingsRepository> settingsProvider) {
    this.sessionProvider = sessionProvider;
    this.settingsProvider = settingsProvider;
  }

  @Override
  public SettingsViewModel get() {
    return newInstance(sessionProvider.get(), settingsProvider.get());
  }

  public static SettingsViewModel_Factory create(Provider<SessionManager> sessionProvider,
      Provider<SettingsRepository> settingsProvider) {
    return new SettingsViewModel_Factory(sessionProvider, settingsProvider);
  }

  public static SettingsViewModel newInstance(SessionManager session, SettingsRepository settings) {
    return new SettingsViewModel(session, settings);
  }
}
