package com.dotasara.phytospex.data.analyzer;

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
public final class SoilResultAssembler_Factory implements Factory<SoilResultAssembler> {
  private final Provider<StringProvider> stringsProvider;

  public SoilResultAssembler_Factory(Provider<StringProvider> stringsProvider) {
    this.stringsProvider = stringsProvider;
  }

  @Override
  public SoilResultAssembler get() {
    return newInstance(stringsProvider.get());
  }

  public static SoilResultAssembler_Factory create(Provider<StringProvider> stringsProvider) {
    return new SoilResultAssembler_Factory(stringsProvider);
  }

  public static SoilResultAssembler newInstance(StringProvider strings) {
    return new SoilResultAssembler(strings);
  }
}
