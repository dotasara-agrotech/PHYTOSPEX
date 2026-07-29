package com.dotasara.phytospex.di;

import com.dotasara.phytospex.data.local.PhytospexDatabase;
import com.dotasara.phytospex.data.local.PlotDao;
import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.Preconditions;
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
public final class DatabaseModule_ProvidePlotDaoFactory implements Factory<PlotDao> {
  private final Provider<PhytospexDatabase> dbProvider;

  public DatabaseModule_ProvidePlotDaoFactory(Provider<PhytospexDatabase> dbProvider) {
    this.dbProvider = dbProvider;
  }

  @Override
  public PlotDao get() {
    return providePlotDao(dbProvider.get());
  }

  public static DatabaseModule_ProvidePlotDaoFactory create(
      Provider<PhytospexDatabase> dbProvider) {
    return new DatabaseModule_ProvidePlotDaoFactory(dbProvider);
  }

  public static PlotDao providePlotDao(PhytospexDatabase db) {
    return Preconditions.checkNotNullFromProvides(DatabaseModule.INSTANCE.providePlotDao(db));
  }
}
