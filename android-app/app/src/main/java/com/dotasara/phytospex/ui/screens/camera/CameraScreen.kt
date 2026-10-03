package com.dotasara.phytospex.ui.screens.camera

import android.content.Context
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Camera
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.PhotoCamera
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material3.Surface
import androidx.compose.material3.TextButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.dotasara.phytospex.presentation.CameraViewModel
import com.dotasara.phytospex.R
import com.dotasara.phytospex.data.ai.GeminiClient
import com.dotasara.phytospex.ui.components.PhytoTopBar
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.ui.theme.AppTheme
import com.google.accompanist.permissions.ExperimentalPermissionsApi
import com.google.accompanist.permissions.isGranted
import com.google.accompanist.permissions.rememberPermissionState
import java.io.File

/** AI camera: capture leaf photos → leaf-colour check → result (standalone or
 *  combined with the last soil scan). */
@OptIn(ExperimentalPermissionsApi::class)
@Composable
fun CameraScreen(
    nav: AppNavigator,
    vm: CameraViewModel = hiltViewModel(),
) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    val cameraPerm = rememberPermissionState(android.Manifest.permission.CAMERA)

    LaunchedEffect(ui.resultId) { ui.resultId?.let { nav.toResult(it) } }

    Column(
        Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.statusBars),
    ) {
        PhytoTopBar(title = "AI camera", onBack = nav::back)

        // Say which engine will read the photo. The leaf check always produces
        // something, so without this a guest got an on-device colour heuristic
        // that looked exactly like an AI finding and had no way to tell, nor any
        // hint that signing in would give them the real thing.
        AiNotice(ui.ai, onSignIn = nav::toLogin)

        Box(
            Modifier
                .weight(1f)
                .fillMaxWidth(),
        ) {
            if (cameraPerm.status.isGranted) {
                CameraPreviewArea(onCaptured = vm::addPhoto)
            } else {
                PermissionPrompt { cameraPerm.launchPermissionRequest() }
            }

            if (ui.photos.isNotEmpty()) {
                ThumbnailStrip(
                    photos = ui.photos,
                    onRemove = vm::removePhoto,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(AppTheme.dimens.md),
                )
            }

            if (ui.analyzing) {
                Box(
                    Modifier
                        .fillMaxSize()
                        .background(Color(0x88000000)),
                    contentAlignment = Alignment.Center,
                ) {
                    CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp)
                }
            }
        }

        Column(
            Modifier
                .fillMaxWidth()
                .padding(AppTheme.dimens.lg),
            verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm),
        ) {
            if (ui.hasSpectrum) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Combine with last soil scan", style = MaterialTheme.typography.titleMedium)
                        Text("Fuse leaf photos with your recent spectrum", style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted)
                    }
                    Switch(checked = ui.combine, onCheckedChange = vm::setCombine)
                }
            }
            PrimaryButton(
                text = if (ui.photos.isEmpty()) "Take a photo to analyze"
                else "Analyze ${ui.photos.size} photo" + (if (ui.photos.size > 1) "s" else ""),
                enabled = ui.photos.isNotEmpty() && !ui.analyzing,
                onClick = vm::analyze,
            )
        }
    }
}

@Composable
private fun CameraPreviewArea(onCaptured: (String) -> Unit) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val imageCapture = remember { ImageCapture.Builder().build() }

    Box(Modifier.fillMaxSize()) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                val previewView = PreviewView(ctx).apply {
                    scaleType = PreviewView.ScaleType.FILL_CENTER
                }
                val future = ProcessCameraProvider.getInstance(ctx)
                future.addListener({
                    runCatching {
                        val provider = future.get()
                        val preview = Preview.Builder().build()
                            .also { it.setSurfaceProvider(previewView.surfaceProvider) }
                        provider.unbindAll()
                        provider.bindToLifecycle(
                            lifecycleOwner,
                            CameraSelector.DEFAULT_BACK_CAMERA,
                            preview,
                            imageCapture,
                        )
                    }
                }, ContextCompat.getMainExecutor(ctx))
                previewView
            },
        )

        Text(
            "Fill the frame with a leaf, in good light",
            style = MaterialTheme.typography.bodyMedium,
            color = Color.White,
            textAlign = TextAlign.Center,
            modifier = Modifier
                .align(Alignment.TopCenter)
                .padding(top = AppTheme.dimens.md)
                .background(Color(0x66000000), RoundedCornerShape(12.dp))
                .padding(horizontal = AppTheme.dimens.md, vertical = AppTheme.dimens.xs),
        )

        Surface(
            onClick = { capture(context, imageCapture, onCaptured) },
            shape = CircleShape,
            color = Color.White,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = AppTheme.dimens.xl)
                .size(72.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.Camera, contentDescription = "Capture", tint = Color(0xFF3A342B), modifier = Modifier.size(34.dp))
            }
        }
    }
}

