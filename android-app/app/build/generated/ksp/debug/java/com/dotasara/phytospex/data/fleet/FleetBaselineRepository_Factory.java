package com.dotasara.phytospex.data.fleet;

import com.dotasara.phytospex.data.prefs.SessionManager;
import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;
import javax.inject.Provider;
import kotlinx.serialization.json.Json;
import okhttp3.OkHttpClient;

@ScopeMetadata("javax.inject.Singleton")
@QualifierMetadata("com.dotasara.phytospex.di.InternetClient")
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
public final class FleetBaselineRepository_Factory implements Factory<FleetBaselineRepository> {
  private final Provider<OkHttpClient> clientProvider;

  private final Provider<Json> jsonProvider;

  private final Provider<SessionManager> sessionProvider;

  public FleetBaselineRepository_Factory(Provider<OkHttpClient> clientProvider,
      Provider<Json> jsonProvider, Provider<SessionManager> sessionProvider) {
    this.clientProvider = clientProvider;
    this.jsonProvider = jsonProvider;
    this.sessionProvider = sessionProvider;
  }

  @Override
  public FleetBaselineRepository get() {
    return newInstance(clientProvider.get(), jsonProvider.get(), sessionProvider.get());
  }

  public static FleetBaselineRepository_Factory create(Provider<OkHttpClient> clientProvider,
      Provider<Json> jsonProvider, Provider<SessionManager> sessionProvider) {
    return new FleetBaselineRepository_Factory(clientProvider, jsonProvider, sessionProvider);
  }

  public static FleetBaselineRepository newInstance(OkHttpClient client, Json json,
      SessionManager session) {
    return new FleetBaselineRepository(client, json, session);
  }
}
