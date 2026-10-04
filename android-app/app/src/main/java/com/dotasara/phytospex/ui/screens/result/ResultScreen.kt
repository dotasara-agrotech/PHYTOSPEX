package com.dotasara.phytospex.ui.screens.result

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Grass
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material.icons.rounded.Remove
import androidx.compose.material.icons.rounded.Science
import androidx.compose.material.icons.rounded.ShoppingCart
import androidx.compose.material.icons.rounded.WaterDrop
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.speech.tts.TextToSpeech
import androidx.compose.material.icons.rounded.RecordVoiceOver
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import java.io.File
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.dotasara.phytospex.R
import kotlin.math.roundToInt
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.dotasara.phytospex.data.analyzer.CropCalendar
import com.dotasara.phytospex.data.fleet.FleetBaseline
import com.dotasara.phytospex.domain.model.Crop
import com.dotasara.phytospex.domain.model.CropStage
import com.dotasara.phytospex.domain.model.FertilizerLineItem
import com.dotasara.phytospex.domain.model.FertilizerPlan
import com.dotasara.phytospex.domain.model.ParamLevel
import com.dotasara.phytospex.domain.model.Recommendation
import com.dotasara.phytospex.domain.model.RecommendationKind
import com.dotasara.phytospex.domain.model.SoilParameter
import com.dotasara.phytospex.domain.model.SoilResult
import com.dotasara.phytospex.ui.components.InfoPill
import com.dotasara.phytospex.ui.components.PhytoCard
import com.dotasara.phytospex.ui.components.PrimaryButton
import com.dotasara.phytospex.ui.components.ScreenScaffold
import com.dotasara.phytospex.ui.components.SectionHeader
import com.dotasara.phytospex.ui.components.SpectrumChart
import com.dotasara.phytospex.ui.components.Status
import com.dotasara.phytospex.ui.components.StatusChip
import com.dotasara.phytospex.ui.components.ThinDivider
import com.dotasara.phytospex.presentation.ResultViewModel
import com.dotasara.phytospex.ui.navigation.AppNavigator
import com.dotasara.phytospex.util.cropNameRes
import com.dotasara.phytospex.ui.theme.AppTheme

@Composable
fun ResultScreen(
    nav: AppNavigator,
    resultId: String,
    vm: ResultViewModel = hiltViewModel(),
) {
    androidx.compose.runtime.LaunchedEffect(resultId) { vm.load(resultId) }
    val ui by vm.ui.collectAsStateWithLifecycle()
    val context = androidx.compose.ui.platform.LocalContext.current
    val tts = rememberTts()

    ScreenScaffold(
        title = stringResource(R.string.result_title),
        onBack = nav::toHome,
        actions = {
            val r = ui.result
            if (r != null) {
                IconButton(onClick = { tts?.speak(resultSpeech(r, context), TextToSpeech.QUEUE_FLUSH, null, "phytospex") }) {
                    Icon(Icons.Rounded.RecordVoiceOver, contentDescription = stringResource(R.string.cd_read_aloud), tint = MaterialTheme.colorScheme.onBackground)
                }
                ShareMenu(
                    onPdf = { vm.exportPdf { f -> shareFile(context, f, "application/pdf") } },
                    onShc = { vm.exportSoilHealthCard { f -> shareFile(context, f, "application/pdf") } },
                    onCsv = { vm.exportCsv { f -> shareFile(context, f, "text/csv") } },
                    onSms = { vm.smsSummary()?.let { sendSms(context, it) } },
                )
            }
        },
        bottomBar = { PrimaryButton(stringResource(R.string.action_done), onClick = nav::toHome) },
    ) {
        val result = ui.result
        when {
            ui.loading -> Spacer(Modifier.height(AppTheme.dimens.xxl))
            result == null -> Text(
                stringResource(R.string.result_not_found),
                style = MaterialTheme.typography.bodyLarge,
                color = AppTheme.colors.textMuted,
                modifier = Modifier.padding(top = AppTheme.dimens.xxl),
            )
            else -> ResultContent(
                result = result,
                baseline = ui.baseline,
                plan = ui.plan,
                areaAcres = ui.areaAcres,
                onArea = vm::setArea,
                stage = ui.stage,
                onStage = vm::setStage,
                dxActions = DiagnosisActions(
                    onLeafPhoto = { vm.prepareLeafPhoto(); nav.toCamera() },
                    onRescan = nav::toScan,
                    onPattern = vm::answerYellowPattern,
                ),
            )
        }
    }
}

