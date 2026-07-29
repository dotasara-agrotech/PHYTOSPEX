package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.local.ResultsRepository;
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
public final class TrendsViewModel_Factory implements Factory<TrendsViewModel> {
  private final Provider<ResultsRepository> resultsProvider;

  public TrendsViewModel_Factory(Provider<ResultsRepository> resultsProvider) {
    this.resultsProvider = resultsProvider;
  }

  @Override
  public TrendsViewModel get() {
    return newInstance(resultsProvider.get());
  }

  public static TrendsViewModel_Factory create(Provider<ResultsRepository> resultsProvider) {
    return new TrendsViewModel_Factory(resultsProvider);
  }

  public static TrendsViewModel newInstance(ResultsRepository results) {
    return new TrendsViewModel(results);
  }
}
