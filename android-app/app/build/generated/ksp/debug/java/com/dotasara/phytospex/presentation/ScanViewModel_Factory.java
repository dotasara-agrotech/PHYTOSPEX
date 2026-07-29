package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.ai.SoilAdvisor;
import com.dotasara.phytospex.data.analyzer.CaptureSession;
import com.dotasara.phytospex.data.device.DeviceRepository;
import com.dotasara.phytospex.data.local.PlotsRepository;
import com.dotasara.phytospex.data.local.ResultsRepository;
import com.dotasara.phytospex.domain.analyzer.SoilAnalyzer;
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
public final class ScanViewModel_Factory implements Factory<ScanViewModel> {
  private final Provider<DeviceRepository> deviceProvider;

  private final Provider<SoilAnalyzer> analyzerProvider;

  private final Provider<SoilAdvisor> advisorProvider;

  private final Provider<ResultsRepository> resultsProvider;

  private final Provider<CaptureSession> sessionProvider;

  private final Provider<PlotsRepository> plotsProvider;

  public ScanViewModel_Factory(Provider<DeviceRepository> deviceProvider,
      Provider<SoilAnalyzer> analyzerProvider, Provider<SoilAdvisor> advisorProvider,
      Provider<ResultsRepository> resultsProvider, Provider<CaptureSession> sessionProvider,
      Provider<PlotsRepository> plotsProvider) {
    this.deviceProvider = deviceProvider;
    this.analyzerProvider = analyzerProvider;
    this.advisorProvider = advisorProvider;
    this.resultsProvider = resultsProvider;
    this.sessionProvider = sessionProvider;
    this.plotsProvider = plotsProvider;
  }

  @Override
  public ScanViewModel get() {
    return newInstance(deviceProvider.get(), analyzerProvider.get(), advisorProvider.get(), resultsProvider.get(), sessionProvider.get(), plotsProvider.get());
  }

  public static ScanViewModel_Factory create(Provider<DeviceRepository> deviceProvider,
      Provider<SoilAnalyzer> analyzerProvider, Provider<SoilAdvisor> advisorProvider,
      Provider<ResultsRepository> resultsProvider, Provider<CaptureSession> sessionProvider,
      Provider<PlotsRepository> plotsProvider) {
    return new ScanViewModel_Factory(deviceProvider, analyzerProvider, advisorProvider, resultsProvider, sessionProvider, plotsProvider);
  }

  public static ScanViewModel newInstance(DeviceRepository device, SoilAnalyzer analyzer,
      SoilAdvisor advisor, ResultsRepository results, CaptureSession session,
      PlotsRepository plots) {
    return new ScanViewModel(device, analyzer, advisor, results, session, plots);
  }
}