@Composable
private fun rememberTts(): TextToSpeech? {
    val context = androidx.compose.ui.platform.LocalContext.current
    var tts by remember { mutableStateOf<TextToSpeech?>(null) }
    androidx.compose.runtime.DisposableEffect(Unit) {
        var engine: TextToSpeech? = null
        engine = TextToSpeech(context) { status ->
            if (status == TextToSpeech.SUCCESS) engine?.language = java.util.Locale.getDefault()
        }
        tts = engine
        onDispose { engine?.stop(); engine?.shutdown() }
    }
    return tts
}

private fun resultSpeech(r: SoilResult, ctx: Context): String = buildString {
    append(ctx.getString(R.string.speech_score, r.score)); append(" ")
    // headline is already localized (generated in the app language)
    append(r.headline); append(". ")
    r.recommendations.firstOrNull()?.let { top ->
        val suggestion = top.title + (top.dose?.let { ", $it" } ?: "")
        append(ctx.getString(R.string.speech_top, suggestion))
    }
}

@Composable
private fun ShareMenu(onPdf: () -> Unit, onShc: () -> Unit, onCsv: () -> Unit, onSms: () -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    IconButton(onClick = { expanded = true }) {
        Icon(Icons.Rounded.Share, contentDescription = stringResource(R.string.cd_share), tint = MaterialTheme.colorScheme.onBackground)
    }
    DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
        DropdownMenuItem(text = { Text(stringResource(R.string.share_shc)) }, onClick = { expanded = false; onShc() })
        DropdownMenuItem(text = { Text(stringResource(R.string.share_full)) }, onClick = { expanded = false; onPdf() })
        DropdownMenuItem(text = { Text(stringResource(R.string.share_sms)) }, onClick = { expanded = false; onSms() })
        DropdownMenuItem(text = { Text(stringResource(R.string.share_csv)) }, onClick = { expanded = false; onCsv() })
    }
}

private fun shareFile(context: Context, file: File, mime: String) {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = mime
        putExtra(Intent.EXTRA_STREAM, uri)
        putExtra(Intent.EXTRA_SUBJECT, "PHYTOSPEX soil report")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(Intent.createChooser(intent, context.getString(R.string.share_chooser)))
}

private fun sendSms(context: Context, body: String) {
    // ACTION_SENDTO + smsto: opens the user's SMS app pre-filled — no SEND_SMS
    // permission; the user picks the recipient and taps send.
    val intent = Intent(Intent.ACTION_SENDTO).apply {
        data = Uri.parse("smsto:")
        putExtra("sms_body", body)
    }
    runCatching { context.startActivity(intent) }
}

@Composable
private fun ResultContent(
    result: SoilResult,
    baseline: FleetBaseline?,
    plan: FertilizerPlan?,
    areaAcres: Double,
    onArea: (Double) -> Unit,
    stage: CropStage?,
    onStage: (CropStage?) -> Unit,
    dxActions: DiagnosisActions,
) {
    Spacer(Modifier.height(AppTheme.dimens.sm))
    ScoreHeader(result.score, result.headline)

    result.diagnosis?.let { DiagnosisSection(it, result.yellowPattern, dxActions) }

    if (result.parameters.isNotEmpty()) {
        SectionHeader(stringResource(R.string.sec_soil_readings))
        PhytoCard {
            Column {
                result.parameters.forEachIndexed { i, p ->
                    if (i > 0) ThinDivider()
                    ParameterRow(p)
                }
                result.repeatability?.let { RepeatabilityLine(it) }
            }
        }
    }

    if (result.leafFindings.isNotEmpty()) {
        SectionHeader(stringResource(R.string.sec_leaf_check))
        PhytoCard {
            Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.xs)) {
                result.leafFindings.forEach {
                    Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)
                }
            }
        }
    }

    SectionHeader(stringResource(R.string.sec_recommendations))
    Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.cardGap)) {
        result.recommendations.forEach { RecommendationCard(it) }
    }

    if (plan != null && plan.hasItems) {
        SectionHeader(stringResource(R.string.sec_fert_plan))
        FertilizerPlanCard(plan, areaAcres, onArea)
    }

    SectionHeader(stringResource(R.string.sec_crop_calendar))
    CropCalendarCard(result.crop, stage, onStage)

    result.spectrum?.let { spec ->
        SectionHeader(stringResource(R.string.sec_spectrum))
        PhytoCard {
            SpectrumChart(points = spec.channels.map { it.nm to it.reflectance })
        }
    }

    baseline?.let { RegionalBaselineCard(it) }

    if (result.parameters.isNotEmpty()) {
        SectionHeader(stringResource(R.string.sec_how_to_read))
        PhytoCard {
            Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
                Text(
                    stringResource(R.string.howto_body1),
                    style = MaterialTheme.typography.bodyMedium,
                    color = AppTheme.colors.textMuted,
                )
                Text(
                    stringResource(R.string.howto_body2),
                    style = MaterialTheme.typography.bodyMedium,
                    color = AppTheme.colors.textMuted,
                )
            }
        }
    }

    Spacer(Modifier.height(AppTheme.dimens.md))
    Text(
        text = stringResource(R.string.result_disclaimer, stringResource(cropNameRes(result.crop))) +
            (result.deviceSerial?.let { "  ·  $it" } ?: ""),
        style = MaterialTheme.typography.labelSmall,
        color = AppTheme.colors.textMuted,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )
    Spacer(Modifier.height(AppTheme.dimens.lg))
}

