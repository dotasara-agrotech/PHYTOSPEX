package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.privacy.PrivacyRepository;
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
public final class PrivacyViewModel_Factory implements Factory<PrivacyViewModel> {
  private final Provider<PrivacyRepository> privacyProvider;

  public PrivacyViewModel_Factory(Provider<PrivacyRepository> privacyProvider) {
    this.privacyProvider = privacyProvider;
  }

  @Override
  public PrivacyViewModel get() {
    return newInstance(privacyProvider.get());
  }

  public static PrivacyViewModel_Factory create(Provider<PrivacyRepository> privacyProvider) {
    return new PrivacyViewModel_Factory(privacyProvider);
  }

  public static PrivacyViewModel newInstance(PrivacyRepository privacy) {
    return new PrivacyViewModel(privacy);
  }
}
