package com.dotasara.phytospex.presentation;

import com.dotasara.phytospex.data.auth.AuthRepository;
import com.dotasara.phytospex.data.prefs.SessionManager;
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
public final class AuthViewModel_Factory implements Factory<AuthViewModel> {
  private final Provider<SessionManager> sessionProvider;

  private final Provider<AuthRepository> authProvider;

  public AuthViewModel_Factory(Provider<SessionManager> sessionProvider,
      Provider<AuthRepository> authProvider) {
    this.sessionProvider = sessionProvider;
    this.authProvider = authProvider;
  }

  @Override
  public AuthViewModel get() {
    return newInstance(sessionProvider.get(), authProvider.get());
  }

  public static AuthViewModel_Factory create(Provider<SessionManager> sessionProvider,
      Provider<AuthRepository> authProvider) {
    return new AuthViewModel_Factory(sessionProvider, authProvider);
  }

  public static AuthViewModel newInstance(SessionManager session, AuthRepository auth) {
    return new AuthViewModel(session, auth);
  }
}
