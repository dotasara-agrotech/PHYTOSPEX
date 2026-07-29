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
public final class HistoryViewModel_Factory implements Factory<HistoryViewModel> {
  private final Provider<ResultsRepository> resultsProvider;

  public HistoryViewModel_Factory(Provider<ResultsRepository> resultsProvider) {
    this.resultsProvider = resultsProvider;
  }

  @Override
  public HistoryViewModel get() {
    return newInstance(resultsProvider.get());
  }

  public static HistoryViewModel_Factory create(Provider<ResultsRepository> resultsProvider) {
    return new HistoryViewModel_Factory(resultsProvider);
  }

  public static HistoryViewModel newInstance(ResultsRepository results) {
    return new HistoryViewModel(results);
  }
}
