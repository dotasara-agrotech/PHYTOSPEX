package com.dotasara.phytospex.data.device

import android.net.Network
import java.io.IOException
import java.net.InetAddress
import java.net.Socket
import java.util.concurrent.atomic.AtomicReference
import javax.inject.Inject
import javax.inject.Singleton
import javax.net.SocketFactory

/**
 * Holds the currently-bound device [Network] (the PHYTOSPEX SoftAP). Device
 * sockets are created on this network so device calls reach 192.168.4.1, while
 * the phone's default network (cellular/other WiFi) still serves the internet.
 * We deliberately do NOT call bindProcessToNetwork — that would force internet
 * traffic onto the no-internet device AP.
 */
@Singleton
class NetworkBinder @Inject constructor() {
    private val ref = AtomicReference<Network?>(null)

    fun set(network: Network?) {
        ref.set(network)
    }

    fun current(): Network? = ref.get()
}

/**
 * A [SocketFactory] that creates sockets on the bound device network when one is
 * set, otherwise falls back to the default. Given to OkHttp so REST + WebSocket
 * calls follow the device network.
 */
class BoundSocketFactory(private val binder: NetworkBinder) : SocketFactory() {

    private fun base(): SocketFactory =
        binder.current()?.socketFactory ?: SocketFactory.getDefault()

    @Throws(IOException::class)
    override fun createSocket(): Socket = base().createSocket()

    @Throws(IOException::class)
    override fun createSocket(host: String, port: Int): Socket =
        base().createSocket(host, port)

    @Throws(IOException::class)
    override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket =
        base().createSocket(host, port, localHost, localPort)

    @Throws(IOException::class)
    override fun createSocket(host: InetAddress, port: Int): Socket =
        base().createSocket(host, port)

    @Throws(IOException::class)
    override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress, localPort: Int): Socket =
        base().createSocket(address, port, localAddress, localPort)
}
