package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.export.ReportExporter;
import com.dotasara.phytospex.data.fleet.FleetBaselineRepository;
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
public final class ResultViewModel_Factory implements Factory<ResultViewModel> {
  private final Provider<ResultsRepository> resultsProvider;

  private final Provider<ReportExporter> exporterProvider;

  private final Provider<FleetBaselineRepository> fleetProvider;

  public ResultViewModel_Factory(Provider<ResultsRepository> resultsProvider,
      Provider<ReportExporter> exporterProvider, Provider<FleetBaselineRepository> fleetProvider) {
    this.resultsProvider = resultsProvider;
    this.exporterProvider = exporterProvider;
    this.fleetProvider = fleetProvider;
  }

  @Override
  public ResultViewModel get() {
    return newInstance(resultsProvider.get(), exporterProvider.get(), fleetProvider.get());
  }

  public static ResultViewModel_Factory create(Provider<ResultsRepository> resultsProvider,
      Provider<ReportExporter> exporterProvider, Provider<FleetBaselineRepository> fleetProvider) {
    return new ResultViewModel_Factory(resultsProvider, exporterProvider, fleetProvider);
  }

  public static ResultViewModel newInstance(ResultsRepository results, ReportExporter exporter,
      FleetBaselineRepository fleet) {
    return new ResultViewModel(results, exporter, fleet);
  }
}
