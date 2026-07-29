package com.dotasara.phytospex.data.ai;

import android.content.Context;
import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;
import javax.inject.Provider;
import kotlinx.serialization.json.Json;
import okhttp3.OkHttpClient;

@ScopeMetadata("javax.inject.Singleton")
@QualifierMetadata({
    "dagger.hilt.android.qualifiers.ApplicationContext",
    "com.dotasara.phytospex.di.InternetClient"
})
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
public final class GeminiClient_Factory implements Factory<GeminiClient> {
  private final Provider<Context> contextProvider;

  private final Provider<OkHttpClient> clientProvider;

  private final Provider<Json> jsonProvider;

  public GeminiClient_Factory(Provider<Context> contextProvider,
      Provider<OkHttpClient> clientProvider, Provider<Json> jsonProvider) {
    this.contextProvider = contextProvider;
    this.clientProvider = clientProvider;
    this.jsonProvider = jsonProvider;
  }

  @Override
  public GeminiClient get() {
    return newInstance(contextProvider.get(), clientProvider.get(), jsonProvider.get());
  }

  public static GeminiClient_Factory create(Provider<Context> contextProvider,
      Provider<OkHttpClient> clientProvider, Provider<Json> jsonProvider) {
    return new GeminiClient_Factory(contextProvider, clientProvider, jsonProvider);
  }

  public static GeminiClient newInstance(Context context, OkHttpClient client, Json json) {
    return new GeminiClient(context, client, json);
  }
}
