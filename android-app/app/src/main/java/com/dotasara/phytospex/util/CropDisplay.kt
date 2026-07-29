package com.dotasara.phytospex.util

import androidx.annotation.StringRes
import com.dotasara.phytospex.R
import com.dotasara.phytospex.domain.model.Crop

/** App-language display name resource for a crop (chips, prompts, labels, disclaimers). */
@StringRes
fun cropNameRes(crop: Crop): Int = when (crop) {
    Crop.None -> R.string.crop_name_general
    Crop.Wheat -> R.string.crop_name_wheat
    Crop.Rice -> R.string.crop_name_rice
    Crop.Maize -> R.string.crop_name_maize
    Crop.Cotton -> R.string.crop_name_cotton
    Crop.Sugarcane -> R.string.crop_name_sugarcane
    Crop.Vegetables -> R.string.crop_name_vegetables
    Crop.Pulses -> R.string.crop_name_pulses
}
