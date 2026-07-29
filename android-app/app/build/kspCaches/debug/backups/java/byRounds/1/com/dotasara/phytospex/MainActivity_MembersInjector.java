package com.dotasara.phytospex;

import com.dotasara.phytospex.data.prefs.SettingsRepository;
import dagger.MembersInjector;
import dagger.internal.DaggerGenerated;
import dagger.internal.InjectedFieldSignature;
import dagger.internal.QualifierMetadata;
import javax.annotation.processing.Generated;
import javax.inject.Provider;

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
public final class MainActivity_MembersInjector implements MembersInjector<MainActivity> {
  private final Provider<SettingsRepository> settingsProvider;

  public MainActivity_MembersInjector(Provider<SettingsRepository> settingsProvider) {
    this.settingsProvider = settingsProvider;
  }

  public static MembersInjector<MainActivity> create(
      Provider<SettingsRepository> settingsProvider) {
    return new MainActivity_MembersInjector(settingsProvider);
  }

  @Override
  public void injectMembers(MainActivity instance) {
    injectSettings(instance, settingsProvider.get());
  }

  @InjectedFieldSignature("com.dotasara.phytospex.MainActivity.settings")
  public static void injectSettings(MainActivity instance, SettingsRepository settings) {
    instance.settings = settings;
  }
}
