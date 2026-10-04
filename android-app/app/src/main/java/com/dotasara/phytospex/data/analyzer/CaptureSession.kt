package com.dotasara.phytospex.data.analyzer

import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.Spectrum
import javax.inject.Inject
import javax.inject.Singleton

/**
 * In-memory hand-off between a soil scan and the AI camera so the two can be
 * combined. After a scan, [ScanViewModel] stores the spectrum + crop here; the
 * camera can then offer "combine with your last soil scan". Session-scoped only.
 */
@Singleton
class CaptureSession @Inject constructor() {
    @Volatile var lastSpectrum: Spectrum? = null
    @Volatile var lastCrop: Crop = Crop.None
    @Volatile var lastDeviceSerial: String? = null
    @Volatile var lastPlot: String? = null
    /** The saved result of that scan, so a leaf photo can be added to it. */
    @Volatile var lastResultId: String? = null

    fun recordScan(spectrum: Spectrum, crop: Crop, deviceSerial: String?, plot: String?, resultId: String? = null) {
        lastSpectrum = spectrum
        lastCrop = crop
        lastDeviceSerial = deviceSerial
        lastPlot = plot
        lastResultId = resultId
    }
}
