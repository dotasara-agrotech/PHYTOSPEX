package com.dotasara.phytospex.di

import com.dotasara.phytospex.BuildConfig
import com.dotasara.phytospex.data.advisory.AdvisoryApi
import com.dotasara.phytospex.data.device.BoundSocketFactory
import com.dotasara.phytospex.data.device.DeviceApi
import com.dotasara.phytospex.data.device.NetworkBinder
import com.dotasara.phytospex.data.internet.SoilApi
import com.dotasara.phytospex.data.internet.WeatherApi
import com.dotasara.phytospex.data.net.PortalConfig
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.util.concurrent.TimeUnit
import javax.inject.Named
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object NetworkModule {

    @Provides
    @Singleton
    fun provideJson(): Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
        explicitNulls = false
    }

    private val jsonMedia get() = "application/json".toMediaType()

    private fun logging() = HttpLoggingInterceptor().apply {
        level = if (BuildConfig.DEBUG) HttpLoggingInterceptor.Level.BASIC else HttpLoggingInterceptor.Level.NONE
    }

    // --- Device network (bound to the SoftAP) ---

    @Provides
    @Singleton
    @DeviceClient
    fun provideDeviceOkHttp(binder: NetworkBinder): OkHttpClient =
        OkHttpClient.Builder()
            .socketFactory(BoundSocketFactory(binder))
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(10, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .addInterceptor(logging())
            .build()

    @Provides
    @Singleton
    @DeviceClient
    fun provideDeviceRetrofit(@DeviceClient client: OkHttpClient, json: Json): Retrofit =
        Retrofit.Builder()
            .baseUrl(BuildConfig.DEVICE_BASE_URL.trimEnd('/') + "/")
            .client(client)
            .addConverterFactory(json.asConverterFactory(jsonMedia))
            .build()

    @Provides
    @Singleton
    fun provideDeviceApi(@DeviceClient retrofit: Retrofit): DeviceApi =
        retrofit.create(DeviceApi::class.java)

    // --- Internet network (default route) ---

    @Provides
    @Singleton
    @InternetClient
    fun provideInternetOkHttp(): OkHttpClient =
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .addInterceptor(logging())
            .build()

    @Provides
    @Singleton
    @Named("weather")
    fun provideWeatherRetrofit(@InternetClient client: OkHttpClient, json: Json): Retrofit =
        Retrofit.Builder()
            .baseUrl("https://api.open-meteo.com/")
            .client(client)
            .addConverterFactory(json.asConverterFactory(jsonMedia))
            .build()

    @Provides
    @Singleton
    fun provideWeatherApi(@Named("weather") retrofit: Retrofit): WeatherApi =
        retrofit.create(WeatherApi::class.java)

    @Provides
    @Singleton
    @Named("soil")
    fun provideSoilRetrofit(@InternetClient client: OkHttpClient, json: Json): Retrofit =
        Retrofit.Builder()
            .baseUrl("https://rest.isric.org/")
            .client(client)
            .addConverterFactory(json.asConverterFactory(jsonMedia))
            .build()

    @Provides
    @Singleton
    fun provideSoilApi(@Named("soil") retrofit: Retrofit): SoilApi =
        retrofit.create(SoilApi::class.java)

    // --- Grower portal (advisory grounding, Part E-ADV) ---

    // Retrofit rejects a blank base URL, but PORTAL_BASE_URL is legitimately empty
    // on builds with no portal. Fall back to an unroutable placeholder so DI still
    // constructs; AdvisoryRepository gates every call on PortalConfig.isConfigured,
    // so nothing is ever sent there.
    private const val NO_PORTAL = "https://portal.invalid/"

    @Provides
    @Singleton
    @Named("portal")
    fun providePortalRetrofit(@InternetClient client: OkHttpClient, json: Json): Retrofit =
        Retrofit.Builder()
            .baseUrl(if (PortalConfig.isConfigured) PortalConfig.baseUrl + "/" else NO_PORTAL)
            .client(client)
            .addConverterFactory(json.asConverterFactory(jsonMedia))
            .build()

    @Provides
    @Singleton
    fun provideAdvisoryApi(@Named("portal") retrofit: Retrofit): AdvisoryApi =
        retrofit.create(AdvisoryApi::class.java)
}
