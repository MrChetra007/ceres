<template>
  <div id="field-detail" class="panel detail-panel">
    <div class="detail-header">
      <div class="detail-heading">
        <p class="detail-title">{{ title }}</p>
        <p class="detail-subtitle mono">{{ state.chartSubtitle }}</p>
      </div>
      <div class="detail-header-actions">
        <button
          type="button"
          class="icon-btn"
          :disabled="exportingField"
          :title="t('export.field_json')"
          :aria-label="t('export.field_json')"
          @click="exportFieldJson"
        >
          <i :class="exportingField ? 'ti ti-loader-2 ti-spin' : 'ti ti-file-download'"></i>
        </button>
        <button class="close-btn" @click="onClose">&times;</button>
      </div>
    </div>

    <template v-if="isField">
      <!-- AIM — composite health score card (light "readable outdoors" surface
           on the dark panel, per the chosen hybrid design). Score + one plain
           verdict first; component chips and any index disagreement below. -->
      <div v-if="!harvestedForView && (aimLoading || (aim && !aimSuppressed && !aim.noData))" class="detail-section aim-card">
        <div class="aim-card-head">
          <span class="aim-card-title">{{ t('aim.heading') }}</span>
          <span v-if="aimLoading" class="aim-loading">{{ t('aim.loading') }}</span>
        </div>
        <div v-if="aim && !aimLoading" class="aim-card-body">
          <div class="aim-topline">
            <div class="aim-score" :class="'aim-' + aim.label">{{ aim.score }}<span class="aim-score-of">/100</span></div>
            <p class="aim-phrase" :class="'aim-' + aim.label">{{ aimPhrase }}</p>
          </div>
          <p v-if="aim.primaryIndex !== 'ndvi'" class="aim-reason">
            <i class="ti ti-info-circle"></i>{{ aimReasonText }}
          </p>
          <div v-if="aim.discrepancy" class="aim-disc" role="alert">
            <i class="ti ti-alert-triangle"></i><span>{{ aimDiscText }}</span>
          </div>
          <button
            v-if="aim"
            class="aim-details-toggle"
            :aria-expanded="aimDetailsOpen"
            @click="aimDetailsOpen = !aimDetailsOpen"
          >
            <span>{{ aimDetailsOpen ? t('aim.hide_details') : t('aim.show_details') }}</span>
            <i class="ti" :class="aimDetailsOpen ? 'ti-chevron-up' : 'ti-chevron-down'"></i>
          </button>
          <!-- Details: how the score combines + a consistent per-index legend
               for each component (learned once, reused across all indices). -->
          <div v-if="aimDetailsOpen" class="aim-details">
            <div class="aim-components">
              <span class="aim-components-label">{{ t('aim.components') }}</span>
              <span
                v-for="chip in aimChips"
                :key="chip.name"
                class="aim-chip"
                :title="chip.raw != null ? INDICES[chip.name].name + ' · raw ' + chip.raw.toFixed(2) : INDICES[chip.name].name"
              >
                {{ INDICES[chip.name].name }} {{ Math.round(chip.norm * 100) }}%
              </span>
            </div>
            <IndexLegend
              v-for="chip in aimChips"
              :key="'lg-' + chip.name"
              :index="chip.name"
              :value="chip.raw"
            />
          </div>
        </div>
      </div>
      <div v-else-if="!harvestedForView && aim && (aim.noData || aimSuppressed)" class="detail-section aim-card aim-card--nodata">
        <p class="aim-nodata">{{ t('aim.no_data') }}</p>
      </div>

      <div class="detail-section hero-card">
        <div class="hero-main">
          <div class="hero-value mono" :class="statusTone">{{ heroValue }}</div>
          <span class="status-badge" :class="statusTone">{{ statusText }}</span>
        </div>
        <div class="hero-sub mono">{{ stageText }}</div>
        <p class="hero-image-meta mono">{{ imageMetaText }}</p>
        <p v-if="radarSceneNote" class="hero-stale-note radar-scene-note">
          <i class="ti ti-satellite"></i>
          <span>{{ radarSceneNote }}</span>
        </p>
        <p v-else-if="obsFallbackNote" class="hero-stale-note obs-fallback-note">
          <i class="ti ti-info-circle"></i>
          <span>{{ obsFallbackNote }}</span>
        </p>
        <p v-else-if="showHeroStaleNote" class="hero-stale-note">{{ heroLastClearNote }}</p>
        <div v-if="!harvestedForView" class="hero-bench">
          <span class="bench-dot"></span> {{ t('field.aoi_benchmark') }}
          <b class="mono">{{ benchmarkText }}</b>
        </div>
        <ConfidenceBadge v-if="conf && conf.tier && !harvestedForView" :tier="conf.tier" :reason="conf.reason" showReason class="detail-conf" />
      </div>

      <div v-if="radarMapNote" class="detail-section radar-map-note">
        <p class="radar-map-note-text">{{ t('field.radar_map_note') }}</p>
      </div>

      <!-- Growth stage is planting-date based, not band-derived, so it stays
           identical across the NDVI/NDWI/LSWI/RVI tabs. The "day since planting"
           is anchored to the NDVI (Sentinel-2) observation series — never the
           RVI (Sentinel-1) series, which has a different revisit cadence. -->
      <div v-if="!harvestedForView" class="detail-section stage-card">
        <p class="detail-card-label">{{ t('field.growth_stage') }}</p>
        <p class="stage-name">{{ stageName }}</p>
        <p class="stage-days mono">{{ stageDaysText }}</p>
      </div>

      <!-- Crop timeline: whole-season view (planting → harvest) with the crop's
           growth-stage segments and a marker for the date being viewed. Uses the
           real harvest date when set, else the catalogue's typical duration.
           Timing context only — it never changes the decision tier. -->
      <div v-if="cropTimeline" class="detail-section timeline-card">
        <div class="season-head">
          <p class="detail-card-label">{{ t('timeline.heading') }}</p>
          <span class="season-window">{{ cropTimelineDuration }}</span>
        </div>
        <div class="timeline-track" role="img" :aria-label="t('timeline.heading')">
          <span
            v-for="(seg, i) in cropTimeline.segments"
            :key="'tl-' + i"
            class="timeline-seg"
            :class="{ on: timelineActiveIndex === i }"
            :style="{ width: seg.pct + '%' }"
            :title="timelineSegTitle(seg)"
          ></span>
          <span
            class="timeline-marker"
            :style="{ left: cropTimeline.markerPct + '%' }"
            :title="t('timeline.viewing')"
          ></span>
        </div>
        <div class="timeline-scale">
          <span class="timeline-end">
            <i class="ti ti-plant-2"></i>{{ t('calendar.planting') }} · {{ cropTimelinePlantingLabel }}
          </span>
          <span class="timeline-end">
            {{ cropTimelineHarvestLabel }} ·
            {{ cropTimeline.harvestDate ? t('calendar.harvest') : t('timeline.harvest_expected') }}
          </span>
        </div>
        <p class="timeline-caption"><span class="timeline-dot"></span>{{ cropTimelineCaption }}</p>
        <p class="season-disclaimer">{{ t('calendar.disclaimer') }}</p>
      </div>

      <!-- Seasonal timing nudge (Phase 3): stage-timed guidance that does not
           change the action tier — e.g. top-dressing window or pre-harvest drain. -->
      <div v-if="season && !harvestedForView" class="detail-section season-card">
        <div class="season-head">
          <p class="detail-card-label">{{ t('season.heading') }}</p>
          <span class="season-window">{{ t(season.windowKey) }}</span>
        </div>
        <p class="season-tip">{{ t(season.tipKey) }}</p>
        <p v-if="season.phase === 'maturity'" class="season-disclaimer">{{ t('season.timing_only') }}</p>
      </div>

      <!-- Crop calendar (national reference): planting/harvest windows +
           typical duration. Broad context only — never overrides the decision. -->
      <div v-if="cropCalendar && !harvestedForView" class="detail-section calendar-card">
        <div class="season-head">
          <p class="detail-card-label">{{ t('calendar.heading') }}</p>
          <span class="season-window">{{ cropCalendarName }}</span>
        </div>
        <div class="calendar-grid">
          <div class="calendar-row">
            <span>{{ t('calendar.planting') }}</span>
            <b>{{ cropCalendarPlanting || t('calendar.unknown') }}</b>
          </div>
          <div class="calendar-row">
            <span>{{ t('calendar.harvest') }}</span>
            <b>{{ cropCalendarHarvest || t('calendar.unknown') }}</b>
          </div>
          <div v-if="cropCalendarDuration" class="calendar-row">
            <span>{{ t('calendar.duration') }}</span>
            <b>{{ cropCalendarDuration }}</b>
          </div>
          <div class="calendar-row">
            <span>{{ t('calendar.confidence') }}</span>
            <b>{{ t(confidenceKey(cropCalendar)) }}</b>
          </div>
        </div>
        <p v-if="cropCalendarWindow" class="calendar-status" :class="cropCalendarWindow.tone">
          {{ cropCalendarWindow.text }}
        </p>
        <p class="season-disclaimer">{{ t('calendar.disclaimer') }}</p>
      </div>

      <!-- Decision card (Phase 1): one deterministic "what to do" — tier,
           action window, next steps and what to verify. Built by the shared
           decision engine so the UI and Telegram always agree. -->
      <div
        v-if="isField && state.currentIndex === 'ndvi' && decisionLocalized && !harvestedForView"
        class="detail-section decision-card"
        :class="'decision-' + decisionLocalized.tier"
      >
        <div class="decision-head">
          <p class="detail-card-label">{{ t('decision.heading') }}</p>
          <span class="decision-tier" :class="'tier-' + decisionLocalized.tier">
            <i class="ti" :class="decisionIcon"></i>{{ t('decision.tier_' + decisionLocalized.tier) }}
          </span>
        </div>

        <p class="decision-headline">{{ decisionLocalized.headlineText }}</p>

        <p class="decision-window">
          <i class="ti ti-clock"></i>
          {{ t('decision.window_label', { window: t('decision.window_' + decisionLocalized.timeWindow) }) }}
        </p>

        <div v-if="decisionLocalized.actionTexts.length" class="decision-block">
          <p class="decision-block-title">{{ t('decision.actions') }}</p>
          <ul class="decision-list">
            <li v-for="(a, i) in decisionLocalized.actionTexts" :key="'a' + i">
              <i class="ti ti-arrow-right"></i><span>{{ a }}</span>
            </li>
          </ul>
        </div>

        <button
          class="decision-details-toggle"
          :aria-expanded="decisionDetailsOpen"
          @click="decisionDetailsOpen = !decisionDetailsOpen"
        >
          <span>{{ decisionDetailsOpen ? t('aim.hide_details') : t('aim.show_details') }}</span>
          <i class="ti" :class="decisionDetailsOpen ? 'ti-chevron-up' : 'ti-chevron-down'"></i>
        </button>

        <div v-if="decisionDetailsOpen" class="decision-details">
          <div v-if="decisionLocalized.verifyTexts.length" class="decision-block">
            <p class="decision-block-title">{{ t('decision.verify') }}</p>
            <ul class="decision-list decision-check">
              <li v-for="(v, i) in decisionLocalized.verifyTexts" :key="'v' + i">
                <i class="ti ti-eye"></i><span>{{ v }}</span>
              </li>
            </ul>
          </div>
          <div v-if="decisionLocalized.hypothesisTexts.length" class="decision-block">
            <p class="decision-block-title">{{ t('decision.likely') }}</p>
            <p class="decision-hyps">{{ decisionLocalized.hypothesisTexts.join(' · ') }}</p>
          </div>
          <p class="decision-reason">
            <b>{{ t('decision.why') }}:</b> {{ decisionLocalized.reasonText }}
          </p>
        </div>

        <div class="decision-foot">
          <span
            v-if="decisionLocalized.confidenceTier"
            class="decision-conf"
            :class="'conf-' + decisionLocalized.confidenceTier"
          >
            {{ t('decision.conf_' + decisionLocalized.confidenceTier) }}
          </span>
          <span v-if="decisionLocalized.dataAgeDays != null" class="decision-age">
            {{ t('decision.data_age', { days: decisionLocalized.dataAgeDays }) }}
          </span>
        </div>
        <p class="decision-note">{{ t('decision.disclaimer') }}</p>

        <div class="decision-actions">
          <button class="da-btn" :disabled="actionBusy" @click="logDecisionAction('done')">
            <i class="ti ti-check"></i>{{ t('decision.done') }}
          </button>
          <button class="da-btn" :disabled="actionBusy" @click="logDecisionAction('snoozed')">
            <i class="ti ti-clock-pause"></i>{{ t('decision.snooze') }}
          </button>
          <button class="da-btn" :disabled="actionBusy" @click="logDecisionAction('dismissed')">
            <i class="ti ti-x"></i>{{ t('decision.dismiss') }}
          </button>
        </div>

        <div class="decision-feedback">
          <template v-if="ratingOpen">
            <input
              v-model="ratingReason"
              class="decision-rating-input"
              :placeholder="t('decision.rating_reason_placeholder')"
              maxlength="200"
            />
            <button class="da-btn" :disabled="actionBusy" @click="sendRating(false)">
              {{ t('decision.send_feedback') }}
            </button>
            <button class="da-btn ghost" @click="ratingOpen = false">{{ t('common.cancel') }}</button>
          </template>
          <template v-else>
            <span class="decision-helpful-q">{{ t('decision.helpful_q') }}</span>
            <button class="da-icon-btn" :disabled="actionBusy" :title="t('decision.helpful')" @click="sendRating(true)">
              <i class="ti ti-thumb-up"></i>
            </button>
            <button class="da-icon-btn" :disabled="actionBusy" :title="t('decision.not_helpful')" @click="openRatingReason">
              <i class="ti ti-thumb-down"></i>
            </button>
          </template>
        </div>
        <p v-if="latestAction && latestAction.status === 'snoozed' && latestAction.snooze_until" class="decision-ack">
          {{ t('decision.snoozed_until', { date: formatDate(latestAction.snooze_until.slice(0, 10), state.preferredLanguage) }) }}
        </p>
      </div>

      <!-- Stress Alert is a NDVI-only health signal (no NDWI/LSWI thresholds
           exist yet) — hide the card on non-NDVI tabs instead of showing stale
           NDVI text. -->
      <div v-if="isField && state.currentIndex === 'ndvi' && !harvestedForView" class="detail-section stress-card" :class="stressTone">
        <p class="detail-card-label">{{ t('field.stress_alert') }}</p>
        <p class="stress-msg">{{ stressMsg }}</p>
      </div>

      <div class="detail-section ai-card">
        <button
          class="ai-consult-btn"
          :class="{ locked: aiLocked }"
          :title="aiLocked ? t('subs.ai_unlock_tip') : ''"
          :disabled="consultingAi || noSceneData"
          @click="aiLocked ? store.showPaywall('ai') : consultAi()"
        >
          <span v-if="consultingAi" class="ai-spinner"></span>
          <i v-else :class="aiLocked ? 'ti ti-lock' : 'ti ti-sparkles'"></i>
          {{ aiLocked ? t('subs.limit_ai') : (consultingAi ? t('field.consulting_ai') : t('field.consult_ai')) }}
        </button>
        <p v-if="aiLocked" class="ai-note ai-locked-note">
          {{ t('subs.ai_not_in_plan') }}
          <button class="ai-unlock-link" @click="store.showPaywall('ai')">{{ t('subs.upgrade') }}</button>
        </p>
        <p v-else-if="noSceneData" class="ai-note no-scene-note">{{ t('field.no_scene_note') }}</p>
        <div v-if="aiExplanation" class="ai-answer">
          <p class="detail-card-label">{{ t('field.ai_agronomist') }}</p>
          <p class="ai-text">{{ aiExplanation }}</p>
          <p v-if="aiTruncated" class="ai-note ai-truncated">{{ t('field.ai_truncated') }}</p>
          <p class="ai-note">{{ t('field.ai_generated') }}</p>
        </div>
      </div>
    </template>

    <!-- Rainfall-watch stress note is built from the NDVI trend (checkStress only
           ever populates state.stressAlert for the ndvi index) — gate it so it
           never renders NDVI wording on the NDWI/LSWI tabs. -->
    <div v-if="state.stressAlert && state.currentIndex === 'ndvi' && !harvestedForView" class="detail-section stress-card alert-msg">
      <p class="detail-card-label">{{ t('field.rainfall_watch') }}</p>
      <p class="stress-msg">{{ state.stressAlert }}</p>
    </div>

    <div class="detail-section chart-card">
      <div class="chart-card-header">
        <span class="chart-card-title">{{ title }}</span>
        <button class="icon-btn" :title="t('field.enlarge_chart')" @click="state.chartModalVisible = true"><i class="ti ti-arrows-maximize"></i></button>
      </div>
      <div class="chart-canvas-wrap">
        <canvas id="trend-chart" ref="chartCanvas"></canvas>
      </div>
    </div>

    <div class="detail-section rain-card">
      <p class="detail-card-label">{{ t('field.rainfall') }} <span class="mono">({{ t('field.days_21') }})</span></p>
      <p class="rain-value mono" :class="{ 'rain-unavailable': state.rainfallStatus === 'unavailable' }">{{ rainText }}</p>
    </div>

    <div class="detail-section forecast-card">
      <p class="detail-card-label">{{ t('field.forecast') }} <span class="mono">({{ t('field.forecast_days') }})</span></p>
      <div v-if="wxLoading" class="forecast-note">{{ t('field.loading') }}</div>
      <div v-else-if="wxError" class="forecast-note">{{ t('field.forecast_unavailable') }}</div>
      <template v-else-if="wxDays.length">
        <div class="forecast-grid">
          <div v-for="d in wxDays" :key="d.date" class="forecast-day">
            <span class="forecast-day-label">{{ dayLabel(d.date) }}</span>
            <span class="forecast-temp mono" :title="t('field.forecast_temp_tip')">{{ d.tMax != null ? Math.round(d.tMax) + '°' : '—' }}</span>
            <span class="forecast-rain" :class="{ risk: d.rainPct != null && d.rainPct >= 50 }" :title="t('field.forecast_rain_tip')">
              <i class="ti ti-umbrella"></i>{{ d.rainPct != null ? d.rainPct + '%' : '—' }}
            </span>
          </div>
        </div>
        <p class="forecast-hint">{{ t('field.forecast_hint') }}</p>
      </template>
      <div v-else class="forecast-note">{{ t('field.data_unavailable') }}</div>
    </div>

    <div class="detail-section official-card" v-if="currentField && currentField.provinceCode">
      <p class="detail-card-label">{{ t('field.official_conditions') }}</p>
      <p class="official-source">{{ t('field.official_source') }}</p>
      <div v-if="officialLoading" class="forecast-note">{{ t('field.loading') }}</div>
      <div v-else-if="officialError || !officialWeather" class="forecast-note">{{ t('field.data_unavailable') }}</div>
      <template v-else>
        <div class="official-main">
          <span class="official-temp mono">
            {{ officialWeather.tempC != null ? Math.round(officialWeather.tempC) + '\u00b0C' : '\u2014' }}
          </span>
          <span class="official-cond">{{ officialWeather.condition || t('field.data_unavailable') }}</span>
        </div>
        <div class="official-grid">
          <div>
            <span>{{ t('field.official_humidity') }}</span>
            <b class="mono">{{ officialWeather.humidity != null ? Math.round(officialWeather.humidity) + '%' : '\u2014' }}</b>
          </div>
          <div>
            <span>{{ t('field.official_rain_now') }}</span>
            <b class="mono">{{ officialWeather.precipMm != null ? officialWeather.precipMm + ' mm' : '\u2014' }}</b>
          </div>
        </div>
        <p class="official-updated">
          {{ t('field.official_updated', { time: officialUpdatedText }) }}
          <span v-if="officialWeather.stale" class="official-stale">{{ t('field.official_stale') }}</span>
        </p>
      </template>
    </div>

    <template v-if="isField">
      <div class="detail-section meta-card">
        <p class="detail-card-label">{{ t('field.metadata') }}</p>
        <div class="meta-row"><span>{{ t('field.crop') }}</span><b class="mono">{{ cropMetaText }}</b></div>
        <div class="meta-row"><span>{{ t('field.planting_date') }}</span><b class="mono">{{ plantingText }}</b></div>
        <div class="meta-row">
          <span>{{ t('field.harvest_date') }}</span>
          <span class="meta-value">
            <b class="mono">{{ harvestDateText }}</b>
            <button type="button" class="meta-edit-btn" :aria-label="t('common.edit')" :title="t('common.edit')" @click="harvestModalOpen = true">
              <i class="ti ti-pencil"></i>
            </button>
          </span>
        </div>
        <div class="meta-row"><span>{{ t('field.area') }}</span><b class="mono">{{ formatHectares(areaHa).toUpperCase() }}</b></div>
        <div class="meta-row"><span>{{ t('field.added') }}</span><b class="mono">{{ addedText }}</b></div>
      </div>

      <div class="detail-section location-card">
        <p class="detail-card-label">{{ t('location.title') }}</p>
        <p class="location-text">{{ locationText }}</p>
        <button type="button" class="location-edit-btn" @click="locationModalOpen = true">
          <i class="ti ti-map-pin"></i>
          {{ t('location.edit') }}
        </button>
      </div>

      <div class="detail-section photo-card" v-if="currentField">
        <p class="detail-card-label">{{ t('field.photos') }} <span v-if="photos.length" class="mono">{{ photos.length }}</span></p>
        <div class="photo-strip" v-if="photos.length">
          <button
            v-for="(p, i) in photos"
            :key="p.id"
            class="photo-thumb"
            :class="{ 'inhale': p.loading }"
            @click="openPhoto(i)"
          >
            <img v-if="p.url" :src="p.url" :alt="t('field.photo')" loading="lazy" />
          </button>
        </div>
        <p v-else class="photo-empty">{{ t('field.no_photos') }}</p>
      </div>

      <div class="detail-section obs-card" v-if="currentField">
        <div class="obs-card-head">
          <p class="detail-card-label">{{ t('obs.heading') }}</p>
          <button type="button" class="obs-add-btn" @click="obsModalOpen = true">
            <i class="ti ti-plus"></i>{{ t('obs.add') }}
          </button>
        </div>
        <p v-if="obsLoading" class="obs-empty">{{ t('obs.loading') }}</p>
        <p v-else-if="!observations.length" class="obs-empty">{{ t('obs.empty') }}</p>
        <ul v-else class="obs-list">
          <li v-for="o in observations.slice(0, 3)" :key="o.id" class="obs-item">
            <div class="obs-item-top">
              <span class="obs-date mono">{{ o.observed_on }}</span>
              <span class="obs-outcome" :class="'outcome-' + o.outcome">{{ t('obs.outcome_' + o.outcome) }}</span>
            </div>
            <div v-if="o.tags && o.tags.length" class="obs-tags">
              <span v-for="tg in o.tags" :key="tg" class="obs-tag">{{ t('obs.tag_' + tg) }}</span>
            </div>
            <p v-if="o.notes" class="obs-notes">{{ o.notes }}</p>
            <img v-if="o.url" :src="o.url" class="obs-photo" alt="" />
          </li>
        </ul>
      </div>
    </template>

    <div v-if="state.photosLightboxIndex != null" class="photo-lightbox" @click.self="closePhoto">
      <img :src="photos[state.photosLightboxIndex].url" :alt="t('field.photo')" />
      <button class="lightbox-close" @click="closePhoto">&times;</button>
    </div>

    <FieldLocationModal
      :visible="locationModalOpen"
      :field="currentField"
      @close="locationModalOpen = false"
      @saved="loadLocationNames"
    />

    <FieldObservationModal
      :visible="obsModalOpen"
      :field="currentField"
      @close="obsModalOpen = false"
      @saved="loadObservations"
    />

    <FieldHarvestModal
      :visible="harvestModalOpen"
      :field="currentField"
      @close="harvestModalOpen = false"
      @saved="harvestModalOpen = false"
    />
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import Chart from 'chart.js/auto'
import { state, fieldStatus, fieldTrends, setInfoChart, getStageAtDate, fieldConfidence } from '../store'
import * as store from '../store'
import { getOrComputeArea, formatHectares } from '../store'
import ConfidenceBadge from './ConfidenceBadge.vue'
import IndexLegend from './IndexLegend.vue'
import FieldLocationModal from './FieldLocationModal.vue'
import FieldObservationModal from './FieldObservationModal.vue'
import FieldHarvestModal from './FieldHarvestModal.vue'
import { resolveLocation, getProvinceName } from '../services/adminBoundaries'
import { getProvinceWeather } from '../services/dataefService'
import { buildChartConfig } from '../services/chart'
import { INDICES, MONTHS, CONSULT_AI_URL, RICE_GROWTH_STAGES, GENERIC_GROWTH_STAGES } from '../config'
import { sb, requireSession, refreshSession } from '../services/supabase'
import {
  loadFieldPhotos,
  createSignedPhotoUrl,
  loadFieldObservations,
  getLatestAlertId,
  loadLatestFieldAction,
  logFieldAction,
} from '../services/supabase'
import { getRecentIndexValue, getRainfallDetail, getFieldHealthScore, polygonGeometry } from '../services/earthEngine'
import { getWeatherContext } from '../services/weatherService'
import { setAimCache, loadAimCache, aimCacheKey } from '../services/aimScoreCache'
import { buildDecision, localizeDecision } from '../services/decision'
import { calcTrendChange } from '../services/trend'
import { isHarvestedForMonth } from '../services/harvest'
import { seasonNudge } from '../services/season'
import { isRiceCrop } from '../services/crops'
import {
  resolveCalendarCrop,
  windowsLabel,
  durationLabel,
  confidenceKey,
  plantingWindowForMonth,
  calendarSummaryForAI,
  catalogVersion,
} from '../services/cropCalendar'
import { downloadFieldJson } from '../services/fieldExport'
import turfCentroid from '@turf/centroid'
import { formatMonthYear, stageName as stageNameKm, daySinceLabel, formatDate, isSameMonth as isSameMonthDates, toKhmerDigits, confReason } from '../services/format'
import { useI18n } from '../i18n'

