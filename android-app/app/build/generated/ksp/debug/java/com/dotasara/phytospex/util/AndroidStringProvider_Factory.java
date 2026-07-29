package com.dotasara.phytospex.util;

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
public final class AndroidStringProvider_Factory implements Factory<AndroidStringProvider> {
  private final Provider<Context> contextProvider;

  public AndroidStringProvider_Factory(Provider<Context> contextProvider) {
    this.contextProvider = contextProvider;
  }

  @Override
  public AndroidStringProvider get() {
    return newInstance(contextProvider.get());
  }

  public static AndroidStringProvider_Factory create(Provider<Context> contextProvider) {
    return new AndroidStringProvider_Factory(contextProvider);
  }

  public static AndroidStringProvider newInstance(Context context) {
    return new AndroidStringProvider(context);
  }
}
