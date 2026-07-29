package com.dotasara.phytospex.data.sync;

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
public final class PortalSyncClient_Factory implements Factory<PortalSyncClient> {
  private final Provider<OkHttpClient> clientProvider;

  private final Provider<Json> jsonProvider;

  private final Provider<SessionManager> sessionProvider;

  public PortalSyncClient_Factory(Provider<OkHttpClient> clientProvider,
      Provider<Json> jsonProvider, Provider<SessionManager> sessionProvider) {
    this.clientProvider = clientProvider;
    this.jsonProvider = jsonProvider;
    this.sessionProvider = sessionProvider;
  }

  @Override
  public PortalSyncClient get() {
    return newInstance(clientProvider.get(), jsonProvider.get(), sessionProvider.get());
  }

  public static PortalSyncClient_Factory create(Provider<OkHttpClient> clientProvider,
      Provider<Json> jsonProvider, Provider<SessionManager> sessionProvider) {
    return new PortalSyncClient_Factory(clientProvider, jsonProvider, sessionProvider);
  }

  public static PortalSyncClient newInstance(OkHttpClient client, Json json,
      SessionManager session) {
    return new PortalSyncClient(client, json, session);
  }
}
