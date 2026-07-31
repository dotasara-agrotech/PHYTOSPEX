package com.dotasara.phytospex;

import android.app.Activity;
import android.app.Service;
import android.view.View;
import androidx.fragment.app.Fragment;
import androidx.lifecycle.SavedStateHandle;
import androidx.lifecycle.ViewModel;
import com.dotasara.phytospex.data.advisory.AdvisoryApi;
import com.dotasara.phytospex.data.advisory.AdvisoryRepository;
import com.dotasara.phytospex.data.ai.GeminiClient;
import com.dotasara.phytospex.data.ai.SoilAdvisor;
import com.dotasara.phytospex.data.analyzer.BaselineSoilAnalyzer;
import com.dotasara.phytospex.data.analyzer.CaptureSession;
import com.dotasara.phytospex.data.analyzer.LeafAnalyzer;
import com.dotasara.phytospex.data.analyzer.SoilResultAssembler;
import com.dotasara.phytospex.data.auth.AuthRepository;
import com.dotasara.phytospex.data.device.DeviceApi;
import com.dotasara.phytospex.data.device.DevicePairingStore;
import com.dotasara.phytospex.data.device.DeviceRepository;
import com.dotasara.phytospex.data.device.DeviceWebSocket;
import com.dotasara.phytospex.data.device.NetworkBinder;
import com.dotasara.phytospex.data.device.WifiConnector;
import com.dotasara.phytospex.data.export.ReportExporter;
import com.dotasara.phytospex.data.fleet.FleetBaselineRepository;
import com.dotasara.phytospex.data.internet.FieldContextRepository;
import com.dotasara.phytospex.data.internet.LocationProvider;
import com.dotasara.phytospex.data.internet.SoilApi;
import com.dotasara.phytospex.data.internet.WeatherApi;
import com.dotasara.phytospex.data.local.PhytospexDatabase;
import com.dotasara.phytospex.data.local.PlotDao;
import com.dotasara.phytospex.data.local.PlotsRepository;
import com.dotasara.phytospex.data.local.ResultDao;
import com.dotasara.phytospex.data.local.ResultsRepository;
import com.dotasara.phytospex.data.prefs.SessionManager;
import com.dotasara.phytospex.data.prefs.SettingsRepository;
import com.dotasara.phytospex.data.privacy.PrivacyRepository;
import com.dotasara.phytospex.data.sync.PortalSyncClient;
import com.dotasara.phytospex.di.DatabaseModule_ProvideDatabaseFactory;
import com.dotasara.phytospex.di.DatabaseModule_ProvidePlotDaoFactory;
import com.dotasara.phytospex.di.DatabaseModule_ProvideResultDaoFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvideAdvisoryApiFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvideDeviceApiFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvideDeviceOkHttpFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvideDeviceRetrofitFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvideInternetOkHttpFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvideJsonFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvidePortalRetrofitFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvideSoilApiFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvideSoilRetrofitFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvideWeatherApiFactory;
import com.dotasara.phytospex.di.NetworkModule_ProvideWeatherRetrofitFactory;
import com.dotasara.phytospex.presentation.AuthViewModel;
import com.dotasara.phytospex.presentation.AuthViewModel_HiltModules;
import com.dotasara.phytospex.presentation.AuthViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.AuthViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.CalibrateViewModel;
import com.dotasara.phytospex.presentation.CalibrateViewModel_HiltModules;
import com.dotasara.phytospex.presentation.CalibrateViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.CalibrateViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.CameraViewModel;
import com.dotasara.phytospex.presentation.CameraViewModel_HiltModules;
import com.dotasara.phytospex.presentation.CameraViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.CameraViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.ConnectViewModel;
import com.dotasara.phytospex.presentation.ConnectViewModel_HiltModules;
import com.dotasara.phytospex.presentation.ConnectViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.ConnectViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.DeviceHealthViewModel;
import com.dotasara.phytospex.presentation.DeviceHealthViewModel_HiltModules;
import com.dotasara.phytospex.presentation.DeviceHealthViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.DeviceHealthViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.DeviceViewModel;
import com.dotasara.phytospex.presentation.DeviceViewModel_HiltModules;
import com.dotasara.phytospex.presentation.DeviceViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.DeviceViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.FieldInfoViewModel;
import com.dotasara.phytospex.presentation.FieldInfoViewModel_HiltModules;
import com.dotasara.phytospex.presentation.FieldInfoViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.FieldInfoViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.HistoryViewModel;
import com.dotasara.phytospex.presentation.HistoryViewModel_HiltModules;
import com.dotasara.phytospex.presentation.HistoryViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.HistoryViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.HomeViewModel;
import com.dotasara.phytospex.presentation.HomeViewModel_HiltModules;
import com.dotasara.phytospex.presentation.HomeViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.HomeViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.OnboardingViewModel;
import com.dotasara.phytospex.presentation.OnboardingViewModel_HiltModules;
import com.dotasara.phytospex.presentation.OnboardingViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.OnboardingViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.PlotsViewModel;
import com.dotasara.phytospex.presentation.PlotsViewModel_HiltModules;
import com.dotasara.phytospex.presentation.PlotsViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.PlotsViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.PrivacyViewModel;
import com.dotasara.phytospex.presentation.PrivacyViewModel_HiltModules;
import com.dotasara.phytospex.presentation.PrivacyViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.PrivacyViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.ResultViewModel;
import com.dotasara.phytospex.presentation.ResultViewModel_HiltModules;
import com.dotasara.phytospex.presentation.ResultViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.ResultViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.ScanViewModel;
import com.dotasara.phytospex.presentation.ScanViewModel_HiltModules;
import com.dotasara.phytospex.presentation.ScanViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.ScanViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.SettingsViewModel;
import com.dotasara.phytospex.presentation.SettingsViewModel_HiltModules;
import com.dotasara.phytospex.presentation.SettingsViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.SettingsViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.SplashViewModel;
import com.dotasara.phytospex.presentation.SplashViewModel_HiltModules;
import com.dotasara.phytospex.presentation.SplashViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.SplashViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.presentation.TrendsViewModel;
import com.dotasara.phytospex.presentation.TrendsViewModel_HiltModules;
import com.dotasara.phytospex.presentation.TrendsViewModel_HiltModules_BindsModule_Binds_LazyMapKey;
import com.dotasara.phytospex.presentation.TrendsViewModel_HiltModules_KeyModule_Provide_LazyMapKey;
import com.dotasara.phytospex.util.AndroidStringProvider;
import dagger.hilt.android.ActivityRetainedLifecycle;
import dagger.hilt.android.ViewModelLifecycle;
import dagger.hilt.android.internal.builders.ActivityComponentBuilder;
import dagger.hilt.android.internal.builders.ActivityRetainedComponentBuilder;
import dagger.hilt.android.internal.builders.FragmentComponentBuilder;
import dagger.hilt.android.internal.builders.ServiceComponentBuilder;
import dagger.hilt.android.internal.builders.ViewComponentBuilder;
import dagger.hilt.android.internal.builders.ViewModelComponentBuilder;
import dagger.hilt.android.internal.builders.ViewWithFragmentComponentBuilder;
import dagger.hilt.android.internal.lifecycle.DefaultViewModelFactories;
import dagger.hilt.android.internal.lifecycle.DefaultViewModelFactories_InternalFactoryFactory_Factory;
import dagger.hilt.android.internal.managers.ActivityRetainedComponentManager_LifecycleModule_ProvideActivityRetainedLifecycleFactory;
import dagger.hilt.android.internal.managers.SavedStateHandleHolder;
import dagger.hilt.android.internal.modules.ApplicationContextModule;
import dagger.hilt.android.internal.modules.ApplicationContextModule_ProvideContextFactory;
import dagger.internal.DaggerGenerated;
import dagger.internal.DoubleCheck;
import dagger.internal.LazyClassKeyMap;
import dagger.internal.MapBuilder;
import dagger.internal.Preconditions;
import dagger.internal.Provider;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import javax.annotation.processing.Generated;
import kotlinx.serialization.json.Json;
import okhttp3.OkHttpClient;
import retrofit2.Retrofit;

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
public final class DaggerPhytospexApp_HiltComponents_SingletonC {
  private DaggerPhytospexApp_HiltComponents_SingletonC() {
  }

