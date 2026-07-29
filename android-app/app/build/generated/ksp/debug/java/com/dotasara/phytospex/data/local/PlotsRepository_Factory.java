package com.dotasara.phytospex.data.local;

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
public final class PlotsRepository_Factory implements Factory<PlotsRepository> {
  private final Provider<PlotDao> daoProvider;

  public PlotsRepository_Factory(Provider<PlotDao> daoProvider) {
    this.daoProvider = daoProvider;
  }

  @Override
  public PlotsRepository get() {
    return newInstance(daoProvider.get());
  }

  public static PlotsRepository_Factory create(Provider<PlotDao> daoProvider) {
    return new PlotsRepository_Factory(daoProvider);
  }

  public static PlotsRepository newInstance(PlotDao dao) {
    return new PlotsRepository(dao);
  }
}
