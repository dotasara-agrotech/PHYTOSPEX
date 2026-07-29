package com.dotasara.phytospex.data.analyzer;

import com.dotasara.phytospex.data.ai.GeminiClient;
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
public final class LeafAnalyzer_Factory implements Factory<LeafAnalyzer> {
  private final Provider<GeminiClient> geminiProvider;

  public LeafAnalyzer_Factory(Provider<GeminiClient> geminiProvider) {
    this.geminiProvider = geminiProvider;
  }

  @Override
  public LeafAnalyzer get() {
    return newInstance(geminiProvider.get());
  }

  public static LeafAnalyzer_Factory create(Provider<GeminiClient> geminiProvider) {
    return new LeafAnalyzer_Factory(geminiProvider);
  }

  public static LeafAnalyzer newInstance(GeminiClient gemini) {
    return new LeafAnalyzer(gemini);
  }
}