const chartCanvas = ref(null)
const consultingAi = ref(false)
const aiExplanation = ref('')
const aiTruncated = ref(false)
const photos = ref([])
const exportingField = ref(false)
const obsModalOpen = ref(false)
const observations = ref([])
const obsLoading = ref(false)
const latestAction = ref(null)
const actionBusy = ref(false)
const ratingOpen = ref(false)
const ratingReason = ref('')
let obsReq = 0
let latestAlertId = null
let chart = null
let chartResizeObs = null

// Consult AI is gated by plan (profiles.consult_ai_enabled). Show a locked
// state rather than hiding the feature so locked users know it exists.
const aiLocked = computed(() => !!state.supabaseUser && !state.subscription.consultAiEnabled)

// Weather forecast (display-only, see services/weatherService.js)
const wxDays = ref([])
const wxLoading = ref(false)
const wxError = ref(false)
let wxReq = 0

// Official DataEF current province conditions (not a forecast).
const officialWeather = ref(null)
const officialLoading = ref(false)
const officialError = ref(false)
let officialReq = 0
const officialUpdatedText = computed(() => {
  const w = officialWeather.value
  if (!w || !w.lastUpdated) return '\u2014'
  return String(w.lastUpdated).replace('T', ' ').slice(0, 16)
})