@Composable
private fun ScoreHeader(score: Int, headline: String) {
    val c = scoreColor(score)
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(contentAlignment = Alignment.Center, modifier = Modifier.size(120.dp)) {
            CircularProgressIndicator(
                progress = { score / 100f },
                modifier = Modifier.size(120.dp),
                strokeWidth = 8.dp,
                color = c,
                trackColor = AppTheme.colors.surfaceMuted,
            )
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text("$score", style = MaterialTheme.typography.displayMedium, color = MaterialTheme.colorScheme.onBackground)
                Text(stringResource(R.string.score_of_100), style = MaterialTheme.typography.labelSmall, color = AppTheme.colors.textMuted)
            }
        }
        Spacer(Modifier.height(AppTheme.dimens.md))
        Text(headline, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onBackground, textAlign = TextAlign.Center)
    }
}

@Composable
private fun ParameterRow(p: SoilParameter) {
    Column(Modifier.padding(vertical = AppTheme.dimens.sm)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Text(
                stringResource(paramNameRes(p.key)),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
            )
            Column(horizontalAlignment = Alignment.End) {
                Text(valueText(p), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
                bandText(p)?.let {
                    Text(it, style = MaterialTheme.typography.labelSmall, color = AppTheme.colors.textMuted)
                }
            }
            Spacer(Modifier.size(AppTheme.dimens.sm))
            StatusChip(levelWord(p.level), p.level.toStatus())
        }
        Text(
            p.note,
            style = MaterialTheme.typography.bodyMedium,
            color = AppTheme.colors.textMuted,
            modifier = Modifier.padding(top = AppTheme.dimens.xs),
        )
    }
}

@Composable
private fun RecommendationCard(r: Recommendation) {
    val accent = kindColor(r.kind)
    PhytoCard {
        Row {
            Surface(shape = CircleShape, color = accent.copy(alpha = 0.14f), modifier = Modifier.size(40.dp)) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(kindIcon(r.kind), contentDescription = null, tint = accent, modifier = Modifier.size(22.dp))
                }
            }
            Column(Modifier.weight(1f).padding(start = AppTheme.dimens.lg)) {
                Text(r.title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface)
                if (r.dose != null) {
                    Text(r.dose, style = MaterialTheme.typography.bodyMedium, color = accent)
                }
                Spacer(Modifier.height(AppTheme.dimens.xs))
                Text(r.reason, style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted)
            }
        }
    }
}

@Composable
private fun FertilizerPlanCard(plan: FertilizerPlan, areaAcres: Double, onArea: (Double) -> Unit) {
    PhytoCard {
        Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
            // Plot-area stepper — the whole plan scales with this.
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Icon(
                    Icons.Rounded.ShoppingCart,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(20.dp),
                )
                Text(
                    stringResource(R.string.fert_plot_area),
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.weight(1f).padding(start = AppTheme.dimens.sm),
                )
                IconButton(onClick = { onArea(areaAcres - 0.5) }, enabled = areaAcres > 0.5) {
                    Icon(Icons.Rounded.Remove, contentDescription = stringResource(R.string.fert_area_smaller), tint = MaterialTheme.colorScheme.onSurface)
                }
                Text(
                    areaText(areaAcres),
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                IconButton(onClick = { onArea(areaAcres + 0.5) }) {
                    Icon(Icons.Rounded.Add, contentDescription = stringResource(R.string.fert_area_larger), tint = MaterialTheme.colorScheme.onSurface)
                }
            }
            ThinDivider()
            plan.items.forEach { FertilizerLineRow(it) }
            ThinDivider()
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(R.string.fert_total),
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    rupees(plan.totalCostRupees),
                    style = MaterialTheme.typography.titleLarge,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
            Text(stringResource(R.string.fert_price_note), style = MaterialTheme.typography.labelSmall, color = AppTheme.colors.textMuted)
        }
    }
}

