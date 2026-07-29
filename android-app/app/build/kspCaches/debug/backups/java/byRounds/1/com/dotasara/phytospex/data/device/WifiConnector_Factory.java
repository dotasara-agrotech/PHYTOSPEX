package com.dotasara.phytospex.data.device;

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
public final class WifiConnector_Factory implements Factory<WifiConnector> {
  private final Provider<Context> contextProvider;

  private final Provider<NetworkBinder> binderProvider;

  public WifiConnector_Factory(Provider<Context> contextProvider,
      Provider<NetworkBinder> binderProvider) {
    this.contextProvider = contextProvider;
    this.binderProvider = binderProvider;
  }

  @Override
  public WifiConnector get() {
    return newInstance(contextProvider.get(), binderProvider.get());
  }

  public static WifiConnector_Factory create(Provider<Context> contextProvider,
      Provider<NetworkBinder> binderProvider) {
    return new WifiConnector_Factory(contextProvider, binderProvider);
  }

  public static WifiConnector newInstance(Context context, NetworkBinder binder) {
    return new WifiConnector(context, binder);
  }
}