const currentField = computed(() => state.fields.find((f) => f.id === state.currentFieldId) || null)
const isField = computed(() => !!currentField.value)
// Harvested for the SCRUBBED month: earlier months stay viewable, the harvest
// month and later show "Harvested" and hide the health/action surfaces.
const harvestedForView = computed(() => isHarvestedForMonth(currentField.value, MONTHS[state.mainMonth]))
const { km, t, lang } = useI18n()

const locationModalOpen = ref(false)
const harvestModalOpen = ref(false)
const locationNames = ref(null)
const locationError = ref(false)
const locationText = computed(() => {
  const f = currentField.value
  if (!f) return ''
  const hasCodes = !!(f.provinceCode || f.districtCode || f.communeCode || f.villageCode)
  if (!hasCodes) return t('location.not_set')
  if (!locationNames.value) {
    return locationError.value ? t('location.unavailable') : t('location.loading')
  }
  const n = locationNames.value
  const parts = [n.village, n.commune, n.district, n.province].filter(Boolean)
  return parts.length ? parts.join(', ') : t('location.not_set')
})

let locationReq = 0
async function loadLocationNames() {
  const f = currentField.value
  if (!f || (!f.provinceCode && !f.districtCode && !f.communeCode && !f.villageCode)) {
    locationNames.value = null
    locationError.value = false
    return
  }
  const req = ++locationReq
  locationError.value = false
  try {
    const names = await resolveLocation({
      province_code: f.provinceCode,
      district_code: f.districtCode,
      commune_code: f.communeCode,
      village_code: f.villageCode,
    }, lang.value)
    if (req === locationReq) locationNames.value = names
  } catch (e) {
    if (req === locationReq) {
      locationNames.value = null
      locationError.value = true
    }
  }
}

watch(
  () => [
    currentField.value && currentField.value.id,
    currentField.value && currentField.value.provinceCode,
    currentField.value && currentField.value.districtCode,
    currentField.value && currentField.value.communeCode,
    currentField.value && currentField.value.villageCode,
    lang.value,
  ],
  () => loadLocationNames(),
  { immediate: true },
)

// ── AIM composite health score card ─────────────────────────────────────────
// One 0-100 score + a plain-language verdict from ee-data getFieldHealthScore.
// The card hides entirely while loading-failed (aim stays null) and collapses
// to an empty-state when the score outright can't be computed (noData).
const aim = ref(null)
const aimLoading = ref(false)
const aimDetailsOpen = ref(false)
const decisionDetailsOpen = ref(false)
let aimReq = 0
// In-flight requests keyed by field+month so the several watchers that call
// loadAim() on one field open share a single Earth Engine request instead of
// firing duplicates while the first callback is still pending.
const aimInflight = new Map()

const aimPhrase = computed(() => {
  if (!aim.value || !aim.value.phraseKey) return (aim.value && aim.value.phrase) || ''
  return t(aim.value.phraseKey) || aim.value.phrase
})
const aimReasonText = computed(() => (aim.value && aim.value.primaryReasonKey ? t(aim.value.primaryReasonKey) : ''))
const aimDiscText = computed(() => {
  const d = aim.value && aim.value.discrepancy
  if (!d) return ''
  return t(d.messageKey) || d.message
})
// Component chips — ordered by the server's weights (which are stage-aware).
const aimChips = computed(() => {
  const a = aim.value
  if (!a) return []
  return Object.keys(a.weights).map((name) => ({
    name,
    norm: a.components && a.components[name] != null ? a.components[name] : 0,
    raw: a.rawValues && a.rawValues[name] != null ? a.rawValues[name] : null,
  }))
})

// Coalesce concurrent identical score requests into one Earth Engine call.
// The promise always resolves (getFieldHealthScore's callback resolves with
// null on error) and is removed once settled so a later refresh can retry.
function fetchAimOnce(key, geometry, plantingDate, month) {
  const existing = aimInflight.get(key)
  if (existing) return existing
  const p = new Promise((resolve) => {
    getFieldHealthScore(geometry, plantingDate, (snap) => resolve(snap), month)
  })
  p.finally(() => aimInflight.delete(key))
  aimInflight.set(key, p)
  return p
}

