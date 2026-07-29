package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.ai.SoilAdvisor;
import com.dotasara.phytospex.data.analyzer.CaptureSession;
import com.dotasara.phytospex.data.analyzer.LeafAnalyzer;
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
public final class CameraViewModel_Factory implements Factory<CameraViewModel> {
  private final Provider<LeafAnalyzer> leafProvider;

  private final Provider<SoilAnalyzer> analyzerProvider;

  private final Provider<SoilAdvisor> advisorProvider;

  private final Provider<ResultsRepository> resultsProvider;

  private final Provider<CaptureSession> sessionProvider;

  public CameraViewModel_Factory(Provider<LeafAnalyzer> leafProvider,
      Provider<SoilAnalyzer> analyzerProvider, Provider<SoilAdvisor> advisorProvider,
      Provider<ResultsRepository> resultsProvider, Provider<CaptureSession> sessionProvider) {
    this.leafProvider = leafProvider;
    this.analyzerProvider = analyzerProvider;
    this.advisorProvider = advisorProvider;
    this.resultsProvider = resultsProvider;
    this.sessionProvider = sessionProvider;
  }

  @Override
  public CameraViewModel get() {
    return newInstance(leafProvider.get(), analyzerProvider.get(), advisorProvider.get(), resultsProvider.get(), sessionProvider.get());
  }

  public static CameraViewModel_Factory create(Provider<LeafAnalyzer> leafProvider,
      Provider<SoilAnalyzer> analyzerProvider, Provider<SoilAdvisor> advisorProvider,
      Provider<ResultsRepository> resultsProvider, Provider<CaptureSession> sessionProvider) {
    return new CameraViewModel_Factory(leafProvider, analyzerProvider, advisorProvider, resultsProvider, sessionProvider);
  }

  public static CameraViewModel newInstance(LeafAnalyzer leaf, SoilAnalyzer analyzer,
      SoilAdvisor advisor, ResultsRepository results, CaptureSession session) {
    return new CameraViewModel(leaf, analyzer, advisor, results, session);
  }
}
