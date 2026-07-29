package com.dotasara.phytospex.data.export;

import android.content.Context;
import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;
import javax.inject.Provider;

@ScopeMetadata("javax.inject.Singleton")
@QualifierMetadata("dagger.hilt.android.qualifiers.ApplicationContext")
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
public final class ReportExporter_Factory implements Factory<ReportExporter> {
  private final Provider<Context> contextProvider;

  public ReportExporter_Factory(Provider<Context> contextProvider) {
    this.contextProvider = contextProvider;
  }

  @Override
  public ReportExporter get() {
    return newInstance(contextProvider.get());
  }

  public static ReportExporter_Factory create(Provider<Context> contextProvider) {
    return new ReportExporter_Factory(contextProvider);
  }

  public static ReportExporter newInstance(Context context) {
    return new ReportExporter(context);
  }
}