  public static Builder builder() {
    return new Builder();
  }

  public static final class Builder {
    private ApplicationContextModule applicationContextModule;

    private Builder() {
    }

    public Builder applicationContextModule(ApplicationContextModule applicationContextModule) {
      this.applicationContextModule = Preconditions.checkNotNull(applicationContextModule);
      return this;
    }

    public PhytospexApp_HiltComponents.SingletonC build() {
      Preconditions.checkBuilderRequirement(applicationContextModule, ApplicationContextModule.class);
      return new SingletonCImpl(applicationContextModule);
    }
  }

  private static final class ActivityRetainedCBuilder implements PhytospexApp_HiltComponents.ActivityRetainedC.Builder {
    private final SingletonCImpl singletonCImpl;

    private SavedStateHandleHolder savedStateHandleHolder;

    private ActivityRetainedCBuilder(SingletonCImpl singletonCImpl) {
      this.singletonCImpl = singletonCImpl;
    }

    @Override
    public ActivityRetainedCBuilder savedStateHandleHolder(
        SavedStateHandleHolder savedStateHandleHolder) {
      this.savedStateHandleHolder = Preconditions.checkNotNull(savedStateHandleHolder);
      return this;
    }

    @Override
    public PhytospexApp_HiltComponents.ActivityRetainedC build() {
      Preconditions.checkBuilderRequirement(savedStateHandleHolder, SavedStateHandleHolder.class);
      return new ActivityRetainedCImpl(singletonCImpl, savedStateHandleHolder);
    }
  }

  private static final class ActivityCBuilder implements PhytospexApp_HiltComponents.ActivityC.Builder {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl;

    private Activity activity;

    private ActivityCBuilder(SingletonCImpl singletonCImpl,
        ActivityRetainedCImpl activityRetainedCImpl) {
      this.singletonCImpl = singletonCImpl;
      this.activityRetainedCImpl = activityRetainedCImpl;
    }

    @Override
    public ActivityCBuilder activity(Activity activity) {
      this.activity = Preconditions.checkNotNull(activity);
      return this;
    }

    @Override
    public PhytospexApp_HiltComponents.ActivityC build() {
      Preconditions.checkBuilderRequirement(activity, Activity.class);
      return new ActivityCImpl(singletonCImpl, activityRetainedCImpl, activity);
    }
  }

  private static final class FragmentCBuilder implements PhytospexApp_HiltComponents.FragmentC.Builder {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl;

    private final ActivityCImpl activityCImpl;

    private Fragment fragment;

    private FragmentCBuilder(SingletonCImpl singletonCImpl,
        ActivityRetainedCImpl activityRetainedCImpl, ActivityCImpl activityCImpl) {
      this.singletonCImpl = singletonCImpl;
      this.activityRetainedCImpl = activityRetainedCImpl;
      this.activityCImpl = activityCImpl;
    }

    @Override
    public FragmentCBuilder fragment(Fragment fragment) {
      this.fragment = Preconditions.checkNotNull(fragment);
      return this;
    }

    @Override
    public PhytospexApp_HiltComponents.FragmentC build() {
      Preconditions.checkBuilderRequirement(fragment, Fragment.class);
      return new FragmentCImpl(singletonCImpl, activityRetainedCImpl, activityCImpl, fragment);
    }
  }

  private static final class ViewWithFragmentCBuilder implements PhytospexApp_HiltComponents.ViewWithFragmentC.Builder {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl;

    private final ActivityCImpl activityCImpl;

    private final FragmentCImpl fragmentCImpl;

    private View view;

    private ViewWithFragmentCBuilder(SingletonCImpl singletonCImpl,
        ActivityRetainedCImpl activityRetainedCImpl, ActivityCImpl activityCImpl,
        FragmentCImpl fragmentCImpl) {
      this.singletonCImpl = singletonCImpl;
      this.activityRetainedCImpl = activityRetainedCImpl;
      this.activityCImpl = activityCImpl;
      this.fragmentCImpl = fragmentCImpl;
    }

    @Override
    public ViewWithFragmentCBuilder view(View view) {
      this.view = Preconditions.checkNotNull(view);
      return this;
    }

    @Override
    public PhytospexApp_HiltComponents.ViewWithFragmentC build() {
      Preconditions.checkBuilderRequirement(view, View.class);
      return new ViewWithFragmentCImpl(singletonCImpl, activityRetainedCImpl, activityCImpl, fragmentCImpl, view);
    }
  }

