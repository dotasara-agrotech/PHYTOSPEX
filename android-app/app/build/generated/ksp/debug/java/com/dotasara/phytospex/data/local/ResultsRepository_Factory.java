package com.dotasara.phytospex.data.local;

import com.dotasara.phytospex.data.sync.PortalSyncClient;
import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;
import javax.inject.Provider;
import kotlinx.serialization.json.Json;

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
public final class ResultsRepository_Factory implements Factory<ResultsRepository> {
  private final Provider<ResultDao> daoProvider;

  private final Provider<Json> jsonProvider;

  private final Provider<PortalSyncClient> portalProvider;

  public ResultsRepository_Factory(Provider<ResultDao> daoProvider, Provider<Json> jsonProvider,
      Provider<PortalSyncClient> portalProvider) {
    this.daoProvider = daoProvider;
    this.jsonProvider = jsonProvider;
    this.portalProvider = portalProvider;
  }

  @Override
  public ResultsRepository get() {
    return newInstance(daoProvider.get(), jsonProvider.get(), portalProvider.get());
  }

  public static ResultsRepository_Factory create(Provider<ResultDao> daoProvider,
      Provider<Json> jsonProvider, Provider<PortalSyncClient> portalProvider) {
    return new ResultsRepository_Factory(daoProvider, jsonProvider, portalProvider);
  }

  public static ResultsRepository newInstance(ResultDao dao, Json json, PortalSyncClient portal) {
    return new ResultsRepository(dao, json, portal);
  }
}