async function loadAim() {
  const field = currentField.value
  if (!field || !state.eeReady) return
  // Harvested view: the AIM card is hidden, so do not spend Earth Engine calls.
  if (harvestedForView.value) {
    aim.value = null
    aimLoading.value = false
    return
  }
  // Scope the score to the scrubbed month (the same {year, month} the map tile
  // and hero NDVI badge use) so the score follows the slider, not "now".
  const m = MONTHS[state.mainMonth]
  const month = m ? { year: m.year, month: m.month } : null
  // Closed/reopened fields reuse the cached score (memory, then IndexedDB —
  // keyed by field + planting date + scrubbed month) instead of re-running
  // Earth Engine compute. See aimScoreCache.js.
  const cached = await loadAimCache(field, month)
  if (cached) {
    aim.value = cached
    aimLoading.value = false
    return
  }
  const geom = field.geojson && (field.geojson.geometry || field.geojson)
  if (!geom || !geom.coordinates) return
  const geometry = polygonGeometry(geom.coordinates)
  const req = ++aimReq
  aimLoading.value = true
  const snap = await fetchAimOnce(aimCacheKey(field, month), geometry, field.plantingDate || null, month)
  if (req !== aimReq) return
  aim.value = snap
  aimLoading.value = false
  if (snap) setAimCache(field, snap, month)
}
const status = computed(() => fieldStatus[state.currentFieldId] || null)
const trend = computed(() => fieldTrends[state.currentFieldId] || null)
const conf = computed(() => {
  if (!currentField.value) return null
  if (isObsFallback.value) {
    return {
      tier: 'low',
      reason: isSameMonthObsFallback.value
        ? confReason(state.preferredLanguage, 'cloudBlocked')
        : confReason(state.preferredLanguage, 'noRecentCapture'),
    }
  }
  if (state.cloudBlock.main) {
    return state.cloudBlock.main.sameMonth
      ? { tier: 'low', reason: confReason(state.preferredLanguage, 'cloudBlocked') }
      : { tier: 'low', reason: confReason(state.preferredLanguage, 'noRecentCapture') }
  }
  if (state.radarFallback.main) {
    return { tier: 'medium', reason: confReason(state.preferredLanguage, 'radarBlocked') }
  }
  // Cloud-resilience: when a specific optical scene is pinned, use the server's
  // field-level valid-pixel fraction to grade confidence honestly. Fewer than
  // ~60% clear pixels over the field → downgrade to medium (partial cloud), even
  // if the scene itself is cloud-clean elsewhere.
  if (state.selectedSceneStatus && state.selectedSceneStatus.mode === 'optical') {
    const vs = state.selectedSceneStatus
    if (vs.validFraction != null && vs.validFraction < 0.6) {
      return { tier: 'medium', reason: confReason(state.preferredLanguage, 'partialCloud') }
    }
    if (vs.clearSceneCount != null && vs.clearSceneCount === 0) {
      return { tier: 'low', reason: confReason(state.preferredLanguage, 'partialCloud') }
    }
  }
  // When a specific observation is pinned, anchor the confidence badge to
  // that scene's cloud status instead of the field's most-recent-available
  // reading (actionGetRecentIndexValue always looks at "now", not the
  // clicked date, so it can report cloud-blocked even when the user picked
  // a clean scene).
  if (state.selectedObservationDate && Array.isArray(state.observations)) {
    const selObs = state.observations.find((o) => o.date === state.selectedObservationDate)
    if (selObs) {
      if (selObs.status === 'blocked' || (selObs.cloudCover != null && selObs.cloudCover >= 40)) {
        return { tier: 'low', reason: confReason(state.preferredLanguage, 'cloudBlocked') }
      }
      return { tier: 'high', reason: '' }
    }
  }
  return fieldConfidence(currentField.value)
})
const noSceneData = computed(() => !state.loading && state.sceneCount.main === 0)

// When a date is pinned and the server resolved it to honest no_data (cloud
// blocked exact date, no radar substitution: non-NDVI indices, or NDVI with no
// Sentinel-1 pass), the month-scoped AIM score is NOT a reading for THAT date —
// suppress the score and show the no-data state instead of a number out of
// nowhere. Un-pinning (or a radar/optical resolution) restores the score.
const pinnedSceneNoData = computed(() =>
  !!state.selectedObservationDate && state.selectedSceneStatus?.mode === 'no_data'
)

// The AIM card is an OPTICAL health score computed from the month's clean
// scenes — so it must never sit on top of a view whose map is NOT that optical
// index: the pinned radar fallback ("optical blocked by cloud", RVI tile) and
// the cloud-blocked true-color fallback both mean the month/date has no
// readable optical reading, so the score would contradict the hero "—". The
// RVI and True Color tabs are excluded: there the radar/true-color view IS the
// point, not a substitution.
const aimSuppressed = computed(() => {
  if (harvestedForView.value) return true
  if (state.currentIndex === 'rvi' || state.currentIndex === 'truecolor') return false
  return pinnedSceneNoData.value || !!state.radarFallback.main || !!state.cloudBlock.main
})

// The active observation for the currently-scrubbed month. `state.chartData` is
// the per-scene (cloud-free, same collection the map monthly composite uses)
// series that drives the trend chart — deriving the hero from THIS, rather than
// the one-shot 90-day `fieldStatus` query, is what makes the sidebar follow the
// slider date exactly like the map does.
//
// Same-day resolution rule: within the month window pick the LEAST-cloudy scene.
// The series generator (dedupeLowestCloud in ee) already collapses same-day
// duplicate Sentinel-2 orbits to the cleanest one, so this find just needs to
// honor cloudPct as a tie-break in case a duplicate ever slips through.
const selectedMonthWindow = computed(() => {
  const m = MONTHS[state.mainMonth]
  if (!m) return null
  // Compute in UTC so the comparison lines up with chartData's ISO dates
  // (e.g. '2025-11-08' parses as UTC midnight, not local midnight).
  const start = Date.UTC(m.year, m.month - 1, 1)
  const end = Date.UTC(m.year, m.month, 1)
  return { start, end }
})

const activeObservation = computed(() => {
  // Scene-anchored status takes priority when a specific date is pinned: it
  // tried clean optical → Sentinel-1 RVI → honest no-data for THAT exact
  // date, unlike resolveActiveObservation which can only read the optical
  // trend series and silently substitutes a different (clear) date when the
  // pinned one is cloud-blocked.
  const s = state.selectedSceneStatus
  if (s && state.selectedObservationDate) {
    if (s.mode === 'optical' && s.ndviValue != null) {
      return { value: s.ndviValue, date: state.selectedObservationDate, isRadar: false, isNoData: false }
    }
    if (s.mode === 'radar' && s.rviValue != null) {
      return { value: s.rviValue, date: state.selectedObservationDate, isRadar: true, isNoData: false }
    }
    if (s.mode === 'no_data') {
      // Honest no-data — do NOT fall through to a silently substituted date.
      return null
    }
  }
  const obs = store.resolveActiveObservation(state.chartData, state.mainMonth, state.selectedObservationDate)
  return obs ? { value: obs.value, date: obs.date, isRadar: false, isNoData: false } : null
})

// ---- Band-INDEPENDENT date resolution for the growth-stage / day-count
// surface. Growth stage is a property of crop age (planting date + the scrubbed
// month's as-of date) — it must NOT move when the band changes. NDVI/NDWI/LSWI
// used to share one Sentinel-2 series, so the "stays identical" comment was
// accidentally true; RVI is Sentinel-1 (different sensor, revisit cadence,
// every-orbit passes) and would silently drift the day count. THIS anchor is
// therefore populated ONLY from the optical (NDVI) fetch path in store.js
// (state.ndviChartData) — the RVI path never touches it.

// Mirror of activeObservation, but read from the NDVI-anchored series so it
// resolves to the same scene date no matter which band tab is active.
const ndviActiveObservation = computed(() => {
  const obs = store.resolveActiveObservation(state.ndviChartData, state.mainMonth, state.selectedObservationDate)
  return obs ? { value: obs.value, date: obs.date } : null
})

// The scene date the growth-stage logic resolves to:
//   1. True Color mode  -> the capture the user picked (unchanged).
//   2. Otherwise        -> the NDVI-anchored observation date (band-independent).
//      Until an optical series has loaded for this subject, a non-radar band's
//      own scene / last-clear-reading is a safe stand-in (it IS the optical
//      series); the RVI tab's Sentinel-1 dates are never allowed to feed it.
const selectedGrowthDate = computed(() => {
  if (state.currentIndex === 'truecolor' && state.trueColorDate) return state.trueColorDate
  const nd = ndviActiveObservation.value
  if (nd && nd.date) return nd.date
  if (state.currentIndex !== 'rvi') {
    const obs = activeObservation.value
    if (obs && obs.date) return obs.date
    const block = state.cloudBlock.main
    if (block && block.lastValidDate) return block.lastValidDate
  }
  return null
})

const growthAsOfDate = computed(() => {
  const scene = selectedGrowthDate.value
  if (scene) return scene
  const m = MONTHS[state.mainMonth]
  if (m) return monthEndISO(m)
  return new Date().toISOString().slice(0, 10)
})

const stagePrePlanting = computed(() => {
  const f = currentField.value
  if (!f || !f.plantingDate) return false
  return new Date(growthAsOfDate.value).getTime() < new Date(f.plantingDate).getTime()
})

// Reconstruct a date-only string (YYYY-MM-DD) in UTC without the ISO UTC shift
// that could roll a boundary date to the previous day in local time.
// monthEndISO returns the LAST day of the selected month: when the scrubbed
// month has no per-scene observation yet (activeObservation is null), the
// pre-planting check must compare against the month's latest day — not its
// first day. Using month-start (e.g. July 1) made any field planted mid-month
// (July 8) look "before planting" even when the user was viewing July.
function monthEndISO(m) {
  const y = m.year
  const mm = String(m.month).padStart(2, '0')
  const dd = String(new Date(Date.UTC(y, m.month, 0)).getUTCDate()).padStart(2, '0')
  return y + '-' + mm + '-' + dd
}

// The exact scene date currently being VIEWED, matching what drives the map
// overlay and hero NDVI value — NOT a synthetic month-boundary date:
//   1. True Color mode  -> the capture the user picked in the scene picker.
//   2. Index modes       -> the last cloud-free per-scene observation of the
//      selected month (state.chartData is the SAME per-scene series the hero
//      reads, so this is exactly the scene the hero value is showing).
//   3. Fallback          -> the "last clear reading" date (cloud-blocked view),
//      else null so asOfDate takes the explicit month-end last resort below.
const selectedSceneDate = computed(() => {
  if (state.currentIndex === 'truecolor' && state.trueColorDate) return state.trueColorDate
  const obs = activeObservation.value
  if (obs && obs.date) return obs.date
  const block = state.cloudBlock.main
  return block && block.lastValidDate ? block.lastValidDate : null
})

const asOfDate = computed(() => {
  const scene = selectedSceneDate.value
  if (scene) return scene
  const m = MONTHS[state.mainMonth]
  if (m) return monthEndISO(m)
  return new Date().toISOString().slice(0, 10)
})

// Primary month-scoped status -> falls back to the one-shot latest reading only
// while the trend series is still loading (chartData not yet populated).
// NOTE: the as-of DATE passed into buildStatusObject is the NDVI-anchored one
// (growthAsOfDate), not the per-band asOfDate — the "Day N" portion of the
// hero subtitle stays pinned across NDVI/NDWI/LSWI/RVI tabs even though the
// reading value (obs.value) below still comes from the active band.
const monthStatus = computed(() => {
  const f = currentField.value
  const obs = activeObservation.value
  if (!f || !obs || obs.value == null) return null
  // A radar reading (Sentinel-1 RVI) is NOT on the NDVI/NDWI/LSWI 0-1 health
  // scale, so never grade it through buildStatusObject's per-index thresholds
  // unless the user is actually viewing the RVI tab (whose buildStatusObject
  // returns an intentionally-empty badge — RVI is shown, not graded).
  if (obs.isRadar && state.currentIndex !== 'rvi') return null
  return store.buildStatusObject(f, obs.value, state.currentIndex, growthAsOfDate.value)
})