  private static final class ViewCBuilder implements PhytospexApp_HiltComponents.ViewC.Builder {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl;

    private final ActivityCImpl activityCImpl;

    private View view;

    private ViewCBuilder(SingletonCImpl singletonCImpl, ActivityRetainedCImpl activityRetainedCImpl,
        ActivityCImpl activityCImpl) {
      this.singletonCImpl = singletonCImpl;
      this.activityRetainedCImpl = activityRetainedCImpl;
      this.activityCImpl = activityCImpl;
    }

    @Override
    public ViewCBuilder view(View view) {
      this.view = Preconditions.checkNotNull(view);
      return this;
    }

    @Override
    public PhytospexApp_HiltComponents.ViewC build() {
      Preconditions.checkBuilderRequirement(view, View.class);
      return new ViewCImpl(singletonCImpl, activityRetainedCImpl, activityCImpl, view);
    }
  }

  private static final class ViewModelCBuilder implements PhytospexApp_HiltComponents.ViewModelC.Builder {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl;

    private SavedStateHandle savedStateHandle;

    private ViewModelLifecycle viewModelLifecycle;

    private ViewModelCBuilder(SingletonCImpl singletonCImpl,
        ActivityRetainedCImpl activityRetainedCImpl) {
      this.singletonCImpl = singletonCImpl;
      this.activityRetainedCImpl = activityRetainedCImpl;
    }

    @Override
    public ViewModelCBuilder savedStateHandle(SavedStateHandle handle) {
      this.savedStateHandle = Preconditions.checkNotNull(handle);
      return this;
    }

    @Override
    public ViewModelCBuilder viewModelLifecycle(ViewModelLifecycle viewModelLifecycle) {
      this.viewModelLifecycle = Preconditions.checkNotNull(viewModelLifecycle);
      return this;
    }

    @Override
    public PhytospexApp_HiltComponents.ViewModelC build() {
      Preconditions.checkBuilderRequirement(savedStateHandle, SavedStateHandle.class);
      Preconditions.checkBuilderRequirement(viewModelLifecycle, ViewModelLifecycle.class);
      return new ViewModelCImpl(singletonCImpl, activityRetainedCImpl, savedStateHandle, viewModelLifecycle);
    }
  }

  private static final class ServiceCBuilder implements PhytospexApp_HiltComponents.ServiceC.Builder {
    private final SingletonCImpl singletonCImpl;

    private Service service;

    private ServiceCBuilder(SingletonCImpl singletonCImpl) {
      this.singletonCImpl = singletonCImpl;
    }

    @Override
    public ServiceCBuilder service(Service service) {
      this.service = Preconditions.checkNotNull(service);
      return this;
    }

    @Override
    public PhytospexApp_HiltComponents.ServiceC build() {
      Preconditions.checkBuilderRequirement(service, Service.class);
      return new ServiceCImpl(singletonCImpl, service);
    }
  }

  private static final class ViewWithFragmentCImpl extends PhytospexApp_HiltComponents.ViewWithFragmentC {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl;

    private final ActivityCImpl activityCImpl;

    private final FragmentCImpl fragmentCImpl;

    private final ViewWithFragmentCImpl viewWithFragmentCImpl = this;

    private ViewWithFragmentCImpl(SingletonCImpl singletonCImpl,
        ActivityRetainedCImpl activityRetainedCImpl, ActivityCImpl activityCImpl,
        FragmentCImpl fragmentCImpl, View viewParam) {
      this.singletonCImpl = singletonCImpl;
      this.activityRetainedCImpl = activityRetainedCImpl;
      this.activityCImpl = activityCImpl;
      this.fragmentCImpl = fragmentCImpl;


    }
  }

  private static final class FragmentCImpl extends PhytospexApp_HiltComponents.FragmentC {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl;

    private final ActivityCImpl activityCImpl;

    private final FragmentCImpl fragmentCImpl = this;

    private FragmentCImpl(SingletonCImpl singletonCImpl,
        ActivityRetainedCImpl activityRetainedCImpl, ActivityCImpl activityCImpl,
        Fragment fragmentParam) {
      this.singletonCImpl = singletonCImpl;
      this.activityRetainedCImpl = activityRetainedCImpl;
      this.activityCImpl = activityCImpl;


    }

    @Override
    public DefaultViewModelFactories.InternalFactoryFactory getHiltInternalFactoryFactory() {
      return activityCImpl.getHiltInternalFactoryFactory();
    }

    @Override
    public ViewWithFragmentComponentBuilder viewWithFragmentComponentBuilder() {
      return new ViewWithFragmentCBuilder(singletonCImpl, activityRetainedCImpl, activityCImpl, fragmentCImpl);
    }
  }

  private static final class ViewCImpl extends PhytospexApp_HiltComponents.ViewC {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl;

    private final ActivityCImpl activityCImpl;

    private final ViewCImpl viewCImpl = this;

    private ViewCImpl(SingletonCImpl singletonCImpl, ActivityRetainedCImpl activityRetainedCImpl,
        ActivityCImpl activityCImpl, View viewParam) {
      this.singletonCImpl = singletonCImpl;
      this.activityRetainedCImpl = activityRetainedCImpl;
      this.activityCImpl = activityCImpl;


    }
  }

  private static final class ActivityCImpl extends PhytospexApp_HiltComponents.ActivityC {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl;

    private final ActivityCImpl activityCImpl = this;

    private ActivityCImpl(SingletonCImpl singletonCImpl,
        ActivityRetainedCImpl activityRetainedCImpl, Activity activityParam) {
      this.singletonCImpl = singletonCImpl;
      this.activityRetainedCImpl = activityRetainedCImpl;


    }

    @Override
    public void injectMainActivity(MainActivity mainActivity) {
      injectMainActivity2(mainActivity);
    }

    @Override
    public DefaultViewModelFactories.InternalFactoryFactory getHiltInternalFactoryFactory() {
      return DefaultViewModelFactories_InternalFactoryFactory_Factory.newInstance(getViewModelKeys(), new ViewModelCBuilder(singletonCImpl, activityRetainedCImpl));
    }

