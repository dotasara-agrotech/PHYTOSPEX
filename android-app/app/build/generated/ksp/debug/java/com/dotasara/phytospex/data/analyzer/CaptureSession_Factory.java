package com.dotasara.phytospex.data.analyzer;

import dagger.internal.DaggerGenerated;
import dagger.internal.Factory;
import dagger.internal.QualifierMetadata;
import dagger.internal.ScopeMetadata;
import javax.annotation.processing.Generated;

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
public final class CaptureSession_Factory implements Factory<CaptureSession> {
  @Override
  public CaptureSession get() {
    return newInstance();
  }

  public static CaptureSession_Factory create() {
    return InstanceHolder.INSTANCE;
  }

  public static CaptureSession newInstance() {
    return new CaptureSession();
  }

  private static final class InstanceHolder {
    private static final CaptureSession_Factory INSTANCE = new CaptureSession_Factory();
  }
}
