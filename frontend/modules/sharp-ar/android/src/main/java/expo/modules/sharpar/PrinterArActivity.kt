package expo.modules.sharpar

import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import com.google.ar.core.ArCoreApk
import com.google.ar.core.Config
import com.google.ar.core.Frame
import com.google.ar.core.Plane
import com.google.ar.core.TrackingState
import io.github.sceneview.ar.ARSceneView
import io.github.sceneview.ar.node.AnchorNode
import io.github.sceneview.gesture.GestureDetector
import io.github.sceneview.math.Direction
import io.github.sceneview.math.Position
import io.github.sceneview.math.Rotation
import io.github.sceneview.node.ModelNode
import io.github.sceneview.node.Node
import java.io.File
import kotlin.math.abs
import kotlin.math.exp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

class PrinterArActivity : ComponentActivity() {
    private var latestFrame: Frame? = null
    private var assembly: Node? = null
    private var anchorNode: AnchorNode? = null
    private var surfaceReady = false
    private var targetYaw = 0f
    private var currentYaw = 0f
    private var lastFrameNanos = 0L
    private var arOpened = false
    private var resumedAtElapsedMs = 0L
    private var accumulatedForegroundMs = 0L
    private var callbackDelivered = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }

        val status = TextView(this).apply {
            text = "Opening AR…"
            setTextColor(Color.WHITE)
            setBackgroundColor(0xC8000000.toInt())
            setPadding(dp(16), dp(12), dp(16), dp(12))
            gravity = Gravity.CENTER
        }

        val close = Button(this).apply {
            text = "Close AR"
            setOnClickListener { finish() }
        }

        root.addView(close, buttonLayout(Gravity.END))
        root.addView(
            status,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM,
            ).apply {
                bottomMargin = dp(64)
            },
        )
        setContentView(root)

        val paths = intent.getStringArrayListExtra(MODEL_PATHS)
        if (paths.isNullOrEmpty()) {
            status.text = "The saved printer files are missing."
            return
        }

        if (ArCoreApk.getInstance().checkAvailability(this).isUnsupported) {
            status.text = "This device does not support ARCore."
            return
        }

        var sessionFailed = false

        val scene = try {
            ARSceneView(
                context = this,
                sharedActivity = this,
                sharedLifecycle = lifecycle,
                sessionConfiguration = { _, config ->
                    config.planeFindingMode = Config.PlaneFindingMode.HORIZONTAL
                    config.instantPlacementMode = Config.InstantPlacementMode.DISABLED
                    config.lightEstimationMode = Config.LightEstimationMode.DISABLED
                },
                onSessionFailed = { error ->
                    sessionFailed = true
                    status.text = "AR could not start. Check camera permission and " +
                        "Google Play Services for AR.\n" +
                        (error.message ?: error.javaClass.simpleName)
                },
                onSessionUpdated = { _, frame ->
                    latestFrame = frame
                    updateRotation()

                    if (
                        anchorNode == null &&
                        !surfaceReady &&
                        frame.camera.trackingState == TrackingState.TRACKING &&
                        frame.getUpdatedTrackables(Plane::class.java).any { it.isPlaceable() }
                    ) {
                        surfaceReady = true
                        if (assembly != null && !sessionFailed) {
                            status.text = placementPrompt()
                        }
                    }
                },
            ).apply {
                environment = environmentLoader.createKTX1Environment(
                    iblAssetFile = "environments/neutral/neutral_ibl.ktx",
                )
                mainLightNode?.apply {
                    lightDirection = Direction(-0.35f, -0.85f, -0.4f)
                    intensity = 30_000f
                }
            }
        } catch (error: Exception) {
            status.text = "Could not open the AR camera. " +
                (error.message ?: error.javaClass.simpleName)
            return
        }

        root.addView(
            scene,
            0,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            ),
        )
        arOpened = true

        val reposition = Button(this).apply {
            text = "Reposition"
            isEnabled = false
        }
        root.addView(reposition, buttonLayout(Gravity.START))

        var previousX: Float? = null

        reposition.setOnClickListener {
            val anchor = anchorNode ?: return@setOnClickListener
            assembly?.let { anchor.removeChildNode(it) }
            scene.removeChildNode(anchor)
            anchor.destroy()

            anchorNode = null
            previousX = null
            lastFrameNanos = 0L
            reposition.isEnabled = false
            scene.planeRenderer.isVisible = true
            status.text = placementPrompt()
        }

        scene.onTouchEvent = { event, _ ->
            if (anchorNode == null) {
                false
            } else {
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> previousX = event.x

                    MotionEvent.ACTION_MOVE -> {
                        if (event.pointerCount == 1) {
                            previousX?.let { last ->
                                targetYaw += (event.x - last) * 0.45f /
                                    resources.displayMetrics.density
                            }
                            previousX = event.x
                        } else {
                            previousX = null
                        }
                    }

                    MotionEvent.ACTION_POINTER_DOWN,
                    MotionEvent.ACTION_POINTER_UP,
                    MotionEvent.ACTION_UP,
                    MotionEvent.ACTION_CANCEL -> previousX = null
                }
                true
            }
        }

        scene.onGestureListener = object : GestureDetector.SimpleOnGestureListener() {
            override fun onSingleTapConfirmed(e: MotionEvent, node: Node?) {
                val configuration = assembly ?: return
                val frame = latestFrame ?: return

                if (anchorNode != null) return
                if (frame.camera.trackingState != TrackingState.TRACKING) {
                    status.text = "Move your phone slowly to scan the floor."
                    return
                }

                val floorHit = frame.hitTest(e).firstOrNull { hit ->
                    val plane = hit.trackable as? Plane
                    plane != null &&
                        plane.isPlaceable() &&
                        plane.isPoseInPolygon(hit.hitPose)
                }

                if (floorHit == null) {
                    status.text = "Tap inside a detected floor area."
                    return
                }

                try {
                    val anchor = AnchorNode(scene.engine, floorHit.createAnchor())
                    anchor.addChildNode(configuration)
                    scene.addChildNode(anchor)

                    anchorNode = anchor
                    reposition.isEnabled = true
                    scene.planeRenderer.isVisible = false
                    status.text = "Drag to rotate · Walk around to see all sides"
                } catch (error: Exception) {
                    status.text = "Could not place the printer. Scan the floor and try again."
                }
            }
        }

        status.text = "Loading saved configuration…"

        lifecycleScope.launch {
            try {
                val group = Node(scene.engine)
                val modelOrigin = Node(scene.engine)
                group.addChildNode(modelOrigin)

                var pivotX = 0f
                var pivotZ = 0f
                var lowestY = Float.POSITIVE_INFINITY

                for ((index, path) in paths.withIndex()) {
                    val file = File(path)
                    val modelUri = Uri.fromFile(file).toString()
                    val instance = scene.modelLoader.loadModelInstance(modelUri)
                        ?: error("SceneView could not read \${file.name}.")

                    val model = ModelNode(
                        modelInstance = instance,
                        autoAnimate = false,
                        scaleToUnits = null,
                    )

                    if (index == 0) {
                        pivotX = model.center.x
                        pivotZ = model.center.z
                    }

                    lowestY = minOf(lowestY, model.center.y - model.halfExtent.y)
                    modelOrigin.addChildNode(model)
                }

                check(lowestY.isFinite()) {
                    "Could not calculate the saved configuration's floor height."
                }

                // Apply one shared translation so the accessories keep their alignment.
                modelOrigin.position = Position(-pivotX, -lowestY, -pivotZ)
                assembly = group

                if (!sessionFailed) status.text = placementPrompt()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                status.text = "Could not load the saved configuration. " +
                    (error.message ?: error.javaClass.simpleName)
            }
        }
    }

    private fun Plane.isPlaceable(): Boolean =
        trackingState == TrackingState.TRACKING &&
            type == Plane.Type.HORIZONTAL_UPWARD_FACING &&
            subsumedBy == null

    private fun placementPrompt(): String =
        if (surfaceReady) {
            "Surface detected. Tap the floor where you want the printer."
        } else {
            "Point at the floor and move your phone slowly to scan."
        }

    private fun updateRotation() {
        val group = assembly ?: return
        if (anchorNode == null) return

        val now = System.nanoTime()
        val elapsed = if (lastFrameNanos == 0L) {
            1.0 / 60.0
        } else {
            ((now - lastFrameNanos) / 1_000_000_000.0).coerceIn(0.0, 0.05)
        }
        lastFrameNanos = now

        if (currentYaw == targetYaw) return

        val blend = (1.0 - exp(-20.0 * elapsed)).toFloat()
        val difference = targetYaw - currentYaw
        currentYaw = if (abs(difference) < 0.05f) {
            targetYaw
        } else {
            currentYaw + difference * blend
        }

        group.rotation = Rotation(0f, currentYaw, 0f)
    }

    override fun onResume() {
        super.onResume()
        resumedAtElapsedMs = SystemClock.elapsedRealtime()
    }

    override fun onPause() {
        if (resumedAtElapsedMs > 0L) {
            accumulatedForegroundMs += (SystemClock.elapsedRealtime() - resumedAtElapsedMs).coerceAtLeast(0L)
            resumedAtElapsedMs = 0L
        }
        latestFrame = null
        lastFrameNanos = 0L
        super.onPause()
    }

    override fun onDestroy() {
        if (!callbackDelivered) {
            callbackDelivered = true
            val cb = pendingSessionCallback
            pendingSessionCallback = null
            cb?.invoke(arOpened, accumulatedForegroundMs)
        }
        super.onDestroy()
    }

    private fun buttonLayout(horizontalGravity: Int) = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.WRAP_CONTENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
        Gravity.TOP or horizontalGravity,
    ).apply {
        topMargin = dp(48)
        marginStart = dp(16)
        marginEnd = dp(16)
    }

    private fun dp(value: Int) =
        (value * resources.displayMetrics.density).toInt()

    companion object {
        const val MODEL_PATHS = "expo.modules.sharpar.MODEL_PATHS"

        @Volatile
        private var pendingSessionCallback: ((Boolean, Long) -> Unit)? = null

        fun setSessionCallback(cb: (Boolean, Long) -> Unit) {
            pendingSessionCallback = cb
        }

        fun clearSessionCallback() {
            pendingSessionCallback = null
        }
    }
}