    @Override
    public Map<Class<?>, Boolean> getViewModelKeys() {
      return LazyClassKeyMap.<Boolean>of(MapBuilder.<String, Boolean>newMapBuilder(17).put(AuthViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, AuthViewModel_HiltModules.KeyModule.provide()).put(CalibrateViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, CalibrateViewModel_HiltModules.KeyModule.provide()).put(CameraViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, CameraViewModel_HiltModules.KeyModule.provide()).put(ConnectViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, ConnectViewModel_HiltModules.KeyModule.provide()).put(DeviceHealthViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, DeviceHealthViewModel_HiltModules.KeyModule.provide()).put(DeviceViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, DeviceViewModel_HiltModules.KeyModule.provide()).put(FieldInfoViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, FieldInfoViewModel_HiltModules.KeyModule.provide()).put(HistoryViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, HistoryViewModel_HiltModules.KeyModule.provide()).put(HomeViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, HomeViewModel_HiltModules.KeyModule.provide()).put(OnboardingViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, OnboardingViewModel_HiltModules.KeyModule.provide()).put(PlotsViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, PlotsViewModel_HiltModules.KeyModule.provide()).put(PrivacyViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, PrivacyViewModel_HiltModules.KeyModule.provide()).put(ResultViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, ResultViewModel_HiltModules.KeyModule.provide()).put(ScanViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, ScanViewModel_HiltModules.KeyModule.provide()).put(SettingsViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, SettingsViewModel_HiltModules.KeyModule.provide()).put(SplashViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, SplashViewModel_HiltModules.KeyModule.provide()).put(TrendsViewModel_HiltModules_KeyModule_Provide_LazyMapKey.lazyClassKeyName, TrendsViewModel_HiltModules.KeyModule.provide()).build());
    }

    @Override
    public ViewModelComponentBuilder getViewModelComponentBuilder() {
      return new ViewModelCBuilder(singletonCImpl, activityRetainedCImpl);
    }

    @Override
    public FragmentComponentBuilder fragmentComponentBuilder() {
      return new FragmentCBuilder(singletonCImpl, activityRetainedCImpl, activityCImpl);
    }

    @Override
    public ViewComponentBuilder viewComponentBuilder() {
      return new ViewCBuilder(singletonCImpl, activityRetainedCImpl, activityCImpl);
    }

    private MainActivity injectMainActivity2(MainActivity instance) {
      MainActivity_MembersInjector.injectSettings(instance, singletonCImpl.settingsRepositoryProvider.get());
      return instance;
    }
  }

  private static final class ViewModelCImpl extends PhytospexApp_HiltComponents.ViewModelC {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl;

    private final ViewModelCImpl viewModelCImpl = this;

    private Provider<AuthViewModel> authViewModelProvider;

    private Provider<CalibrateViewModel> calibrateViewModelProvider;

    private Provider<CameraViewModel> cameraViewModelProvider;

    private Provider<ConnectViewModel> connectViewModelProvider;

    private Provider<DeviceHealthViewModel> deviceHealthViewModelProvider;

    private Provider<DeviceViewModel> deviceViewModelProvider;

    private Provider<FieldInfoViewModel> fieldInfoViewModelProvider;

    private Provider<HistoryViewModel> historyViewModelProvider;

    private Provider<HomeViewModel> homeViewModelProvider;

    private Provider<OnboardingViewModel> onboardingViewModelProvider;

    private Provider<PlotsViewModel> plotsViewModelProvider;

    private Provider<PrivacyViewModel> privacyViewModelProvider;

    private Provider<ResultViewModel> resultViewModelProvider;

    private Provider<ScanViewModel> scanViewModelProvider;

    private Provider<SettingsViewModel> settingsViewModelProvider;

    private Provider<SplashViewModel> splashViewModelProvider;

    private Provider<TrendsViewModel> trendsViewModelProvider;

    private ViewModelCImpl(SingletonCImpl singletonCImpl,
        ActivityRetainedCImpl activityRetainedCImpl, SavedStateHandle savedStateHandleParam,
        ViewModelLifecycle viewModelLifecycleParam) {
      this.singletonCImpl = singletonCImpl;
      this.activityRetainedCImpl = activityRetainedCImpl;

      initialize(savedStateHandleParam, viewModelLifecycleParam);

    }