const heroStatus = computed(() => monthStatus.value || (Array.isArray(state.chartData) && state.chartData.length ? null : status.value))

// ONE shared "is the selected date before planting" check, reused by the Growth
// Stage box, the Stress Alert box AND the hero badge so all three always agree
// on pre-planting state (instead of each independently deciding).
const prePlanting = computed(() => {
  const f = currentField.value
  if (!f || !f.plantingDate) return false
  const asOf = new Date(asOfDate.value).getTime()
  const planting = new Date(f.plantingDate).getTime()
  return asOf < planting
})

const title = computed(() => (isField.value ? currentField.value.name : INDICES[state.chartIndex].name + ' ' + t('index.trend')))
const statusText = computed(() => {
  if (harvestedForView.value) return t('field.harvested')
  if (heroStatus.value && heroStatus.value.badgeText === '\u2014') return '\u2014'
  if (prePlanting.value) return t('field.pre_planting')
  return (heroStatus.value && heroStatus.value.badgeText) || '\u2014'
})
const statusTone = computed(() => {
  if (harvestedForView.value) return 'tone-blue'
  if (prePlanting.value) return 'tone-blue'
  return (heroStatus.value && heroStatus.value.badgeClass) || 'healthy'
})
const stageText = computed(() => {
  if (harvestedForView.value) {
    const f = currentField.value
    return f && f.harvestDate
      ? t('field.harvested_on', { date: formatDate(f.harvestDate, state.preferredLanguage) })
      : t('field.harvested')
  }
  if (monthStatus.value && monthStatus.value.stageLabel) return monthStatus.value.stageLabel
  const st = status.value
  if (!st || !st.stageLabel) return ''
  // One-shot fallback: status.stageLabel is built (store.updateFieldStatus) with
  // Date.now() as the as-of date, so "Day N" there drifts from the Growth box.
  // Rebuild from the SAME NDVI-anchored day count the Growth box uses so both
  // surfaces always agree; the reading still comes from the ACTIVE band (RVI
  // on the RVI tab, etc.) — only Day N is band-independent.
  const f = currentField.value
  const days = growthStageDays.value
  const obs = activeObservation.value
  if (f && f.plantingDate && days != null && !stagePrePlanting.value) {
    const stage = store.getGrowthStage(days, currentField.value).stage
    // A radar reading is always labeled RVI (it's Sentinel-1, regardless of the
    // band tab the user has open) so it can never be mistaken for the active
    // optical band's value.
    const bandName = obs && obs.isRadar
      ? 'RVI'
      : (INDICES[state.currentIndex] && INDICES[state.currentIndex].name) || 'NDVI'
    const val = obs && obs.value != null ? ' \u00b7 ' + bandName + ' ' + obs.value.toFixed(2) : ''
    return stageNameKm(state.preferredLanguage, stage) + ' \u00b7 ' + daySinceLabel(state.preferredLanguage, days) + val
  }
  return st.stageLabel
})
const benchmarkText = computed(() => (state.benchmarkValue != null ? state.benchmarkValue.toFixed(3) : '\u2014'))
const heroValue = computed(() => {
  const obs = activeObservation.value
  // Same loading rule as heroStatus: fall back to the latest fieldStatus value
  // ONLY while the trend series hasn't loaded yet. Once chartData is present,
  // the hero reflects the scrubbed month — a cloud-blocked month shows '—'
  // together with the "Last clear reading (fixed reference)" note below.
  if (obs && obs.value != null) return obs.value.toFixed(3)
  if (!Array.isArray(state.chartData) || !state.chartData.length) {
    if (status.value && status.value.value != null) return status.value.value.toFixed(3)
  }
  return '\u2014'
})
const radarMapNote = computed(() => !!state.radarFallback.main)
const heroLastClearDate = computed(() => {
  if (status.value && status.value.date) return status.value.date
  const b = state.cloudBlock.main
  return b && b.lastValidDate ? b.lastValidDate : null
})
const showHeroStaleNote = computed(() => {
  const stale = !!state.radarFallback.main || !!state.cloudBlock.main || !!(status.value && status.value.cloudBlocked)
  // Only surface the note when the scrubbed month has no clear reading of its
  // own (cloud-blocked / radar fallback), so "Last clear reading" unambiguously
  // reads as a fixed reference point, never as the hero value.
  return stale && !!heroLastClearDate.value && !monthStatus.value
})
// "Last clear view: NDVI 0.38 · 2026-08-25" — the honest anchor shown on a
// cloud-blocked / radar month so the hero's "—" (or radar value) always has a
// last-known-good point of comparison.
const heroLastClearNote = computed(() => {
  const date = heroLastClearDate.value
  if (!date) return ''
  const recent = status.value
  const hasValue = recent && recent.value != null
  const val = hasValue ? ' \u00b7 NDVI ' + recent.value.toFixed(3) : ''
  return t('field.last_clear_reading', { date }) + val
})

const displayedSceneDate = computed(() => {
  if (state.currentIndex === 'truecolor') return state.trueColorDate || null
  if (activeObservation.value && activeObservation.value.date) return activeObservation.value.date
  if (heroLastClearDate.value) return heroLastClearDate.value
  return null
})

watch(displayedSceneDate, (val) => {
  state.displayedObservationDate = val
}, { immediate: true })

// Always show the image date + age next to the status. Uses the scene the
// panel is actually displaying (including the last-clear fallback), not the
// synthetic month-end date.
const imageMeta = computed(() => {
  const date = displayedSceneDate.value
  if (!date) return { text: t('field.image_date_unknown'), days: null }
  const ms = new Date(date + 'T00:00:00Z').getTime()
  if (!Number.isFinite(ms)) return { text: t('field.image_date_unknown'), days: null }
  const now = new Date()
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const days = Math.max(0, Math.round((todayMs - ms) / 86400000))
  const daysText = state.preferredLanguage === 'km' ? toKhmerDigits(days) : String(days)
  return {
    text: t('field.image_date_age', {
      date: formatDate(date, state.preferredLanguage),
      days: daysText,
    }),
    days,
  }
})
const imageMetaText = computed(() => imageMeta.value.text)

const isObsFallback = computed(() => {
  if (!state.selectedObservationDate || state.currentIndex === 'truecolor') return false
  // A resolved radar (or optical) reading for the exact pinned date is not a
  // fallback — only resolveActiveObservation's cross-date substitution is.
  const s = state.selectedSceneStatus
  if (s && (s.mode === 'radar' || s.mode === 'optical')) return false
  // Server said honest no-data for the pinned date (non-NDVI cloud-blocked):
  // surface the "no valid scene" note even when there's no cross-reference
  // date to substitute, so the hero isn't a silent "—".
  if (s && s.mode === 'no_data') return true
  const displayed = displayedSceneDate.value
  return !!displayed && displayed !== state.selectedObservationDate
})

const isSameMonthObsFallback = computed(() => {
  if (!isObsFallback.value) return false
  return isSameMonthDates(state.selectedObservationDate, displayedSceneDate.value)
})

const selectedObsRow = computed(() => {
  if (!state.selectedObservationDate || !Array.isArray(state.observations)) return null
  return state.observations.find((o) => o.date === state.selectedObservationDate) || null
})

const obsFallbackNote = computed(() => {
  if (!isObsFallback.value) return ''
  const selDate = state.selectedObservationDate
  const displayed = displayedSceneDate.value
  const obs = selectedObsRow.value
  const cloudStr = obs && obs.cloudCover != null
    ? (state.preferredLanguage === 'km' ? 'ពពក ' + toKhmerDigits(Math.round(obs.cloudCover)) + '%' : Math.round(obs.cloudCover) + '% cloud')
    : (state.preferredLanguage === 'km' ? 'បាំងដោយពពក' : 'cloud-covered')
  const selFmt = formatDate(selDate, state.preferredLanguage)
  const actualFmt = displayed ? formatDate(displayed, state.preferredLanguage) : ''

  if (!displayed) {
    return t('field.obs_fallback_no_data', { selectedDate: selFmt, cloud: cloudStr })
  }
  return isSameMonthObsFallback.value
    ? t('field.obs_fallback_same_month', { selectedDate: selFmt, cloud: cloudStr, actualDate: actualFmt })
    : t('field.obs_fallback_diff_month', { selectedDate: selFmt, cloud: cloudStr, actualDate: actualFmt })
})

// "Showing radar for this exact date" note — distinctly different from
// obsFallbackNote (a cross-date substitution): this IS the exact date, just via
// the Sentinel-1 sensor because optical was cloud-obscured. Surfaced only when
// the server resolved a radar mode for the pinned scene.
const radarSceneNote = computed(() => {
  const s = state.selectedSceneStatus
  if (!s || s.mode !== 'radar' || !state.selectedObservationDate) return ''
  const obs = selectedObsRow.value
  const cloudStr = obs && obs.cloudCover != null
    ? (state.preferredLanguage === 'km' ? 'ពពក ' + toKhmerDigits(Math.round(obs.cloudCover)) + '%' : Math.round(obs.cloudCover) + '% cloud')
    : (state.preferredLanguage === 'km' ? 'បាំងដោយពពក' : 'cloud-covered')
  const selFmt = formatDate(state.selectedObservationDate, state.preferredLanguage)
  return t('field.obs_radar_scene', { selectedDate: selFmt, cloud: cloudStr })
})

// Growth stage is a property of the crop's age (planting date), NOT of the
// selected band — it intentionally does not change when switching between the
// NDVI/NDWI/LSWI tabs. Computed here directly from the planting date instead of
// from status.stageLabel, because stageLabel only carries the band value (e.g.
// "NDWI 0.72") on the non-NDVI tabs.
// Day count uses the scrubbed month's as-of date, NOT the current calendar date,
// so the stage card tracks the slider like every other date-driven surface.
const growthStageDays = computed(() => {
  const f = currentField.value
  if (!f || !f.plantingDate) return null
  const asOf = new Date(growthAsOfDate.value).getTime()
  const planting = new Date(f.plantingDate).getTime()
  const d = Math.floor((asOf - planting) / 86400000)
  return d
})
const stageName = computed(() => {
  const d = growthStageDays.value
  if (d == null) return t('field.no_planting_date')
  if (stagePrePlanting.value) return t('field.stage_future')
  return stageNameKm(state.preferredLanguage, store.getGrowthStage(d, currentField.value).stage)
})
const cropMetaText = computed(() => {
  const f = currentField.value
  if (!f) return '\u2014'
  const c = f.cropName || f.cropEnglish || ''
  if (!c) return t('field.no_crop')
  return c.charAt(0).toUpperCase() + c.slice(1)
})
const stageDaysText = computed(() => {
  const d = growthStageDays.value
  if (d == null || d < 0) return '\u2014'
  return t('field.day_since_planting', { day: d })
})
const stressTone = computed(() => {
  if (prePlanting.value) return 'tone-blue'
  const cls = heroStatus.value && heroStatus.value.badgeClass
  return cls === 'stressed' ? 'tone-red' : cls === 'moderate' ? 'tone-amber' : 'tone-green'
})
const stressMsg = computed(() => {
  if (prePlanting.value) {
    const f = currentField.value
    return t('field.no_active_crop', { date: f && f.plantingDate ? f.plantingDate : '\u2014' })
  }
  const cls = heroStatus.value && heroStatus.value.badgeClass
  if (cls === 'stressed') return t('field.stress_high')
  if (cls === 'moderate') return t('field.stress_moderate')
  return t('field.stress_healthy')
})

