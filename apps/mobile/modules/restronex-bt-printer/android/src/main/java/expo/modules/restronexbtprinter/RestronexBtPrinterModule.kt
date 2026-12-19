package expo.modules.restronexbtprinter

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.util.Base64
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.UUID

/**
 * RestroNex Bluetooth Classic (SPP / RFCOMM) receipt printer transport for Android.
 *
 * - Discovery and pairing use the OS: pairing opens Android's own dialog; the app never
 *   supplies or guesses a PIN.
 * - Printing writes raw ESC/POS bytes over an RFCOMM socket using the standard Serial Port
 *   Profile UUID. After the data, it sends the ESC/POS real-time status request
 *   DLE EOT 4 (paper roll sensor) and returns the printer's status byte if one arrives in
 *   time. SPP itself has no delivery confirmation; JS decides PRINTED only from that byte.
 */
@SuppressLint("MissingPermission")
class RestronexBtPrinterModule : Module() {
  private val sppUuid: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
  private var socket: BluetoothSocket? = null
  private var connectedAddress: String? = null
  private var discoveryReceiver: BroadcastReceiver? = null
  private val ioLock = Any()

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun adapter(): BluetoothAdapter? =
    (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

  private fun requireAdapter(): BluetoothAdapter {
    val a = adapter() ?: throw BtException("ERR_BT_UNSUPPORTED", "This device has no Bluetooth adapter.")
    if (!a.isEnabled) throw BtException("ERR_BT_DISABLED", "Bluetooth is turned off.")
    return a
  }

  private fun <T> guarded(block: () -> T): T =
    try {
      block()
    } catch (e: SecurityException) {
      throw BtException("ERR_BT_PERMISSION", "Bluetooth permission not granted: ${e.message}")
    }

  private fun describe(d: BluetoothDevice): Map<String, Any?> {
    val typeName = when (d.type) {
      BluetoothDevice.DEVICE_TYPE_CLASSIC -> "CLASSIC"
      BluetoothDevice.DEVICE_TYPE_LE -> "LE"
      BluetoothDevice.DEVICE_TYPE_DUAL -> "DUAL"
      else -> "UNKNOWN"
    }
    val bond = when (d.bondState) {
      BluetoothDevice.BOND_BONDED -> "BONDED"
      BluetoothDevice.BOND_BONDING -> "BONDING"
      else -> "NONE"
    }
    return mapOf(
      "name" to (d.name ?: ""),
      "address" to d.address,
      "type" to typeName,
      "bondState" to bond,
      "majorDeviceClass" to (d.bluetoothClass?.majorDeviceClass ?: -1),
      "deviceClass" to (d.bluetoothClass?.deviceClass ?: -1),
    )
  }

  private fun stopDiscoveryReceiver() {
    discoveryReceiver?.let {
      try {
        context.unregisterReceiver(it)
      } catch (_: Exception) {
      }
    }
    discoveryReceiver = null
  }

  private fun closeSocket() {
    synchronized(ioLock) {
      try {
        socket?.close()
      } catch (_: IOException) {
      }
      socket = null
      connectedAddress = null
    }
  }

  override fun definition() = ModuleDefinition {
    Name("RestronexBtPrinter")

    Events("onDeviceFound", "onDiscoveryFinished", "onBondStateChanged")

    Function("isSupported") { adapter() != null }

    Function("isEnabled") { adapter()?.isEnabled == true }

    Function("getBondedDevices") {
      guarded { requireAdapter().bondedDevices.map { describe(it) } }
    }

    Function("startDiscovery") {
      guarded {
        val a = requireAdapter()
        stopDiscoveryReceiver()
        val receiver = object : BroadcastReceiver() {
          override fun onReceive(ctx: Context?, intent: Intent?) {
            try {
              when (intent?.action) {
                BluetoothDevice.ACTION_FOUND -> {
                  val dev: BluetoothDevice? =
                    if (Build.VERSION.SDK_INT >= 33) {
                      intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                    } else {
                      @Suppress("DEPRECATION")
                      intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
                    }
                  if (dev != null) sendEvent("onDeviceFound", describe(dev))
                }
                BluetoothAdapter.ACTION_DISCOVERY_FINISHED -> {
                  sendEvent("onDiscoveryFinished", mapOf<String, Any?>())
                }
                BluetoothDevice.ACTION_BOND_STATE_CHANGED -> {
                  val dev: BluetoothDevice? =
                    if (Build.VERSION.SDK_INT >= 33) {
                      intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                    } else {
                      @Suppress("DEPRECATION")
                      intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
                    }
                  if (dev != null) sendEvent("onBondStateChanged", describe(dev))
                }
              }
            } catch (_: SecurityException) {
            }
          }
        }
        val filter = IntentFilter().apply {
          addAction(BluetoothDevice.ACTION_FOUND)
          addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED)
          addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
        }
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_EXPORTED)
        discoveryReceiver = receiver
        if (a.isDiscovering) a.cancelDiscovery()
        a.startDiscovery()
      }
    }