@Composable
private fun FertilizerLineRow(item: FertilizerLineItem) {
    // Resolve resource-backed pieces before buildString (a non-composable lambda).
    val total = qty(item.totalKg, item.bulk)
    val rate = stringResource(R.string.fert_rate, qty(item.perAcreKg, item.bulk))
    val bagsText = if (!item.bulk) stringResource(R.string.fert_bags, bags1(item.bags), item.bagKg.toInt()) else null
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f)) {
            Text(stringResource(item.productRes), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
            Text(
                buildString {
                    append(total)
                    if (bagsText != null) append("  ·  $bagsText")
                    append("  ·  $rate")
                },
                style = MaterialTheme.typography.bodyMedium,
                color = AppTheme.colors.textMuted,
            )
            Text(stringResource(item.nutrientRes), style = MaterialTheme.typography.labelSmall, color = AppTheme.colors.textMuted)
        }
        Text(
            rupees(item.costRupees),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(start = AppTheme.dimens.sm),
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CropCalendarCard(crop: Crop, stage: CropStage?, onStage: (CropStage?) -> Unit) {
    val stages = CropCalendar.stages(crop)
    PhytoCard {
        Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    Icons.Rounded.CalendarMonth,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(20.dp),
                )
                Text(
                    stagePrompt(crop),
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(start = AppTheme.dimens.sm),
                )
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(AppTheme.dimens.sm)) {
                stages.forEach { info ->
                    FilterChip(
                        selected = stage == info.stage,
                        onClick = { onStage(if (stage == info.stage) null else info.stage) },
                        label = { Text(stringResource(info.nameRes)) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.18f),
                            selectedLabelColor = MaterialTheme.colorScheme.onBackground,
                        ),
                    )
                }
            }

            val sel = stage?.let { CropCalendar.info(crop, it) }
            if (sel != null) {
                ThinDivider()
                Text(
                    "${stringResource(sel.nameRes)}  ·  ${stringResource(sel.windowRes)}",
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Text(stringResource(sel.summaryRes), style = MaterialTheme.typography.bodyMedium, color = AppTheme.colors.textMuted)
                Spacer(Modifier.height(AppTheme.dimens.xs))
                stringArrayResource(sel.actionsRes).forEach { a ->
                    Row(verticalAlignment = Alignment.Top) {
                        Text("•  ", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary)
                        Text(a, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)
                    }
                }
            } else {
                Text(
                    stringResource(R.string.stage_hint),
                    style = MaterialTheme.typography.bodyMedium,
                    color = AppTheme.colors.textMuted,
                )
            }
            Text(
                stringResource(R.string.stage_disclaimer),
                style = MaterialTheme.typography.labelSmall,
                color = AppTheme.colors.textMuted,
            )
        }
    }
}

@Composable
private fun stagePrompt(crop: Crop): String =
    if (crop == Crop.None) stringResource(R.string.stage_prompt_generic)
    else stringResource(R.string.stage_prompt, stringResource(cropNameRes(crop)))

@Composable
private fun RegionalBaselineCard(b: FleetBaseline) {
    SectionHeader(stringResource(R.string.sec_typical_soil))
    PhytoCard {
        Column(verticalArrangement = Arrangement.spacedBy(AppTheme.dimens.xs)) {
            Text(
                b.note.ifBlank { pluralStringResource(R.plurals.baseline_ref, b.samples, b.samples) },
                style = MaterialTheme.typography.bodyMedium,
                color = AppTheme.colors.textMuted,
            )
            Spacer(Modifier.height(AppTheme.dimens.xs))
            b.parameters.forEach { p ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        baselineDisplay(p.key),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        "${num(p.mean)} ${p.unit}".trim() + "  ·  ${num(p.p10)}–${num(p.p90)}",
                        style = MaterialTheme.typography.bodyMedium,
                        color = AppTheme.colors.textMuted,
                    )
                }
            }
        }
    }
}