// Seasonal timing nudge (Phase 3) — stage-based, independent of the band tab.
const season = computed(() => {
  if (!isField.value || prePlanting.value || harvestedForView.value) return null
  const f = currentField.value
  if (!f) return null
  const days = growthStageDays.value
  const stage = days != null && days >= 0 ? store.getGrowthStage(days, f).stage : null
  return seasonNudge({ stage, cropEnglish: f.cropEnglish || null })
})

// Cambodia crop calendar (national reference): planting/harvest windows and a
// typical duration for the field's crop. Broad context only — it must never
// override the decision engine or the stage-timed season note.
const cropCalendar = computed(() => {
  catalogVersion.value
  if (!isField.value || harvestedForView.value) return null
  const f = currentField.value
  if (!f) return null
  return resolveCalendarCrop({ cropName: f.cropName || null, cropEnglish: f.cropEnglish || null })
})
const cropCalendarName = computed(() => {
  const e = cropCalendar.value
  if (!e) return null
  return state.preferredLanguage === 'km' ? e.km || e.en : e.en
})
const cropCalendarPlanting = computed(() =>
  cropCalendar.value ? windowsLabel(cropCalendar.value.plantingWindows, state.preferredLanguage) : null,
)
const cropCalendarHarvest = computed(() =>
  cropCalendar.value ? windowsLabel(cropCalendar.value.harvestWindows, state.preferredLanguage) : null,
)
const cropCalendarDuration = computed(() =>
  cropCalendar.value ? durationLabel(cropCalendar.value, state.preferredLanguage) : null,
)
const cropCalendarWindow = computed(() => {
  const entry = cropCalendar.value
  const f = currentField.value
  if (!entry || !f || !f.plantingDate) return null
  const d = new Date(f.plantingDate + 'T00:00:00')
  if (isNaN(d.getTime())) return null
  const match = plantingWindowForMonth(entry, d.getMonth() + 1)
  if (match) return { tone: 'in', text: t('calendar.in_window') }
  return {
    tone: 'out',
    text: t('calendar.out_window', { windows: cropCalendarPlanting.value || t('calendar.unknown') }),
  }
})

// ── Crop timeline (whole season) ───────────────────────────────────────────
// A single visual bar for THIS field's season: planting → harvest, split into
// the crop's growth-stage segments, with a marker at the date being viewed.
// Season length = the real harvest_date when set, else the catalogue's typical
// duration, else the stage table's last day. This replaces the old fixed-120-day
// progress bar; like the crop calendar it is timing context only, never a
// decision input.
const cropTimeline = computed(() => {
  const f = currentField.value
  if (!f || !f.plantingDate || harvestedForView.value) return null
  const plantingMs = new Date(f.plantingDate + 'T00:00:00').getTime()
  if (isNaN(plantingMs)) return null

  const table = isRiceCrop(f.cropEnglish) ? RICE_GROWTH_STAGES : GENERIC_GROWTH_STAGES
  const lastStageDay = table[table.length - 1].maxDay

  // Total season length in days (this field's, not a fixed 120).
  let seasonDays = null
  let harvestDate = null
  if (f.harvestDate) {
    const harvestMs = new Date(f.harvestDate + 'T00:00:00').getTime()
    if (!isNaN(harvestMs) && harvestMs > plantingMs) {
      seasonDays = Math.round((harvestMs - plantingMs) / 86400000)
      harvestDate = f.harvestDate
    }
  }
  if (seasonDays == null) {
    const dur = cropCalendar.value && cropCalendar.value.durationDays
    const max = dur ? (dur[1] != null ? dur[1] : dur[0]) : null
    if (max != null && max > 0) seasonDays = Math.round(max)
  }
  if (seasonDays == null || seasonDays < 1) seasonDays = lastStageDay
  seasonDays = Math.min(Math.max(seasonDays, 30), 1095)

  // Stage segments clipped to the season length. Any catalogue duration that
  // runs past the stage table is folded into the final stage.
  const segments = []
  let start = 0
  for (const s of table) {
    const end = Math.min(s.maxDay, seasonDays)
    if (end > start) {
      segments.push({
        stage: s.stage,
        name: stageNameKm(state.preferredLanguage, s.stage),
        startDay: start,
        endDay: end,
        pct: ((end - start) / seasonDays) * 100,
      })
    }
    start = s.maxDay
    if (start >= seasonDays) break
  }
  if (start < seasonDays) {
    const last = table[table.length - 1]
    const prev = segments[segments.length - 1]
    if (prev && prev.stage === last.stage) {
      prev.pct += ((seasonDays - start) / seasonDays) * 100
      prev.endDay = seasonDays
    } else {
      segments.push({
        stage: last.stage,
        name: stageNameKm(state.preferredLanguage, last.stage),
        startDay: start,
        endDay: seasonDays,
        pct: ((seasonDays - start) / seasonDays) * 100,
      })
    }
  }

  const elapsed = growthStageDays.value
  const day = elapsed == null ? 0 : elapsed
  const beforePlanting = day < 0
  const complete = day > seasonDays
  const markerDay = Math.max(0, Math.min(day, seasonDays))
  const rawPct = seasonDays > 0 ? (markerDay / seasonDays) * 100 : 0
  const markerPct = Math.min(98.5, Math.max(1.5, rawPct))

  return {
    seasonDays,
    segments,
    markerDay,
    markerPct,
    beforePlanting,
    complete,
    plantingDate: f.plantingDate,
    harvestDate,
  }
})

const cropTimelinePlantingLabel = computed(() =>
  cropTimeline.value
    ? formatDate(cropTimeline.value.plantingDate, state.preferredLanguage)
    : '',
)
const cropTimelineHarvestLabel = computed(() => {
  const tl = cropTimeline.value
  if (!tl) return ''
  if (tl.harvestDate) return formatDate(tl.harvestDate, state.preferredLanguage)
  const d = new Date(tl.plantingDate + 'T00:00:00')
  d.setDate(d.getDate() + tl.seasonDays)
  return formatDate(d, state.preferredLanguage)
})
const cropTimelineDuration = computed(() => {
  const tl = cropTimeline.value
  if (!tl) return null
  const days = state.preferredLanguage === 'km' ? toKhmerDigits(tl.seasonDays) : tl.seasonDays
  return days + ' ' + (state.preferredLanguage === 'km' ? 'ថ្ងៃ' : 'days')
})
const cropTimelineCaption = computed(() => {
  const tl = cropTimeline.value
  if (!tl) return ''
  if (tl.beforePlanting) return t('timeline.before_planting')
  if (tl.complete) return t('timeline.complete')
  const day = state.preferredLanguage === 'km' ? toKhmerDigits(tl.markerDay) : tl.markerDay
  const total = state.preferredLanguage === 'km' ? toKhmerDigits(tl.seasonDays) : tl.seasonDays
  return t('timeline.day_of', { day, total })
})
const timelineActiveIndex = computed(() => {
  const tl = cropTimeline.value
  if (!tl || tl.beforePlanting) return -1
  const i = tl.segments.findIndex((s) => tl.markerDay >= s.startDay && tl.markerDay < s.endDay)
  return i === -1 ? tl.segments.length - 1 : i
})
function timelineSegTitle(seg) {
  const km = state.preferredLanguage === 'km'
  const a = km ? toKhmerDigits(seg.startDay) : seg.startDay
  const b = km ? toKhmerDigits(seg.endDay) : seg.endDay
  return seg.name + ' \u00b7 ' + a + '\u2013' + b + ' ' + (km ? 'ថ្ងៃ' : 'd')
}

// ── Phase 1 decision card ──────────────────────────────────────────────────
// The deterministic tier is computed from the SAME signals already on screen
// (status, confidence, growth stage, rainfall, forecast, NDVI trend). The card
// only renders on the NDVI tab because the status/trend inputs are NDVI-based.
const decisionStatus = computed(() => {
  const cls = heroStatus.value && heroStatus.value.badgeClass
  if (cls === 'stressed') return 'stressed'
  if (cls === 'moderate' || cls === 'below_expected') return 'below_expected'
  if (cls === 'healthy') return 'healthy'
  return 'unknown'
})

// % change of the NDVI series: latest clean reading vs the clean reading
// closest to 14 days earlier (only in a 10–24 day window; negative = declining).
// Mirrors the worker and consult-ai via the shared calcTrendChange helper.
const ndviTrend = computed(() => {
  const series = state.currentIndex === 'ndvi' && Array.isArray(state.chartData)
    ? state.chartData
    : (Array.isArray(state.ndviChartData) ? state.ndviChartData : null)
  return calcTrendChange(series)
})
const ndviTrendPct = computed(() => (ndviTrend.value ? ndviTrend.value.pct : null))

const decisionConfidence = computed(() => {
  // A radar reading is a rough proxy — treat it as medium, never high.
  if (activeObservation.value && activeObservation.value.isRadar) return { tier: 'medium', reason: '' }
  return conf.value || null
})

const decision = computed(() => {
  if (!isField.value || state.currentIndex !== 'ndvi' || harvestedForView.value) return null
  const f = currentField.value
  if (!f) return null
  const obs = activeObservation.value
  const isRadar = !!(obs && obs.isRadar)
  const mode = state.selectedSceneStatus && state.selectedSceneStatus.mode
    ? state.selectedSceneStatus.mode
    : (state.radarFallback.main ? 'radar' : state.cloudBlock.main ? 'no_data' : 'optical')
  const stage = growthStageDays.value != null && !stagePrePlanting.value
    ? store.getGrowthStage(growthStageDays.value, f).stage
    : null
  const lswi = aim.value && aim.value.rawValues && aim.value.rawValues.lswi != null
    ? aim.value.rawValues.lswi
    : null
  const age = state.selectedSceneStatus && state.selectedSceneStatus.daysSinceObservation != null
    ? state.selectedSceneStatus.daysSinceObservation
    : null
  // Fall back to the one-shot latest reading while the per-scene series loads.
  const fallbackValue = !obs && status.value && typeof status.value.value === 'number'
    ? status.value.value
    : null
  return buildDecision({
    index: 'ndvi',
    status: decisionStatus.value,
    stage,
    dayCount: growthStageDays.value,
    prePlanting: prePlanting.value,
    ndvi: isRadar ? null : (obs && typeof obs.value === 'number' ? obs.value : fallbackValue),
    rvi: isRadar && obs && typeof obs.value === 'number' ? obs.value : null,
    lswi,
    rainfallMm: state.rainfallMm,
    forecastDays: wxDays.value,
    confidenceTier: decisionConfidence.value ? decisionConfidence.value.tier : null,
    observationAgeDays: age,
    mode,
    trendPct: ndviTrendPct.value,
    cropEnglish: f.cropEnglish || null,
  })
})

