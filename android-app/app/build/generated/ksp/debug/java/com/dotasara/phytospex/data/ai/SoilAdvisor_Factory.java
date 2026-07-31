package com.dotasara.phytospex.data.ai;

import com.dotasara.phytospex.data.advisory.AdvisoryRepository;
import com.dotasara.phytospex.util.StringProvider;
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
public final class SoilAdvisor_Factory implements Factory<SoilAdvisor> {
  private final Provider<GeminiClient> geminiProvider;

  private final Provider<AdvisoryRepository> advisoryProvider;

  private final Provider<StringProvider> stringsProvider;

  public SoilAdvisor_Factory(Provider<GeminiClient> geminiProvider,
      Provider<AdvisoryRepository> advisoryProvider, Provider<StringProvider> stringsProvider) {
    this.geminiProvider = geminiProvider;
    this.advisoryProvider = advisoryProvider;
    this.stringsProvider = stringsProvider;
  }

  @Override
  public SoilAdvisor get() {
    return newInstance(geminiProvider.get(), advisoryProvider.get(), stringsProvider.get());
  }

  public static SoilAdvisor_Factory create(Provider<GeminiClient> geminiProvider,
      Provider<AdvisoryRepository> advisoryProvider, Provider<StringProvider> stringsProvider) {
    return new SoilAdvisor_Factory(geminiProvider, advisoryProvider, stringsProvider);
  }

  public static SoilAdvisor newInstance(GeminiClient gemini, AdvisoryRepository advisory,
      StringProvider strings) {
    return new SoilAdvisor(gemini, advisory, strings);
  }
}