@Composable
private fun baselineDisplay(key: String): String {
    val pk = SoilParameter.ParamKey.entries.find { it.name == key }
    return if (pk != null) stringResource(paramNameRes(pk)) else key
}

private fun paramNameRes(key: SoilParameter.ParamKey): Int = when (key) {
    SoilParameter.ParamKey.OrganicCarbon -> R.string.param_name_organic_carbon
    SoilParameter.ParamKey.Moisture -> R.string.param_name_moisture
    SoilParameter.ParamKey.Clay -> R.string.param_name_clay
    SoilParameter.ParamKey.OrganicMatter -> R.string.param_name_organic_matter
    SoilParameter.ParamKey.Cec -> R.string.param_name_cec
    SoilParameter.ParamKey.Nitrogen -> R.string.param_name_nitrogen
    SoilParameter.ParamKey.Ph -> R.string.param_name_ph
    SoilParameter.ParamKey.Salinity -> R.string.param_name_salinity
    SoilParameter.ParamKey.Phosphorus -> R.string.param_name_phosphorus
    SoilParameter.ParamKey.Potassium -> R.string.param_name_potassium
}

// --- helpers ---

private fun valueText(p: SoilParameter): String {
    val v = num(p.value)
    return if (p.unit.isBlank()) v else "$v ${p.unit}"
}

private fun bandText(p: SoilParameter): String? {
    val lo = p.bandLow ?: return null
    val hi = p.bandHigh ?: return null
    return "${num(lo)}–${num(hi)}"
}

private fun num(v: Float): String =
    if (v >= 100f) v.roundToInt().toString() else "%.1f".format(v)

// --- fertilizer plan formatting ---

private fun rupees(v: Double): String = "₹%,d".format(kotlin.math.round(v).toLong())

@Composable
private fun areaText(acres: Double): String {
    val n = if (acres == acres.toLong().toDouble()) acres.toLong().toString() else "%.1f".format(acres)
    return pluralStringResource(R.plurals.unit_acre, if (acres == 1.0) 1 else 2, n)
}

/** kg for chemical fertilizers; tonnes for bulk organics (or anything ≥ 1 t). */
@Composable
private fun qty(kg: Double, bulk: Boolean): String = when {
    bulk || kg >= 1000.0 -> stringResource(R.string.unit_tonnes, "%.1f".format(kg / 1000.0))
    kg >= 100.0 -> stringResource(R.string.unit_kg, kg.roundToInt().toString())
    else -> stringResource(R.string.unit_kg, "%.1f".format(kg))
}

private fun bags1(bags: Double): String = "%.1f".format(bags)

@Composable
private fun levelWord(level: ParamLevel): String = when (level) {
    ParamLevel.Low -> stringResource(R.string.status_low)
    ParamLevel.Marginal -> stringResource(R.string.status_fair)
    ParamLevel.Optimal -> stringResource(R.string.status_good)
    ParamLevel.High -> stringResource(R.string.status_high)
    ParamLevel.Unknown -> "—"
}

private fun ParamLevel.toStatus(): Status = when (this) {
    ParamLevel.Optimal -> Status.Good
    ParamLevel.Marginal -> Status.Low
    ParamLevel.Low -> Status.Bad
    ParamLevel.High -> Status.Low
    ParamLevel.Unknown -> Status.Neutral
}

@Composable
private fun scoreColor(score: Int): Color = when {
    score >= 70 -> AppTheme.colors.statusGood
    score >= 50 -> AppTheme.colors.statusLow
    else -> AppTheme.colors.statusBad
}

@Composable
private fun kindColor(kind: RecommendationKind): Color = when (kind) {
    RecommendationKind.Fertilizer -> MaterialTheme.colorScheme.primary
    RecommendationKind.Amendment -> MaterialTheme.colorScheme.secondary
    RecommendationKind.Irrigation -> AppTheme.colors.info
    RecommendationKind.Practice -> AppTheme.colors.textMuted
}

private fun kindIcon(kind: RecommendationKind): ImageVector = when (kind) {
    RecommendationKind.Fertilizer -> Icons.Rounded.Science
    RecommendationKind.Amendment -> Icons.Rounded.Grass
    RecommendationKind.Irrigation -> Icons.Rounded.WaterDrop
    RecommendationKind.Practice -> Icons.Rounded.Lightbulb
}
