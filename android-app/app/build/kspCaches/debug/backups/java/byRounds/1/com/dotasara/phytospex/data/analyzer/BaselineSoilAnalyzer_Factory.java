package com.dotasara.phytospex.data.analyzer;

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
public final class BaselineSoilAnalyzer_Factory implements Factory<BaselineSoilAnalyzer> {
  private final Provider<SoilResultAssembler> assemblerProvider;

  public BaselineSoilAnalyzer_Factory(Provider<SoilResultAssembler> assemblerProvider) {
    this.assemblerProvider = assemblerProvider;
  }

  @Override
  public BaselineSoilAnalyzer get() {
    return newInstance(assemblerProvider.get());
  }

  public static BaselineSoilAnalyzer_Factory create(
      Provider<SoilResultAssembler> assemblerProvider) {
    return new BaselineSoilAnalyzer_Factory(assemblerProvider);
  }

  public static BaselineSoilAnalyzer newInstance(SoilResultAssembler assembler) {
    return new BaselineSoilAnalyzer(assembler);
  }
}
