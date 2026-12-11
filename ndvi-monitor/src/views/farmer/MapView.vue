<template>
  <TopBar @menu="openDashboard" />
  <LeafletMap />
  <div v-if="state.loading" class="map-loading">
    <div ref="satLoaderEl" class="map-loader-lottie"></div>
  </div>

  <TimeControl />
  <MapLegend />
  <HealthZonePanel />

  <CollapsibleDrawer v-model="leftDrawerOpen" position="left" :width="300">
    <template #title><i class="ti ti-list-details"></i> {{ t('sidebar.monitored_fields') }}</template>
    <Sidebar />
  </CollapsibleDrawer>

  <CollapsibleDrawer v-model="state.infoPanelVisible" position="right" :width="360" no-header>
    <FieldDetailPanel />
  </CollapsibleDrawer>

  <CollapsibleBottomSheet v-model="state.observationsVisible">
    <ObservationsPanel />
    <div class="sheet-divider"></div>
    <BandPanel />
  </CollapsibleBottomSheet>

  <div id="status-bar" class="status-toast" :class="{ hidden: !state.statusText }">{{ state.statusText }}</div>

  <PresetEditor />
  <AoiEditor />
  <HelpModal />
  <ChartModal />
  <AuthOverlay />
  <DatePickerModal />
  <CropPickerModal />
  <FieldFormModal />
  <TelegramModal />
  <SettingsModal />
  <PaywallModal />
  <SpotlightTutorial :on-open-left="openLeftDrawer" :on-open-right="openRightDrawer" />

</template>

<script setup>
import { ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import lottie from 'lottie-web'
import satLoaderJson from '../../assets/animations/satellite_loader.json'
import { state } from '../../store'
import * as store from '../../store'
import TopBar from '../../components/TopBar.vue'
import LeafletMap from '../../components/LeafletMap.vue'
import TimeControl from '../../components/TimeControl.vue'
import BandPanel from '../../components/BandPanel.vue'
import MapLegend from '../../components/MapLegend.vue'
import HealthZonePanel from '../../components/HealthZonePanel.vue'
import CollapsibleDrawer from '../../components/CollapsibleDrawer.vue'
import CollapsibleBottomSheet from '../../components/CollapsibleBottomSheet.vue'
import Sidebar from '../../components/Sidebar.vue'
import FieldDetailPanel from '../../components/FieldDetailPanel.vue'
import ObservationsPanel from '../../components/ObservationsPanel.vue'
import PresetEditor from '../../components/PresetEditor.vue'
import AoiEditor from '../../components/AoiEditor.vue'
import HelpModal from '../../components/HelpModal.vue'
import ChartModal from '../../components/ChartModal.vue'
import AuthOverlay from '../../components/AuthOverlay.vue'
import DatePickerModal from '../../components/DatePickerModal.vue'
import CropPickerModal from '../../components/CropPickerModal.vue'
import FieldFormModal from '../../components/FieldFormModal.vue'
import TelegramModal from '../../components/TelegramModal.vue'
import SettingsModal from '../../components/SettingsModal.vue'
import PaywallModal from '../../components/PaywallModal.vue'
import SpotlightTutorial from '../../components/SpotlightTutorial.vue'
import { useI18n } from '../../i18n'

const { t } = useI18n()
const leftDrawerOpen = ref(false)
const satLoaderEl = ref(null)
let satAnim = null
let statusTimer = null

function openLeftDrawer() { leftDrawerOpen.value = true }
function openRightDrawer() { state.infoPanelVisible = true }

function destroySatAnim() {
  if (satAnim) {
    try { satAnim.destroy() } catch (e) {}
    satAnim = null
  }
}

// Render the Lottie "satellite" spinner while the map is loading a scene, and
// tear it down as soon as loading finishes so it never lingers over the map.
watch(() => state.loading, async (loading) => {
  if (!loading) { destroySatAnim(); return }
  await nextTick()
  if (!satLoaderEl.value) return
  destroySatAnim()
  satAnim = lottie.loadAnimation({
    container: satLoaderEl.value,
    renderer: 'svg',
    loop: true,
    autoplay: true,
    animationData: satLoaderJson,
  })
})

function openDashboard() {
  leftDrawerOpen.value = true
}

watch(leftDrawerOpen, (v) => {
  document.body.style.overflow = v ? 'hidden' : ''
  if (v && store.isMobileViewport()) {
    state.observationsVisible = false
    state.infoPanelVisible = false
  }
})

// Phones only show one surface at a time. Picking a field from the fields
// drawer closes that drawer so the detail drawer is the single thing on top.
watch(() => state.currentFieldId, (id) => {
  if (id && store.isMobileViewport()) leftDrawerOpen.value = false
})

// Opening the observations sheet closes the drawers underneath it.
watch(() => state.observationsVisible, (v) => {
  if (v && store.isMobileViewport()) {
    leftDrawerOpen.value = false
    state.infoPanelVisible = false
  }
})

// Each statusText update restarts the window, so the LAST message of a rapid
// burst still gets the full readable duration instead of a fraction of it.
watch(() => state.statusText, () => {
  clearTimeout(statusTimer)
  if (state.statusState === 'ready' && state.statusText) {
    statusTimer = setTimeout(() => { state.statusText = '' }, 4000)
  }
})

onMounted(() => {
  store.applyRangeFromUrl()
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.isDrawing) store.cancelDraw()
    else if (e.key === 'Escape' && state.isAoiDraw) store.cancelAoiDraw()
  })
})

onBeforeUnmount(() => {
  destroySatAnim()
  document.body.style.overflow = ''
})

watch(
  [() => state.observationsVisible, () => state.currentFieldId],
  ([visible, fieldId]) => {
    if (!visible) return
    if (!fieldId) { store.resetObservations(); return }
    store.fetchObservations()
  },
)
</script>
