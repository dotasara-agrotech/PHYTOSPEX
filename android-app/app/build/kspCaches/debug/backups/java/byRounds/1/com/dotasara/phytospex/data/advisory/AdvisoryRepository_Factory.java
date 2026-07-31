package com.dotasara.phytospex.data.advisory;

import com.dotasara.phytospex.data.prefs.SessionManager;
import com.dotasara.phytospex.util.StringProvider;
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
public final class AdvisoryRepository_Factory implements Factory<AdvisoryRepository> {
  private final Provider<AdvisoryApi> apiProvider;

  private final Provider<SessionManager> sessionProvider;

  private final Provider<StringProvider> stringsProvider;

  public AdvisoryRepository_Factory(Provider<AdvisoryApi> apiProvider,
      Provider<SessionManager> sessionProvider, Provider<StringProvider> stringsProvider) {
    this.apiProvider = apiProvider;
    this.sessionProvider = sessionProvider;
    this.stringsProvider = stringsProvider;
  }

  @Override
  public AdvisoryRepository get() {
    return newInstance(apiProvider.get(), sessionProvider.get(), stringsProvider.get());
  }

  public static AdvisoryRepository_Factory create(Provider<AdvisoryApi> apiProvider,
      Provider<SessionManager> sessionProvider, Provider<StringProvider> stringsProvider) {
    return new AdvisoryRepository_Factory(apiProvider, sessionProvider, stringsProvider);
  }

  public static AdvisoryRepository newInstance(AdvisoryApi api, SessionManager session,
      StringProvider strings) {
    return new AdvisoryRepository(api, session, strings);
  }
}
