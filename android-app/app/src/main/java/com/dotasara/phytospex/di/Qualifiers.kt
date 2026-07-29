package com.dotasara.phytospex.di

import javax.inject.Qualifier

/** OkHttp/Retrofit bound to the device SoftAP network (192.168.4.1). */
@Qualifier
@Retention(AnnotationRetention.BINARY)
annotation class DeviceClient

/** OkHttp/Retrofit on the phone's default network — weather, soil, portal. */
@Qualifier
@Retention(AnnotationRetention.BINARY)
annotation class InternetClient