    @SuppressWarnings("unchecked")
    private void initialize(final SavedStateHandle savedStateHandleParam,
        final ViewModelLifecycle viewModelLifecycleParam) {
      this.authViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 0);
      this.calibrateViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 1);
      this.cameraViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 2);
      this.connectViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 3);
      this.deviceHealthViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 4);
      this.deviceViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 5);
      this.fieldInfoViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 6);
      this.historyViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 7);
      this.homeViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 8);
      this.onboardingViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 9);
      this.plotsViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 10);
      this.privacyViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 11);
      this.resultViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 12);
      this.scanViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 13);
      this.settingsViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 14);
      this.splashViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 15);
      this.trendsViewModelProvider = new SwitchingProvider<>(singletonCImpl, activityRetainedCImpl, viewModelCImpl, 16);
    }

    @Override
    public Map<Class<?>, javax.inject.Provider<ViewModel>> getHiltViewModelMap() {
      return LazyClassKeyMap.<javax.inject.Provider<ViewModel>>of(MapBuilder.<String, javax.inject.Provider<ViewModel>>newMapBuilder(17).put(AuthViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) authViewModelProvider)).put(CalibrateViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) calibrateViewModelProvider)).put(CameraViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) cameraViewModelProvider)).put(ConnectViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) connectViewModelProvider)).put(DeviceHealthViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) deviceHealthViewModelProvider)).put(DeviceViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) deviceViewModelProvider)).put(FieldInfoViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) fieldInfoViewModelProvider)).put(HistoryViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) historyViewModelProvider)).put(HomeViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) homeViewModelProvider)).put(OnboardingViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) onboardingViewModelProvider)).put(PlotsViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) plotsViewModelProvider)).put(PrivacyViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) privacyViewModelProvider)).put(ResultViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) resultViewModelProvider)).put(ScanViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) scanViewModelProvider)).put(SettingsViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) settingsViewModelProvider)).put(SplashViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) splashViewModelProvider)).put(TrendsViewModel_HiltModules_BindsModule_Binds_LazyMapKey.lazyClassKeyName, ((Provider) trendsViewModelProvider)).build());
    }

    @Override
    public Map<Class<?>, Object> getHiltViewModelAssistedMap() {
      return Collections.<Class<?>, Object>emptyMap();
    }

    private static final class SwitchingProvider<T> implements Provider<T> {
      private final SingletonCImpl singletonCImpl;

      private final ActivityRetainedCImpl activityRetainedCImpl;

      private final ViewModelCImpl viewModelCImpl;

      private final int id;

      SwitchingProvider(SingletonCImpl singletonCImpl, ActivityRetainedCImpl activityRetainedCImpl,
          ViewModelCImpl viewModelCImpl, int id) {
        this.singletonCImpl = singletonCImpl;
        this.activityRetainedCImpl = activityRetainedCImpl;
        this.viewModelCImpl = viewModelCImpl;
        this.id = id;
      }

      @SuppressWarnings("unchecked")
      @Override
      public T get() {
        switch (id) {
          case 0: // com.dotasara.phytospex.presentation.AuthViewModel 
          return (T) new AuthViewModel(singletonCImpl.sessionManagerProvider.get(), singletonCImpl.authRepositoryProvider.get());

          case 1: // com.dotasara.phytospex.presentation.CalibrateViewModel 
          return (T) new CalibrateViewModel(singletonCImpl.deviceRepositoryProvider.get());

          case 2: // com.dotasara.phytospex.presentation.CameraViewModel 
          return (T) new CameraViewModel(singletonCImpl.leafAnalyzerProvider.get(), singletonCImpl.baselineSoilAnalyzerProvider.get(), singletonCImpl.soilAdvisorProvider.get(), singletonCImpl.resultsRepositoryProvider.get(), singletonCImpl.captureSessionProvider.get());

          case 3: // com.dotasara.phytospex.presentation.ConnectViewModel 
          return (T) new ConnectViewModel(singletonCImpl.deviceRepositoryProvider.get());

          case 4: // com.dotasara.phytospex.presentation.DeviceHealthViewModel 
          return (T) new DeviceHealthViewModel(singletonCImpl.deviceRepositoryProvider.get());

          case 5: // com.dotasara.phytospex.presentation.DeviceViewModel 
          return (T) new DeviceViewModel(singletonCImpl.deviceRepositoryProvider.get());

          case 6: // com.dotasara.phytospex.presentation.FieldInfoViewModel 
          return (T) new FieldInfoViewModel(singletonCImpl.fieldContextRepositoryProvider.get());

          case 7: // com.dotasara.phytospex.presentation.HistoryViewModel 
          return (T) new HistoryViewModel(singletonCImpl.resultsRepositoryProvider.get());

          case 8: // com.dotasara.phytospex.presentation.HomeViewModel 
          return (T) new HomeViewModel(singletonCImpl.sessionManagerProvider.get(), singletonCImpl.deviceRepositoryProvider.get(), singletonCImpl.resultsRepositoryProvider.get(), singletonCImpl.androidStringProvider.get());

          case 9: // com.dotasara.phytospex.presentation.OnboardingViewModel 
          return (T) new OnboardingViewModel(singletonCImpl.sessionManagerProvider.get(), singletonCImpl.settingsRepositoryProvider.get());

          case 10: // com.dotasara.phytospex.presentation.PlotsViewModel 
          return (T) new PlotsViewModel(singletonCImpl.plotsRepositoryProvider.get(), singletonCImpl.locationProvider.get());

          case 11: // com.dotasara.phytospex.presentation.PrivacyViewModel 
          return (T) new PrivacyViewModel(singletonCImpl.privacyRepositoryProvider.get());

          case 12: // com.dotasara.phytospex.presentation.ResultViewModel 
          return (T) new ResultViewModel(singletonCImpl.resultsRepositoryProvider.get(), singletonCImpl.reportExporterProvider.get(), singletonCImpl.fleetBaselineRepositoryProvider.get());

          case 13: // com.dotasara.phytospex.presentation.ScanViewModel 
          return (T) new ScanViewModel(singletonCImpl.deviceRepositoryProvider.get(), singletonCImpl.baselineSoilAnalyzerProvider.get(), singletonCImpl.soilAdvisorProvider.get(), singletonCImpl.resultsRepositoryProvider.get(), singletonCImpl.captureSessionProvider.get(), singletonCImpl.plotsRepositoryProvider.get());

          case 14: // com.dotasara.phytospex.presentation.SettingsViewModel 
          return (T) new SettingsViewModel(singletonCImpl.sessionManagerProvider.get(), singletonCImpl.settingsRepositoryProvider.get());

          case 15: // com.dotasara.phytospex.presentation.SplashViewModel 
          return (T) new SplashViewModel(singletonCImpl.sessionManagerProvider.get(), singletonCImpl.settingsRepositoryProvider.get());

          case 16: // com.dotasara.phytospex.presentation.TrendsViewModel 
          return (T) new TrendsViewModel(singletonCImpl.resultsRepositoryProvider.get());

          default: throw new AssertionError(id);
        }
      }
    }
  }

  private static final class ActivityRetainedCImpl extends PhytospexApp_HiltComponents.ActivityRetainedC {
    private final SingletonCImpl singletonCImpl;

    private final ActivityRetainedCImpl activityRetainedCImpl = this;

    private Provider<ActivityRetainedLifecycle> provideActivityRetainedLifecycleProvider;

    private ActivityRetainedCImpl(SingletonCImpl singletonCImpl,
        SavedStateHandleHolder savedStateHandleHolderParam) {
      this.singletonCImpl = singletonCImpl;

      initialize(savedStateHandleHolderParam);

    }

    @SuppressWarnings("unchecked")
    private void initialize(final SavedStateHandleHolder savedStateHandleHolderParam) {
      this.provideActivityRetainedLifecycleProvider = DoubleCheck.provider(new SwitchingProvider<ActivityRetainedLifecycle>(singletonCImpl, activityRetainedCImpl, 0));
    }

    @Override
    public ActivityComponentBuilder activityComponentBuilder() {
      return new ActivityCBuilder(singletonCImpl, activityRetainedCImpl);
    }

    @Override
    public ActivityRetainedLifecycle getActivityRetainedLifecycle() {
      return provideActivityRetainedLifecycleProvider.get();
    }

    private static final class SwitchingProvider<T> implements Provider<T> {
      private final SingletonCImpl singletonCImpl;

      private final ActivityRetainedCImpl activityRetainedCImpl;

      private final int id;

      SwitchingProvider(SingletonCImpl singletonCImpl, ActivityRetainedCImpl activityRetainedCImpl,
          int id) {
        this.singletonCImpl = singletonCImpl;
        this.activityRetainedCImpl = activityRetainedCImpl;
        this.id = id;
      }

      @SuppressWarnings("unchecked")
      @Override
      public T get() {
        switch (id) {
          case 0: // dagger.hilt.android.ActivityRetainedLifecycle 
          return (T) ActivityRetainedComponentManager_LifecycleModule_ProvideActivityRetainedLifecycleFactory.provideActivityRetainedLifecycle();

          default: throw new AssertionError(id);
        }
      }
    }
  }

  private static final class ServiceCImpl extends PhytospexApp_HiltComponents.ServiceC {
    private final SingletonCImpl singletonCImpl;

    private final ServiceCImpl serviceCImpl = this;

    private ServiceCImpl(SingletonCImpl singletonCImpl, Service serviceParam) {
      this.singletonCImpl = singletonCImpl;


    }
  }

  private static final class SingletonCImpl extends PhytospexApp_HiltComponents.SingletonC {
    private final ApplicationContextModule applicationContextModule;

    private final SingletonCImpl singletonCImpl = this;

    private Provider<SettingsRepository> settingsRepositoryProvider;

    private Provider<SessionManager> sessionManagerProvider;

    private Provider<OkHttpClient> provideInternetOkHttpProvider;

    private Provider<Json> provideJsonProvider;

    private Provider<AuthRepository> authRepositoryProvider;

    private Provider<NetworkBinder> networkBinderProvider;

    private Provider<WifiConnector> wifiConnectorProvider;

    private Provider<OkHttpClient> provideDeviceOkHttpProvider;

    private Provider<Retrofit> provideDeviceRetrofitProvider;

    private Provider<DeviceApi> provideDeviceApiProvider;

    private Provider<DeviceWebSocket> deviceWebSocketProvider;

    private Provider<DevicePairingStore> devicePairingStoreProvider;

    private Provider<DeviceRepository> deviceRepositoryProvider;

    private Provider<GeminiClient> geminiClientProvider;

    private Provider<LeafAnalyzer> leafAnalyzerProvider;

    private Provider<AndroidStringProvider> androidStringProvider;

    private Provider<SoilResultAssembler> soilResultAssemblerProvider;

    private Provider<BaselineSoilAnalyzer> baselineSoilAnalyzerProvider;

    private Provider<Retrofit> providePortalRetrofitProvider;

    private Provider<AdvisoryApi> provideAdvisoryApiProvider;

    private Provider<AdvisoryRepository> advisoryRepositoryProvider;

    private Provider<SoilAdvisor> soilAdvisorProvider;

    private Provider<PhytospexDatabase> provideDatabaseProvider;

    private Provider<PortalSyncClient> portalSyncClientProvider;

    private Provider<ResultsRepository> resultsRepositoryProvider;

    private Provider<CaptureSession> captureSessionProvider;

    private Provider<LocationProvider> locationProvider;

    private Provider<Retrofit> provideWeatherRetrofitProvider;

    private Provider<WeatherApi> provideWeatherApiProvider;

    private Provider<Retrofit> provideSoilRetrofitProvider;

    private Provider<SoilApi> provideSoilApiProvider;

    private Provider<FieldContextRepository> fieldContextRepositoryProvider;

    private Provider<PlotsRepository> plotsRepositoryProvider;

    private Provider<PrivacyRepository> privacyRepositoryProvider;

    private Provider<ReportExporter> reportExporterProvider;

    private Provider<FleetBaselineRepository> fleetBaselineRepositoryProvider;

    private SingletonCImpl(ApplicationContextModule applicationContextModuleParam) {
      this.applicationContextModule = applicationContextModuleParam;
      initialize(applicationContextModuleParam);
      initialize2(applicationContextModuleParam);

    }

    private ResultDao resultDao() {
      return DatabaseModule_ProvideResultDaoFactory.provideResultDao(provideDatabaseProvider.get());
    }

    private PlotDao plotDao() {
      return DatabaseModule_ProvidePlotDaoFactory.providePlotDao(provideDatabaseProvider.get());
    }

    @SuppressWarnings("unchecked")
    private void initialize(final ApplicationContextModule applicationContextModuleParam) {
      this.settingsRepositoryProvider = DoubleCheck.provider(new SwitchingProvider<SettingsRepository>(singletonCImpl, 0));
      this.sessionManagerProvider = DoubleCheck.provider(new SwitchingProvider<SessionManager>(singletonCImpl, 1));
      this.provideInternetOkHttpProvider = DoubleCheck.provider(new SwitchingProvider<OkHttpClient>(singletonCImpl, 3));
      this.provideJsonProvider = DoubleCheck.provider(new SwitchingProvider<Json>(singletonCImpl, 4));
      this.authRepositoryProvider = DoubleCheck.provider(new SwitchingProvider<AuthRepository>(singletonCImpl, 2));
      this.networkBinderProvider = DoubleCheck.provider(new SwitchingProvider<NetworkBinder>(singletonCImpl, 7));
      this.wifiConnectorProvider = DoubleCheck.provider(new SwitchingProvider<WifiConnector>(singletonCImpl, 6));
      this.provideDeviceOkHttpProvider = DoubleCheck.provider(new SwitchingProvider<OkHttpClient>(singletonCImpl, 10));
      this.provideDeviceRetrofitProvider = DoubleCheck.provider(new SwitchingProvider<Retrofit>(singletonCImpl, 9));
      this.provideDeviceApiProvider = DoubleCheck.provider(new SwitchingProvider<DeviceApi>(singletonCImpl, 8));
      this.deviceWebSocketProvider = DoubleCheck.provider(new SwitchingProvider<DeviceWebSocket>(singletonCImpl, 11));
      this.devicePairingStoreProvider = DoubleCheck.provider(new SwitchingProvider<DevicePairingStore>(singletonCImpl, 12));
      this.deviceRepositoryProvider = DoubleCheck.provider(new SwitchingProvider<DeviceRepository>(singletonCImpl, 5));
      this.geminiClientProvider = DoubleCheck.provider(new SwitchingProvider<GeminiClient>(singletonCImpl, 14));
      this.leafAnalyzerProvider = DoubleCheck.provider(new SwitchingProvider<LeafAnalyzer>(singletonCImpl, 13));
      this.androidStringProvider = DoubleCheck.provider(new SwitchingProvider<AndroidStringProvider>(singletonCImpl, 17));
      this.soilResultAssemblerProvider = DoubleCheck.provider(new SwitchingProvider<SoilResultAssembler>(singletonCImpl, 16));
      this.baselineSoilAnalyzerProvider = DoubleCheck.provider(new SwitchingProvider<BaselineSoilAnalyzer>(singletonCImpl, 15));
      this.providePortalRetrofitProvider = DoubleCheck.provider(new SwitchingProvider<Retrofit>(singletonCImpl, 21));
      this.provideAdvisoryApiProvider = DoubleCheck.provider(new SwitchingProvider<AdvisoryApi>(singletonCImpl, 20));
      this.advisoryRepositoryProvider = DoubleCheck.provider(new SwitchingProvider<AdvisoryRepository>(singletonCImpl, 19));
      this.soilAdvisorProvider = DoubleCheck.provider(new SwitchingProvider<SoilAdvisor>(singletonCImpl, 18));
      this.provideDatabaseProvider = DoubleCheck.provider(new SwitchingProvider<PhytospexDatabase>(singletonCImpl, 23));
      this.portalSyncClientProvider = DoubleCheck.provider(new SwitchingProvider<PortalSyncClient>(singletonCImpl, 24));
      this.resultsRepositoryProvider = DoubleCheck.provider(new SwitchingProvider<ResultsRepository>(singletonCImpl, 22));
    }

    @SuppressWarnings("unchecked")
    private void initialize2(final ApplicationContextModule applicationContextModuleParam) {
      this.captureSessionProvider = DoubleCheck.provider(new SwitchingProvider<CaptureSession>(singletonCImpl, 25));
      this.locationProvider = DoubleCheck.provider(new SwitchingProvider<LocationProvider>(singletonCImpl, 27));
      this.provideWeatherRetrofitProvider = DoubleCheck.provider(new SwitchingProvider<Retrofit>(singletonCImpl, 29));
      this.provideWeatherApiProvider = DoubleCheck.provider(new SwitchingProvider<WeatherApi>(singletonCImpl, 28));
      this.provideSoilRetrofitProvider = DoubleCheck.provider(new SwitchingProvider<Retrofit>(singletonCImpl, 31));
      this.provideSoilApiProvider = DoubleCheck.provider(new SwitchingProvider<SoilApi>(singletonCImpl, 30));
      this.fieldContextRepositoryProvider = DoubleCheck.provider(new SwitchingProvider<FieldContextRepository>(singletonCImpl, 26));
      this.plotsRepositoryProvider = DoubleCheck.provider(new SwitchingProvider<PlotsRepository>(singletonCImpl, 32));
      this.privacyRepositoryProvider = DoubleCheck.provider(new SwitchingProvider<PrivacyRepository>(singletonCImpl, 33));
      this.reportExporterProvider = DoubleCheck.provider(new SwitchingProvider<ReportExporter>(singletonCImpl, 34));
      this.fleetBaselineRepositoryProvider = DoubleCheck.provider(new SwitchingProvider<FleetBaselineRepository>(singletonCImpl, 35));
    }

    @Override
    public void injectPhytospexApp(PhytospexApp phytospexApp) {
    }

    @Override
    public Set<Boolean> getDisableFragmentGetContextFix() {
      return Collections.<Boolean>emptySet();
    }

    @Override
    public ActivityRetainedComponentBuilder retainedComponentBuilder() {
      return new ActivityRetainedCBuilder(singletonCImpl);
    }

    @Override
    public ServiceComponentBuilder serviceComponentBuilder() {
      return new ServiceCBuilder(singletonCImpl);
    }

    private static final class SwitchingProvider<T> implements Provider<T> {
      private final SingletonCImpl singletonCImpl;

      private final int id;

      SwitchingProvider(SingletonCImpl singletonCImpl, int id) {
        this.singletonCImpl = singletonCImpl;
        this.id = id;
      }

      @SuppressWarnings("unchecked")
      @Override
      public T get() {
        switch (id) {
          case 0: // com.dotasara.phytospex.data.prefs.SettingsRepository 
          return (T) new SettingsRepository(ApplicationContextModule_ProvideContextFactory.provideContext(singletonCImpl.applicationContextModule));

          case 1: // com.dotasara.phytospex.data.prefs.SessionManager 
          return (T) new SessionManager(ApplicationContextModule_ProvideContextFactory.provideContext(singletonCImpl.applicationContextModule));

          case 2: // com.dotasara.phytospex.data.auth.AuthRepository 
          return (T) new AuthRepository(singletonCImpl.provideInternetOkHttpProvider.get(), singletonCImpl.provideJsonProvider.get(), singletonCImpl.sessionManagerProvider.get());

          case 3: // @com.dotasara.phytospex.di.InternetClient okhttp3.OkHttpClient 
          return (T) NetworkModule_ProvideInternetOkHttpFactory.provideInternetOkHttp();

          case 4: // kotlinx.serialization.json.Json 
          return (T) NetworkModule_ProvideJsonFactory.provideJson();

          case 5: // com.dotasara.phytospex.data.device.DeviceRepository 
          return (T) new DeviceRepository(singletonCImpl.wifiConnectorProvider.get(), singletonCImpl.provideDeviceApiProvider.get(), singletonCImpl.deviceWebSocketProvider.get(), singletonCImpl.devicePairingStoreProvider.get());

          case 6: // com.dotasara.phytospex.data.device.WifiConnector 
          return (T) new WifiConnector(ApplicationContextModule_ProvideContextFactory.provideContext(singletonCImpl.applicationContextModule), singletonCImpl.networkBinderProvider.get());

          case 7: // com.dotasara.phytospex.data.device.NetworkBinder 
          return (T) new NetworkBinder();

          case 8: // com.dotasara.phytospex.data.device.DeviceApi 
          return (T) NetworkModule_ProvideDeviceApiFactory.provideDeviceApi(singletonCImpl.provideDeviceRetrofitProvider.get());

          case 9: // @com.dotasara.phytospex.di.DeviceClient retrofit2.Retrofit 
          return (T) NetworkModule_ProvideDeviceRetrofitFactory.provideDeviceRetrofit(singletonCImpl.provideDeviceOkHttpProvider.get(), singletonCImpl.provideJsonProvider.get());

          case 10: // @com.dotasara.phytospex.di.DeviceClient okhttp3.OkHttpClient 
          return (T) NetworkModule_ProvideDeviceOkHttpFactory.provideDeviceOkHttp(singletonCImpl.networkBinderProvider.get());

          case 11: // com.dotasara.phytospex.data.device.DeviceWebSocket 
          return (T) new DeviceWebSocket(singletonCImpl.provideDeviceOkHttpProvider.get(), singletonCImpl.provideJsonProvider.get());

          case 12: // com.dotasara.phytospex.data.device.DevicePairingStore 
          return (T) new DevicePairingStore(ApplicationContextModule_ProvideContextFactory.provideContext(singletonCImpl.applicationContextModule));

          case 13: // com.dotasara.phytospex.data.analyzer.LeafAnalyzer 
          return (T) new LeafAnalyzer(singletonCImpl.geminiClientProvider.get());

          case 14: // com.dotasara.phytospex.data.ai.GeminiClient 
          return (T) new GeminiClient(ApplicationContextModule_ProvideContextFactory.provideContext(singletonCImpl.applicationContextModule), singletonCImpl.provideInternetOkHttpProvider.get(), singletonCImpl.provideJsonProvider.get());

          case 15: // com.dotasara.phytospex.data.analyzer.BaselineSoilAnalyzer 
          return (T) new BaselineSoilAnalyzer(singletonCImpl.soilResultAssemblerProvider.get());

          case 16: // com.dotasara.phytospex.data.analyzer.SoilResultAssembler 
          return (T) new SoilResultAssembler(singletonCImpl.androidStringProvider.get());

          case 17: // com.dotasara.phytospex.util.AndroidStringProvider 
          return (T) new AndroidStringProvider(ApplicationContextModule_ProvideContextFactory.provideContext(singletonCImpl.applicationContextModule));

          case 18: // com.dotasara.phytospex.data.ai.SoilAdvisor 
          return (T) new SoilAdvisor(singletonCImpl.geminiClientProvider.get(), singletonCImpl.advisoryRepositoryProvider.get(), singletonCImpl.androidStringProvider.get());

          case 19: // com.dotasara.phytospex.data.advisory.AdvisoryRepository 
          return (T) new AdvisoryRepository(singletonCImpl.provideAdvisoryApiProvider.get(), singletonCImpl.sessionManagerProvider.get(), singletonCImpl.androidStringProvider.get());

          case 20: // com.dotasara.phytospex.data.advisory.AdvisoryApi 
          return (T) NetworkModule_ProvideAdvisoryApiFactory.provideAdvisoryApi(singletonCImpl.providePortalRetrofitProvider.get());

          case 21: // @javax.inject.Named("portal") retrofit2.Retrofit 
          return (T) NetworkModule_ProvidePortalRetrofitFactory.providePortalRetrofit(singletonCImpl.provideInternetOkHttpProvider.get(), singletonCImpl.provideJsonProvider.get());

          case 22: // com.dotasara.phytospex.data.local.ResultsRepository 
          return (T) new ResultsRepository(singletonCImpl.resultDao(), singletonCImpl.provideJsonProvider.get(), singletonCImpl.portalSyncClientProvider.get());

          case 23: // com.dotasara.phytospex.data.local.PhytospexDatabase 
          return (T) DatabaseModule_ProvideDatabaseFactory.provideDatabase(ApplicationContextModule_ProvideContextFactory.provideContext(singletonCImpl.applicationContextModule));

          case 24: // com.dotasara.phytospex.data.sync.PortalSyncClient 
          return (T) new PortalSyncClient(singletonCImpl.provideInternetOkHttpProvider.get(), singletonCImpl.provideJsonProvider.get(), singletonCImpl.sessionManagerProvider.get());

          case 25: // com.dotasara.phytospex.data.analyzer.CaptureSession 
          return (T) new CaptureSession();

          case 26: // com.dotasara.phytospex.data.internet.FieldContextRepository 
          return (T) new FieldContextRepository(singletonCImpl.locationProvider.get(), singletonCImpl.provideWeatherApiProvider.get(), singletonCImpl.provideSoilApiProvider.get());

          case 27: // com.dotasara.phytospex.data.internet.LocationProvider 
          return (T) new LocationProvider(ApplicationContextModule_ProvideContextFactory.provideContext(singletonCImpl.applicationContextModule));

          case 28: // com.dotasara.phytospex.data.internet.WeatherApi 
          return (T) NetworkModule_ProvideWeatherApiFactory.provideWeatherApi(singletonCImpl.provideWeatherRetrofitProvider.get());

          case 29: // @javax.inject.Named("weather") retrofit2.Retrofit 
          return (T) NetworkModule_ProvideWeatherRetrofitFactory.provideWeatherRetrofit(singletonCImpl.provideInternetOkHttpProvider.get(), singletonCImpl.provideJsonProvider.get());

          case 30: // com.dotasara.phytospex.data.internet.SoilApi 
          return (T) NetworkModule_ProvideSoilApiFactory.provideSoilApi(singletonCImpl.provideSoilRetrofitProvider.get());

          case 31: // @javax.inject.Named("soil") retrofit2.Retrofit 
          return (T) NetworkModule_ProvideSoilRetrofitFactory.provideSoilRetrofit(singletonCImpl.provideInternetOkHttpProvider.get(), singletonCImpl.provideJsonProvider.get());

          case 32: // com.dotasara.phytospex.data.local.PlotsRepository 
          return (T) new PlotsRepository(singletonCImpl.plotDao());

          case 33: // com.dotasara.phytospex.data.privacy.PrivacyRepository 
          return (T) new PrivacyRepository(singletonCImpl.provideInternetOkHttpProvider.get(), singletonCImpl.provideJsonProvider.get(), singletonCImpl.sessionManagerProvider.get());

          case 34: // com.dotasara.phytospex.data.export.ReportExporter 
          return (T) new ReportExporter(ApplicationContextModule_ProvideContextFactory.provideContext(singletonCImpl.applicationContextModule));

          case 35: // com.dotasara.phytospex.data.fleet.FleetBaselineRepository 
          return (T) new FleetBaselineRepository(singletonCImpl.provideInternetOkHttpProvider.get(), singletonCImpl.provideJsonProvider.get(), singletonCImpl.sessionManagerProvider.get());

          default: throw new AssertionError(id);
        }
      }
    }
  }
}