    Function("cancelDiscovery") {
      guarded { adapter()?.takeIf { it.isDiscovering }?.cancelDiscovery() }
      true
    }

    // Opens Android's own pairing dialog. The user confirms / enters the printer's PIN there.
    Function("pair") { address: String ->
      guarded {
        val dev = requireAdapter().getRemoteDevice(address)
        if (dev.bondState == BluetoothDevice.BOND_BONDED) true else dev.createBond()
      }
    }

    AsyncFunction("connect") Coroutine { address: String ->
      withContext(Dispatchers.IO) {
        guarded {
          val a = requireAdapter()
          if (a.isDiscovering) a.cancelDiscovery()
          closeSocket()
          val dev = a.getRemoteDevice(address)
          val s: BluetoothSocket = try {
            dev.createRfcommSocketToServiceRecord(sppUuid).also { it.connect() }
          } catch (first: IOException) {
            try {
              dev.createInsecureRfcommSocketToServiceRecord(sppUuid).also { it.connect() }
            } catch (second: IOException) {
              throw BtException("ERR_BT_CONNECT", "Could not open RFCOMM (SPP) connection: ${second.message ?: first.message}")
            }
          }
          synchronized(ioLock) {
            socket = s
            connectedAddress = address
          }
          describe(dev)
        }
      }
    }

    Function("isConnected") { socket?.isConnected == true }

    Function("connectedAddress") { if (socket?.isConnected == true) connectedAddress else null }

    AsyncFunction("disconnect") Coroutine { ->
      withContext(Dispatchers.IO) { closeSocket() }
      true
    }

    /**
     * Writes ESC/POS bytes, then asks the printer for its paper-sensor status (DLE EOT 4).
     * Returns { bytesWritten, statusByte } where statusByte is null if the printer did not answer.
     */
    AsyncFunction("write") Coroutine { base64: String, statusTimeoutMs: Int ->
      withContext(Dispatchers.IO) {
        val s = socket
        if (s == null || !s.isConnected) {
          throw BtException("ERR_BT_NOT_CONNECTED", "Printer is not connected.")
        }
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        try {
          synchronized(ioLock) {
            val input = s.inputStream
            while (input.available() > 0) input.read() // drop stale bytes
            val out = s.outputStream
            var i = 0
            while (i < bytes.size) {
              val n = minOf(512, bytes.size - i)
              out.write(bytes, i, n)
              out.flush()
              i += n
              Thread.sleep(20)
            }
            out.write(byteArrayOf(0x10, 0x04, 0x04))
            out.flush()
            var status: Int? = null
            val deadline = System.currentTimeMillis() + statusTimeoutMs.coerceIn(100, 5000)
            while (System.currentTimeMillis() < deadline) {
              if (input.available() > 0) {
                status = input.read()
                break
              }
              Thread.sleep(20)
            }
            mapOf("bytesWritten" to bytes.size, "statusByte" to status)
          }
        } catch (e: IOException) {
          closeSocket()
          throw BtException("ERR_BT_WRITE", "Write to printer failed: ${e.message}")
        }
      }
    }

    OnDestroy {
      stopDiscoveryReceiver()
      closeSocket()
    }
  }
}

internal class BtException(code: String, message: String) : CodedException(code, message, null)
