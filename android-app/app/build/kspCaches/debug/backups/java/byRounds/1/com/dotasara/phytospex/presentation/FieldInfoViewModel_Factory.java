package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.internet.FieldContextRepository;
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
public final class FieldInfoViewModel_Factory implements Factory<FieldInfoViewModel> {
  private final Provider<FieldContextRepository> repoProvider;

  public FieldInfoViewModel_Factory(Provider<FieldContextRepository> repoProvider) {
    this.repoProvider = repoProvider;
  }

  @Override
  public FieldInfoViewModel get() {
    return newInstance(repoProvider.get());
  }

  public static FieldInfoViewModel_Factory create(Provider<FieldContextRepository> repoProvider) {
    return new FieldInfoViewModel_Factory(repoProvider);
  }

  public static FieldInfoViewModel newInstance(FieldContextRepository repo) {
    return new FieldInfoViewModel(repo);
  }
}