const decisionLocalized = computed(() => (decision.value ? localizeDecision(decision.value, t) : null))
const decisionIcon = computed(() => {
  const tier = decisionLocalized.value && decisionLocalized.value.tier
  return tier === 'act' ? 'ti-alert-triangle' : tier === 'scout' ? 'ti-search' : 'ti-eye'
})

const rainText = computed(() => {
  if (state.rainfallStatus === 'loading') return t('field.loading')
  if (state.rainfallStatus === 'idle') return t('field.not_loaded')
  if (state.rainfallStatus === 'unavailable') return t('field.data_unavailable')
  if (state.rainfallMm != null) return state.rainfallMm.toFixed(0) + ' mm'
  // Defensive fallback for state written by an older code path.
  if (!state.eeReady) return t('field.loading')
  return t('field.data_unavailable')
})

// Weather forecast (display-only, see services/weatherService.js). Resolve the
// field's centroid, then fetch a short Open-Meteo forecast via the isolated
// service (cached per location) so reopening a field is cheap.
const fieldCentroid = computed(() => {
  const f = currentField.value
  if (!f) return null
  const geom = (f.geojson && (f.geojson.geometry || f.geojson)) || null
  if (!geom || !geom.coordinates) return null
  if (geom.type === 'Point') return { lng: geom.coordinates[0], lat: geom.coordinates[1] }
  const c = turfCentroid({ type: 'Polygon', coordinates: geom.coordinates })
  return { lng: c.geometry.coordinates[0], lat: c.geometry.coordinates[1] }
})

function dayLabel(date) {
  if (!date) return ''
  const d = new Date(date + 'T00:00:00')
  return d.toLocaleDateString(state.preferredLanguage === 'km' ? 'km-KH' : 'en', { weekday: 'short', day: 'numeric' })
}

async function loadWeather() {
  const c = fieldCentroid.value
  if (!c) { wxDays.value = []; wxLoading.value = false; wxError.value = false; return }
  const req = ++wxReq
  wxLoading.value = true
  wxError.value = false
  try {
    const ctx = await getWeatherContext(c.lat, c.lng)
    if (req !== wxReq) return
    wxDays.value = ctx.days
    wxLoading.value = false
  } catch (e) {
    if (req !== wxReq) return
    wxError.value = true
    wxLoading.value = false
  }
}

async function loadOfficialWeather() {
  const f = currentField.value
  if (!f || !f.provinceCode) {
    officialWeather.value = null
    officialLoading.value = false
    officialError.value = false
    return
  }
  const req = ++officialReq
  officialLoading.value = true
  officialError.value = false
  try {
    const provinceName = await getProvinceName(f.provinceCode, 'en')
    if (req !== officialReq) return
    if (!provinceName) {
      officialWeather.value = null
      officialLoading.value = false
      officialError.value = true
      return
    }
    const weather = await getProvinceWeather(provinceName)
    if (req !== officialReq) return
    officialWeather.value = weather
    officialError.value = !weather
    officialLoading.value = false
  } catch (e) {
    if (req !== officialReq) return
    officialWeather.value = null
    officialError.value = true
    officialLoading.value = false
  }
}

const plantingText = computed(() => {
  const f = currentField.value
  if (!f || !f.plantingDate) return '\u2014'
  if (f.plantingDateSource === 'estimated') return f.plantingDate + ' (' + t('field.estimated_from_sat') + ')'
  return f.plantingDate
})
const harvestDateText = computed(() => {
  const f = currentField.value
  if (!f || !f.harvestDate) return t('field.harvest_not_set')
  return formatDate(f.harvestDate, state.preferredLanguage)
})
const addedText = computed(() => (currentField.value && currentField.value.createdAt ? new Date(currentField.value.createdAt).toLocaleDateString() : '\u2014'))
const areaHa = computed(() => (currentField.value ? getOrComputeArea(currentField.value) : 0))

async function render(data) {
  const ctx = chartCanvas.value.getContext('2d')
  if (chart) chart.destroy()
  if (chartResizeObs) { chartResizeObs.disconnect(); chartResizeObs = null }
  chart = new Chart(ctx, buildChartConfig(ctx, data, state.chartIndex, false, state.chartIndex === 'rvi' ? null : (date) => getStageAtDate(date), state.benchmarkValue))
  setInfoChart(chart)
  updateMarker()
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  if (chart) chart.resize()
  // Observe the canvas wrapper (not the whole card) so a wrapping chart header
  // correctly shrinks the plot area instead of letting the canvas overflow it.
  const wrap = chartCanvas.value && chartCanvas.value.closest('.chart-canvas-wrap')
  if (wrap) {
    let resizeTimer = null
    chartResizeObs = new ResizeObserver(() => {
      clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => { if (chart) chart.resize() }, 80)
    })
    chartResizeObs.observe(wrap)
  }
}

function updateMarker() {
  if (!chart) return
  const m = MONTHS[state.mainMonth]
  chart.options.plugins.currentDateMarker = {
    xValue: new Date(m.year, m.month - 1, 1).getTime(),
    label: formatMonthYear(m.year, m.month, state.preferredLanguage),
  }
  chart.update('none')
}

function onClose() {
  // Just hide the panel — keep the field selected/drawn so the map's edit
  // control and the field's clip stay active. Deselect happens via the card
  // (click again) or the sidebar delete action instead.
  state.infoPanelVisible = false
}

// Per-field JSON export. Passes the data already on screen (AIM, forecast,
// official weather, decision/season text) so the file matches the panel.
async function exportFieldJson() {
  const f = currentField.value
  if (!f || exportingField.value) return
  exportingField.value = true
  try {
    await downloadFieldJson(f, {
      status: heroStatus.value,
      confidence: conf.value,
      trend: state.chartData,
      forecast: wxDays.value,
      officialWeather: officialWeather.value,
      observations: observations.value,
      locationNames: locationNames.value,
      aim: aim.value,
      aimPhrase: aimPhrase.value,
      decision: decision.value,
      decisionText: decisionLocalized.value,
      season: season.value,
      seasonText: season.value
        ? { window: t(season.value.windowKey), tip: t(season.value.tipKey) }
        : null,
    })
    store.showToast(t('export.field_json_done'))
  } catch (e) {
    store.showToast(t('export.field_json_failed'))
  } finally {
    exportingField.value = false
  }
}

async function loadPhotos() {
  const field = currentField.value
  if (!field || !state.supabaseUser) { photos.value = []; return }
  try {
    const rows = await loadFieldPhotos(field.id)
    photos.value = rows.map((r) => ({ ...r, url: null, loading: true }))
    rows.forEach(async (r, i) => {
      try {
        const url = await createSignedPhotoUrl(r.storage_path)
        if (photos.value[i]) photos.value[i].url = url
      } catch (e) {
        // leave a dead thumb placeholder rather than breaking the panel
      } finally {
        if (photos.value[i]) photos.value[i].loading = false
      }
    })
  } catch (e) {
    photos.value = []
  }
}

// ── Phase 2: field checks + action/feedback log ────────────────────────────
async function loadObservations() {
  const field = currentField.value
  if (!field || !state.supabaseUser) { observations.value = []; obsLoading.value = false; return }
  const req = ++obsReq
  obsLoading.value = true
  try {
    const rows = await loadFieldObservations(field.id, 20)
    if (req !== obsReq) return
    observations.value = rows.map((r) => ({ ...r, url: null }))
    rows.forEach(async (r, i) => {
      if (!r.photo_path) return
      try {
        const url = await createSignedPhotoUrl(r.photo_path)
        if (req === obsReq && observations.value[i]) observations.value[i].url = url
      } catch (e) {
        // leave a thumbnail placeholder rather than breaking the panel
      }
    })
  } catch (e) {
    if (req === obsReq) observations.value = []
  } finally {
    if (req === obsReq) obsLoading.value = false
  }
}

async function loadLatestAction() {
  const field = currentField.value
  latestAction.value = null
  latestAlertId = null
  if (!field || !state.supabaseUser) return
  try {
    latestAction.value = await loadLatestFieldAction(field.id)
  } catch (e) {
    latestAction.value = null
  }
}

async function ensureLatestAlertId() {
  if (latestAlertId) return latestAlertId
  const field = currentField.value
  if (!field) return null
  try {
    latestAlertId = await getLatestAlertId(field.id)
  } catch (e) {
    latestAlertId = null
  }
  return latestAlertId
}

function decisionMeta() {
  const d = decision.value
  return {
    tier: d ? d.tier : null,
    actionKey: d && d.actions && d.actions[0] ? d.actions[0].key : null,
  }
}

async function logDecisionAction(status) {
  const field = currentField.value
  if (!field || !state.supabaseUser || actionBusy.value) return
  actionBusy.value = true
  try {
    const alertId = await ensureLatestAlertId()
    const meta = decisionMeta()
    const snoozeUntil = status === 'snoozed' ? new Date(Date.now() + 3 * 86400000).toISOString() : null
    await logFieldAction({
      fieldId: field.id,
      alertId,
      decisionTier: meta.tier,
      actionKey: meta.actionKey,
      status,
      snoozeUntil,
    })
    store.showToast(
      t(
        status === 'done'
          ? 'decision.logged_done'
          : status === 'snoozed'
            ? 'decision.logged_snoozed'
            : 'decision.logged_dismissed',
      ),
    )
    await loadLatestAction()
  } catch (e) {
    store.showToast(t('decision.action_failed'))
  } finally {
    actionBusy.value = false
  }
}

function openRatingReason() {
  ratingReason.value = ''
  ratingOpen.value = true
}

async function sendRating(useful) {
  const field = currentField.value
  if (!field || !state.supabaseUser || actionBusy.value) return
  actionBusy.value = true
  try {
    const alertId = await ensureLatestAlertId()
    const meta = decisionMeta()
    await logFieldAction({
      fieldId: field.id,
      alertId,
      decisionTier: meta.tier,
      actionKey: meta.actionKey,
      status: 'rated',
      useful,
      reason: useful ? null : ratingReason.value,
    })
    store.showToast(t('decision.thanks_feedback'))
    ratingOpen.value = false
    ratingReason.value = ''
  } catch (e) {
    store.showToast(t('decision.action_failed'))
  } finally {
    actionBusy.value = false
  }
}

function openPhoto(i) {
  state.photosLightboxIndex = i
}

function closePhoto() {
  state.photosLightboxIndex = null
}

