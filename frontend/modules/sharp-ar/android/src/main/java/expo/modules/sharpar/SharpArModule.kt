package expo.modules.sharpar

import android.content.Intent
import android.net.Uri
import com.google.ar.core.ArCoreApk
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class SharpArModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("SharpAr")

        AsyncFunction("checkAvailability") {
            val context = appContext.reactContext
                ?: throw IllegalStateException("Android context unavailable.")
            val availability = ArCoreApk.getInstance().checkAvailability(context)
            mapOf(
                "supported" to !availability.isUnsupported,
                "status" to availability.name,
            )
        }

        // Opens PrinterArActivity with local file:// GLB URIs and resolves once the
        // activity closes, returning monotonic foreground duration for analytics.
        AsyncFunction("open") { modelUris: List<String>, promise: Promise ->
            val activity = appContext.currentActivity
            if (activity == null) {
                promise.reject("ERR_NO_ACTIVITY", "The Sharp app is not open.", null)
                return@AsyncFunction
            }
            if (modelUris.isEmpty()) {
                promise.reject("ERR_EMPTY", "The saved configuration is empty.", null)
                return@AsyncFunction
            }

            val paths = ArrayList<String>(modelUris.size)
            for (modelUri in modelUris) {
                val uri = Uri.parse(modelUri)
                val path = uri.path
                if (uri.scheme != "file" || path == null) {
                    promise.reject("ERR_INVALID_URI", "AR requires local file:// GLB paths.", null)
                    return@AsyncFunction
                }
                val file = File(path)
                if (!file.isFile || file.length() < 20) {
                    promise.reject(
                        "ERR_MISSING_MODEL",
                        "The saved AR model ${file.name} is missing or incomplete.",
                        null
                    )
                    return@AsyncFunction
                }
                paths.add(file.absolutePath)
            }

            val availability = ArCoreApk.getInstance().checkAvailability(activity)
            if (availability.isUnsupported) {
                promise.reject("ERR_AR_UNSUPPORTED", "This device does not support ARCore.", null)
                return@AsyncFunction
            }

            PrinterArActivity.setSessionCallback { opened, elapsedForegroundMs ->
                promise.resolve(
                    mapOf(
                        "opened" to opened,
                        "elapsedForegroundMs" to elapsedForegroundMs,
                    )
                )
            }

            try {
                activity.startActivity(
                    Intent(activity, PrinterArActivity::class.java)
                        .putStringArrayListExtra(PrinterArActivity.MODEL_PATHS, paths)
                )
            } catch (error: Exception) {
                PrinterArActivity.clearSessionCallback()
                promise.reject("ERR_AR_LAUNCH", error.message ?: "Could not launch AR.", error)
            }
        }.runOnQueue(Queues.MAIN)
    }
}
