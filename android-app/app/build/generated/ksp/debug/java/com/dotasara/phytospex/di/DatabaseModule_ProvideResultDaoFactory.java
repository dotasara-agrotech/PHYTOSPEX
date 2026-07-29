package com.dotasara.phytospex.di;

import com.dotasara.phytospex.data.local.PhytospexDatabase;
import com.dotasara.phytospex.data.local.ResultDao;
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
public final class DatabaseModule_ProvideResultDaoFactory implements Factory<ResultDao> {
  private final Provider<PhytospexDatabase> dbProvider;

  public DatabaseModule_ProvideResultDaoFactory(Provider<PhytospexDatabase> dbProvider) {
    this.dbProvider = dbProvider;
  }

  @Override
  public ResultDao get() {
    return provideResultDao(dbProvider.get());
  }

  public static DatabaseModule_ProvideResultDaoFactory create(
      Provider<PhytospexDatabase> dbProvider) {
    return new DatabaseModule_ProvideResultDaoFactory(dbProvider);
  }

  public static ResultDao provideResultDao(PhytospexDatabase db) {
    return Preconditions.checkNotNullFromProvides(DatabaseModule.INSTANCE.provideResultDao(db));
  }
}