function recentValue(geometry, index) {
  return new Promise((resolve) => {
    getRecentIndexValue(geometry, index, ({ value }) => resolve(value))
  })
}

function getRainfall(geometry) {
  return new Promise((resolve) => {
    getRainfallDetail(geometry, 21, ({ mm, buckets }) => resolve({ mm, buckets }))
  })
}

async function consultAi() {
  if (consultingAi.value) return
  const field = currentField.value
  if (!field) return
  if (!state.supabaseUser) {
    store.showToast(t('toast.sign_in_consult'))
    return
  }
  if (!state.eeReady) {
    store.showToast(t('toast.ee_loading'))
    return
  }
  if (noSceneData.value) {
    store.showToast(t('toast.no_scene'))
    return
  }
  const geom = field.geojson && (field.geojson.geometry || field.geojson)
  if (!geom || !geom.coordinates) {
    store.showToast(t('toast.cant_explain'))
    return
  }
  // Dynamic location from the stored polygon (centroid -> reverse geocode).
  // Best-effort: a lookup that fails or times out just leaves the AI to say
  // "in Cambodia" — never blocks the consult.
  let locationName = null
  try { locationName = await store.fieldLocationName(field) } catch (e) { locationName = null }
  const geometry = polygonGeometry(geom.coordinates)

  consultingAi.value = true
  aiExplanation.value = ''
  aiTruncated.value = false
  // When the viewer is reading THAT exact pinned date via Sentinel-1 radar
  // (cloud-blocked optical), the hero IS an RVI reading — the AI must explain
  // the radar proxy, not fetch a separate NDVI value for a cloud-blocked day.
  const heroObs = activeObservation.value
  const radarReading = heroObs && heroObs.isRadar && heroObs.value != null ? heroObs.value : null
  let ndviValue = null
  let rviValue = radarReading
  let lswiValue = null
  let rainfallMm = state.rainfallMm
  let rainfallBuckets = null
  try {
    const [ndvi, lswi, rain] = await Promise.all([
      recentValue(geometry, 'ndvi'),
      recentValue(geometry, 'lswi'),
      getRainfall(geometry),
    ])
    // Radar mode explains the RVI reading; a fresh NDVI (a different sensor and
    // often null on a cloud-blocked day) is not what the farmer is looking at.
    if (rviValue != null) ndviValue = null
    else ndviValue = ndvi
    lswiValue = lswi
    // The rain detail (total + weekly buckets) fetched here wins over the
    // whole-session total so the AI reads the rain PATTERN, not just the sum.
    if (rain && rain.mm != null) rainfallMm = rain.mm
    if (rain && Array.isArray(rain.buckets)) rainfallBuckets = rain.buckets
    else if (rainfallMm == null) rainfallMm = await getRainfall(geometry).then((r) => r.mm)
    if (ndviValue == null && rviValue == null) {
      consultingAi.value = false
      store.showToast(t('toast.no_sat_data'))
      return
    }
  } catch (e) {
    consultingAi.value = false
    store.showToast(t('toast.explain_failed'))
    return
  }

  let growthStage = null
  let dayCount = null
  if (field.plantingDate) {
    const days = Math.floor((new Date(asOfDate.value).getTime() - new Date(field.plantingDate).getTime()) / 86400000)
    if (days >= 0) {
      dayCount = days
      growthStage = store.getGrowthStage(days, currentField.value).stage
    }
  }
// Radar mode labels the reading honestly ("Radar (RVI) reading") so the
  // backend prompt/cache treats it as the radar proxy, never an optical grade.
  const healthStatus = rviValue != null
    ? 'Radar (RVI) reading'
    : (heroStatus.value && heroStatus.value.badgeText ? heroStatus.value.badgeText : '')
  const confidence = rviValue != null
    ? { tier: 'medium', reason: 'Radar (Sentinel-1) proxy — optical blocked by cloud' }
    : (conf.value && conf.value.tier ? conf.value : null)

  // Raw per-scene observation history for the open field (state.observations is
  // newest-first). Give the AI the actual dated series — NDVI, cloud %, status —
  // so it can reason about trend and cloud gaps, not just today's snapshot.
  // Capped to the latest 10 scenes to keep the prompt small.
  const observationHistory = Array.isArray(state.observations)
    ? state.observations
        .slice(0, 10)
        .map((o) => ({
          date: o.date || null,
          ndvi: typeof o.ndvi === 'number' && isFinite(o.ndvi) ? Number(o.ndvi.toFixed(2)) : null,
          cloudPct: o.cloudCover != null ? Math.round(o.cloudCover) : null,
          status: o.status || null,
        }))
        .filter((o) => o.date)
    : []

  // Last clearly-viewed optical reading (latest scene with < 40% cloud and a
  // real NDVI). The AI anchor for "when did we last really see the field?".
  let lastClearReading = null
  if (Array.isArray(state.observations)) {
    const clear = state.observations.find(
      (o) => o && o.date && typeof o.ndvi === 'number' && isFinite(o.ndvi) && o.cloudCover != null && o.cloudCover < 40,
    )
    if (clear) lastClearReading = { date: clear.date, ndvi: Number(clear.ndvi.toFixed(2)) }
  }

  // Cloud-resilience metadata for the AI: which sensor/mode produced the value
  // (so the model never calls radar RVI "NDVI" and never turns no_data into a
  // stress diagnosis). Falls back to optical when no pinned scene resolved.
  const s = state.selectedSceneStatus
  const aiSource = s && s.mode === 'radar' ? 'sentinel-1' : 'sentinel-2'
  const aiMode = s ? s.mode : 'optical'
  const aiDays = s && s.daysSinceObservation != null ? s.daysSinceObservation : null
  const aiReason =
    aiMode === 'no_data'
      ? (ndviValue == null ? 'cloud_blocked' : 'no_scene')
      : aiMode === 'radar'
        ? 'radar_read'
        : 'clear_optical'

  // Canonical NDVI status for the shared decision engine. Derived from the
  // NDVI value itself (not the active tab) so Consult AI stays consistent even
  // when opened from the NDWI/LSWI/RVI tabs.
  let statusKeyOut = 'unknown'
  if (rviValue != null) {
    statusKeyOut = 'unknown'
  } else if (ndviValue == null) {
    statusKeyOut = 'no_data'
  } else {
    const st = store.buildStatusObject(field, ndviValue, 'ndvi', asOfDate.value)
    const cls = st && st.badgeClass
    statusKeyOut = cls === 'stressed' ? 'stressed' : cls === 'moderate' ? 'below_expected' : cls === 'healthy' ? 'healthy' : 'unknown'
  }

  let token
  try {
    const session = await requireSession()
    token = session.access_token
  } catch (e) {
    consultingAi.value = false
    store.showToast(t('toast.sign_in_continue'))
    return
  }

  const postConsult = (accessToken) => fetch(CONSULT_AI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
    body: JSON.stringify({
        fieldId: field.id,
        ndviValue,
        rviValue,
        lswiValue,
        rainfallMm,
        rainfallBuckets,
        lastClearReading,
        status: healthStatus,
        // Canonical, untranslated status for the shared decision engine. The
        // display `status` above can be Khmer, so never grade from it.
        statusKey: statusKeyOut,
        forecastDays: wxDays.value,
        growthStage,
        dayCount,
        confidenceTier: confidence ? confidence.tier : null,
        confidenceReason: confidence ? confidence.reason : '',
        source: aiSource,
        mode: aiMode,
        observationAgeDays: aiDays,
        reason: aiReason,
        lang: state.preferredLanguage,
        observationHistory,
        // The clean, pixel-masked NDVI trend (fieldTrends is always NDVI) so
        // consult-ai applies the same cloud filter as the app decision card.
        ndviTrend: (fieldTrends[field.id] || []).map((p) => ({
          date: p.date,
          value: p.value,
          cloudPct: p.cloudPct,
          status: p.status,
        })),
        cropEnglish: field.cropEnglish || null,
        // Broad national planting/harvest windows for this crop. The model may
        // use it as context but must never let it change the DECISION block.
        cropCalendar: cropCalendar.value ? calendarSummaryForAI(cropCalendar.value) : null,
        locationName,
      }),
    })

  let res = await postConsult(token)
  if (res.status === 401) {
    // Stale/racy token captured just after sign-in (see requireSession). Force
    // a real refresh and retry once before surfacing the failure.
    const fresh = await refreshSession()
    res = await postConsult(fresh.access_token)
  }
  try {
    let body = null
    try { body = await res.json() } catch (e) {}
    if (res.status === 429 || (body && body.ok === false && body.error === 'daily_limit_reached')) {
      store.showToast(t('toast.daily_limit'))
      return
    }
    if (body && body.error === 'missing_data') {
      store.showToast(t('toast.no_sat_data'))
      return
    }
    if (body && body.ok && body.explanation) {
      aiExplanation.value = body.explanation
      aiTruncated.value = !!body.truncated
    } else {
      store.showToast(t('toast.explain_failed'))
    }
  } catch (e) {
    store.showToast(t('toast.explain_failed'))
  } finally {
    consultingAi.value = false
  }
}

watch(() => state.chartData, (data) => {
  if (data && state.infoPanelVisible) render(data)
})
watch(() => state.benchmarkValue, () => {
  if (state.chartData && state.infoPanelVisible) render(state.chartData)
})
watch(() => state.mainMonth, () => { updateMarker(); loadAim() })
watch(() => state.currentFieldId, () => { aiExplanation.value = ''; aiTruncated.value = false; photos.value = []; state.photosLightboxIndex = null; loadPhotos(); aim.value = null; aimDetailsOpen.value = false; loadAim(); observations.value = []; latestAction.value = null; latestAlertId = null; obsModalOpen.value = false; loadObservations(); loadLatestAction() })
// `loadAim` is intentionally NOT called here: the `currentFieldId` watcher
// above already loads it, and the async/in-flight guard de-dupes the rest.
watch(() => currentField.value && currentField.value.id, () => { loadWeather(); loadOfficialWeather() })
watch(() => currentField.value && currentField.value.provinceCode, () => loadOfficialWeather())
watch(() => state.infoPanelVisible, async (open) => {
  if (open && currentField.value) {
    loadPhotos()
    loadAim()
    loadObservations()
    loadLatestAction()
    if (state.chartData) {
      await nextTick()
      render(state.chartData)
    }
  }
})
// The card is skipped while EE isn't ready; load it the moment it becomes
// available (e.g. field opened during slow login auth/init).
watch(() => state.eeReady, (ready) => { if (ready) loadAim() })
// Re-resolve the scene-anchored status whenever the pinned observation date
// changes for the current field (re-clicking the same strip row, or a field
// switch that re-pins a date) so the sidebar always reflects the exact scene.
watch(() => state.selectedObservationDate, () => { if (isField.value) store.fetchSelectedSceneStatus() })

onBeforeUnmount(() => {
  if (chartResizeObs) { chartResizeObs.disconnect(); chartResizeObs = null }
  if (chart) { chart.destroy(); chart = null }
})
</script>