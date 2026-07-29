package com.dotasara.phytospex.data.device;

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
public final class NetworkBinder_Factory implements Factory<NetworkBinder> {
  @Override
  public NetworkBinder get() {
    return newInstance();
  }

  public static NetworkBinder_Factory create() {
    return InstanceHolder.INSTANCE;
  }

  public static NetworkBinder newInstance() {
    return new NetworkBinder();
  }

  private static final class InstanceHolder {
    private static final NetworkBinder_Factory INSTANCE = new NetworkBinder_Factory();
  }
}