@Composable
private fun PermissionPrompt(onGrant: () -> Unit) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.md),
            modifier = Modifier.padding(AppTheme.dimens.xl),
        ) {
            Icon(Icons.Rounded.PhotoCamera, contentDescription = null, tint = AppTheme.colors.textMuted, modifier = Modifier.size(52.dp))
            Text("Camera access", style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onBackground)
            Text(
                "Allow the camera to photograph leaves for the AI check.",
                style = MaterialTheme.typography.bodyMedium,
                color = AppTheme.colors.textMuted,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(AppTheme.dimens.sm))
            PrimaryButton("Allow camera", onClick = onGrant)
        }
    }
}

@Composable
private fun ThumbnailStrip(photos: List<String>, onRemove: (String) -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier
            .horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm),
    ) {
        photos.forEach { path ->
            Box {
                AsyncImage(
                    model = File(path),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .size(64.dp)
                        .clip(RoundedCornerShape(10.dp)),
                )
                Surface(
                    onClick = { onRemove(path) },
                    shape = CircleShape,
                    color = Color(0xCC000000),
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(2.dp)
                        .size(20.dp),
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(Icons.Rounded.Close, contentDescription = "Remove", tint = Color.White, modifier = Modifier.size(14.dp))
                    }
                }
            }
        }
    }
}

private fun capture(context: Context, imageCapture: ImageCapture, onCaptured: (String) -> Unit) {
    val file = File(context.filesDir, "leaf_${System.currentTimeMillis()}.jpg")
    val output = ImageCapture.OutputFileOptions.Builder(file).build()
    imageCapture.takePicture(
        output,
        ContextCompat.getMainExecutor(context),
        object : ImageCapture.OnImageSavedCallback {
            override fun onImageSaved(results: ImageCapture.OutputFileResults) {
                onCaptured(file.absolutePath)
            }

            override fun onError(exception: ImageCaptureException) { /* ignored; user can retry */ }
        },
    )
}

/**
 * A quiet line above the viewfinder when the photo will NOT reach the model.
 * Renders nothing while availability is still resolving, and nothing when AI is
 * ready — the good case needs no announcement.
 */
@Composable
private fun AiNotice(
    availability: GeminiClient.AiAvailability?,
    onSignIn: () -> Unit,
) {
    val message = when (availability) {
        GeminiClient.AiAvailability.NEEDS_ACCOUNT -> stringResource(R.string.ai_needs_account)
        GeminiClient.AiAvailability.OFFLINE -> stringResource(R.string.ai_offline)
        // NOT_CONFIGURED is a build without a portal URL. A farmer cannot act on
        // that and it is not their problem, so it says nothing.
        else -> null
    } ?: return

    Surface(
        color = AppTheme.colors.surfaceMuted,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = AppTheme.dimens.md, vertical = AppTheme.dimens.sm),
        shape = RoundedCornerShape(AppTheme.dimens.sm),
    ) {
        Column(Modifier.padding(AppTheme.dimens.md)) {
            Text(
                message,
                style = MaterialTheme.typography.bodySmall,
                color = AppTheme.colors.textMuted,
            )
            if (availability == GeminiClient.AiAvailability.NEEDS_ACCOUNT) {
                Spacer(Modifier.height(AppTheme.dimens.sm))
                TextButton(onClick = onSignIn, contentPadding = PaddingValues(0.dp)) {
                    Text(stringResource(R.string.ai_sign_in))
                }
            }
        }
    }
}
