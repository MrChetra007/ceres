<template>
  <div class="topbar">
    <div class="topbar-left">
      <div class="brand-chip">
        <button class="brand-logo-btn" aria-label="Menu" @click="brandMenuClick">
          <img class="brand-logo" :src="logo1" alt="" />
        </button>
        <div class="brand-text">
          <span class="brand-name">{{ t('app.name') }}</span>
          <span class="brand-loc mono">BATTAMBANG · {{ fieldCountLabel }}</span>
        </div>
      </div>
      <div class="place-search">
        <i class="ti ti-search"></i>
        <input
          type="text"
          v-model="searchQuery"
          :placeholder="t('topbar.search_place')"
          @keydown.enter="doSearch"
        />
      </div>
      <button class="glass-pill locate-btn" :title="t('topbar.locate')" @click="store.locate()">
        <i class="ti ti-crosshair"></i>
      </button>
    </div>

    <div class="topbar-center">
      <button
        class="glass-pill"
        :class="{ active: state.compareMode }"
        :title="t('topbar.compare_title')"
        @click="state.compareMode = !state.compareMode"
      ><i class="ti ti-columns-3"></i><span class="pill-text">{{ t('topbar.compare') }}</span></button>
    </div>

    <div class="topbar-right">
      <template v-if="state.editingFieldId">
        <button class="glass-pill edit-commit" :title="t('field.save_edits')" @click="store.endFieldEdit()">
          <i class="ti ti-check"></i><span class="pill-text">{{ t('common.save') }}</span>
        </button>
        <button class="glass-pill" :title="t('field.cancel_edits')" @click="store.cancelFieldEdit()">
          <i class="ti ti-x"></i><span class="pill-text">{{ t('common.cancel') }}</span>
        </button>
      </template>

      <span class="topbar-desktop-controls">
        <button class="glass-pill icon" :title="t('topbar.my_fields')" @click="$emit('menu')">
          <i class="ti ti-list-details"></i>
        </button>

        <button v-if="state.supabaseUser" class="glass-pill plan-chip" :title="t('subs.plan_and_billing')" @click="openPlanBilling">
          <span class="plan-dot" :class="state.subscription.tier"></span>
          <span class="pill-text">{{ tierLabel }}</span>
        </button>

        <div class="settings-dropdown" ref="settingsWrap">
          <button class="glass-pill icon" :title="t('topbar.settings')" @click="toggleSettingsMenu">
            <i class="ti ti-dots-vertical"></i>
          </button>
          <div class="settings-menu" v-show="settingsOpen" @click.stop>
            <button v-if="state.supabaseUser" class="settings-item" @click="openPlanBilling">
              <i class="ti ti-crown"></i>{{ t('subs.plan_and_billing') }}
              <span class="tier-badge">{{ tierLabel }}</span>
            </button>
            <button v-if="state.role === 'extension_viewer' || state.role === 'super_admin'" class="settings-item" @click="openGovernment">
              <i class="ti ti-building-community"></i>{{ t('topbar.government') }}
            </button>
            <button v-if="state.role === 'super_admin'" class="settings-item" @click="openAdmin">
              <i class="ti ti-shield-lock"></i>{{ t('topbar.admin') }}
            </button>
            <button class="settings-item" @click="chooseExport('png')"><i class="ti ti-photo"></i>{{ t('topbar.export_png') }}</button>
            <button class="settings-item" @click="chooseExport('pdf')"><i class="ti ti-file-text"></i>{{ t('topbar.export_pdf') }}</button>
            <button v-if="state.currentFieldId" class="settings-item" @click="chooseExport('json')"><i class="ti ti-file-code"></i>{{ t('topbar.export_json') }}</button>
            <button class="settings-item" :class="{ on: state.telegramChatId }" @click="openTelegram">
              <i class="ti ti-brand-telegram"></i>{{ t('common.telegram_alerts') }}
              <span class="tg-status-dot" :class="{ on: state.telegramChatId }"></span>
            </button>
            <button class="settings-item" @click="state.helpVisible = true"><i class="ti ti-help"></i>{{ t('topbar.help') }}</button>
            <!-- PWA install item disabled while diagnosing production loading.
            <button class="settings-item" @click="installApp">
              <i class="ti ti-download"></i>{{ t('topbar.install_app') }}
            </button>
            -->
            <div class="settings-item lang-toggle">
              <i class="ti ti-language"></i>
              <span>{{ t('common.language') }}</span>
              <div class="lang-seg">
                <button :class="{ on: state.preferredLanguage === 'en' }" @click="setLang('en')">EN</button>
                <button :class="{ on: state.preferredLanguage === 'km' }" @click="setLang('km')">ខ្មែរ</button>
              </div>
            </div>
          </div>
        </div>

        <div
          v-if="state.supabaseUser || !state.authOverlayVisible"
          ref="userWrap"
          class="topbar-user"
          :class="{ 'menu-open': userMenuOpen }"
          :title="state.supabaseUser ? t('topbar.signed_in') : t('topbar.sign_in_sync')"
          @click="onUserClick"
        >
          <i class="ti ti-user"></i>
          <span class="user-email">{{ userLabel }}</span>
          <button v-if="state.supabaseUser" class="sign-out-btn" @click.stop="doSignOut">{{ t('common.sign_out') }}</button>
          <div class="topbar-user-menu" v-show="userMenuOpen" @click.stop>
            <span class="user-menu-email">{{ userLabel }}</span>
            <button v-if="state.supabaseUser" class="user-menu-item" @click="openPlanBilling">
              <i class="ti ti-crown"></i> {{ t('subs.plan_and_billing') }}
              <span class="user-menu-tier">{{ tierLabel }}</span>
            </button>
            <button v-if="state.supabaseUser" class="user-menu-item sign-out" @click="doSignOut">
              <i class="ti ti-logout"></i> {{ t('common.sign_out') }}
            </button>
          </div>
        </div>
      </span>

      <div class="hamburger-dropdown" ref="hamburgerWrap">
        <button class="glass-pill drawer-toggle" :title="t('topbar.settings')" @click="toggleHamburgerMenu" aria-label="Menu">
          <i class="ti ti-menu-2"></i>
        </button>
        <div class="settings-menu hamburger-menu" v-show="hamburgerOpen" @click.stop>
          <div class="hamburger-brand">
            <img class="brand-logo" :src="logo1" alt="" />
            <div class="brand-text">
              <span class="brand-name">{{ t('app.name') }}</span>
              <span class="brand-loc mono">BATTAMBANG · {{ fieldCountLabel }}</span>
            </div>
          </div>
          <div class="hamburger-divider"></div>
          <button class="settings-item" @click="openFields">
            <i class="ti ti-list-details"></i>{{ t('sidebar.monitored_fields') }}
          </button>
          <button class="settings-item" :title="t('topbar.locate')" @click="goCurrentLocation">
            <i class="ti ti-crosshair"></i>{{ t('topbar.locate') }}
          </button>
          <div class="hamburger-divider"></div>
          <div class="settings-item hamburger-account">
            <i class="ti ti-user"></i>
            <span>{{ userLabel }}</span>
          </div>
          <button class="settings-item" @click="openPlanBilling">
            <i class="ti ti-crown"></i>{{ t('subs.plan_and_billing') }}
            <span class="tier-badge">{{ tierLabel }}</span>
          </button>
          <button v-if="state.role === 'extension_viewer' || state.role === 'super_admin'" class="settings-item" @click="openGovernment">
            <i class="ti ti-building-community"></i>{{ t('topbar.government') }}
          </button>
          <button v-if="state.role === 'super_admin'" class="settings-item" @click="openAdmin">
            <i class="ti ti-shield-lock"></i>{{ t('topbar.admin') }}
          </button>
          <button
            class="settings-item"
            :class="{ on: state.compareMode }"
            :title="t('topbar.compare_title')"
            @click="toggleCompare"
          >
            <i class="ti ti-columns-3"></i>{{ t('topbar.compare') }}
            <i class="ti ti-check hamburger-check" v-if="state.compareMode"></i>
          </button>
          <div class="settings-item lang-toggle">
            <i class="ti ti-map"></i>
            <span>{{ t('band.base_layer') }}</span>
            <div class="lang-seg">
              <button :class="{ on: state.currentBase === 'street' }" @click="store.setBaseLayer('street')">{{ t('topbar.street') }}</button>
              <button :class="{ on: state.currentBase === 'satellite' }" @click="store.setBaseLayer('satellite')">{{ t('topbar.satellite') }}</button>
            </div>
          </div>
          <button class="settings-item" :title="t('topbar.export_png')" @click="chooseExport('png')">
            <i class="ti ti-photo"></i>{{ t('topbar.export_png') }}
          </button>
          <button class="settings-item" :title="t('topbar.export_pdf')" @click="chooseExport('pdf')">
            <i class="ti ti-file-text"></i>{{ t('topbar.export_pdf') }}
          </button>
          <button
            v-if="state.currentFieldId"
            class="settings-item"
            :title="t('topbar.export_json')"
            @click="chooseExport('json')"
          >
            <i class="ti ti-file-code"></i>{{ t('topbar.export_json') }}
          </button>
          <button
            class="settings-item"
            :class="{ on: state.telegramChatId }"
            :title="t('common.telegram_alerts')"
            @click="openTelegram"
          >
            <i class="ti ti-brand-telegram"></i>{{ t('common.telegram_alerts') }}
            <span class="tg-status-dot" :class="{ on: state.telegramChatId }"></span>
          </button>
          <button class="settings-item" :title="t('topbar.how_this_works')" @click="state.helpVisible = true">
            <i class="ti ti-help"></i>{{ t('topbar.help') }}
          </button>
          <div class="settings-item lang-toggle">
            <i class="ti ti-language"></i>
            <span>{{ t('common.language') }}</span>
            <div class="lang-seg">
              <button :class="{ on: state.preferredLanguage === 'en' }" @click="setLang('en')">EN</button>
              <button :class="{ on: state.preferredLanguage === 'km' }" @click="setLang('km')">ខ្មែរ</button>
            </div>
          </div>
          <div class="hamburger-divider"></div>
          <button v-if="state.supabaseUser" class="settings-item sign-out" @click="doSignOut">
            <i class="ti ti-logout"></i>{{ t('common.sign_out') }}
          </button>
          <button v-else class="settings-item" @click="store.showAuthOverlay()">
            <i class="ti ti-login"></i>{{ t('topbar.sign_in') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { state } from '../store'
import * as store from '../store'
import { useI18n } from '../i18n'
import logo1 from '../assets/logos-icons/logo1-opt.png'
// import { installApp as pwaInstallApp, showInstallHint } from '../services/pwa' // PWA disabled

const emit = defineEmits(['menu'])

const { t } = useI18n()

const fieldCountLabel = computed(() => {
  const n = state.fields.length
  if (n === 1) return '1 ' + t('app.monitored_field')
  return n + ' ' + t('app.monitored_fields')
})

const settingsOpen = ref(false)
const settingsWrap = ref(null)
const userWrap = ref(null)
const userMenuOpen = ref(false)
const searchQuery = ref('')
const hamburgerOpen = ref(false)
const hamburgerWrap = ref(null)

const userLabel = computed(() =>
  state.supabaseUser ? (state.supabaseUser.email || t('topbar.signed_in')) : t('topbar.sign_in')
)

const tierLabel = computed(() => {
  const map = { free: 'subs.free', individual: 'subs.individual', coop: 'subs.coop' }
  return t(map[state.subscription.tier] || 'subs.free')
})

function openPlanBilling() {
  userMenuOpen.value = false
  settingsOpen.value = false
  hamburgerOpen.value = false
  store.openPlanBillingModal()
}

// PWA install handler disabled while diagnosing production loading.
// async function installApp() {
//   const installed = await pwaInstallApp()
//   if (!installed) showInstallHint()
// }

function onUserClick(e) {
  if (e.target.classList.contains('sign-out-btn')) return
  settingsOpen.value = false
  if (state.supabaseUser) {
    userMenuOpen.value = !userMenuOpen.value
    return
  }
  store.showAuthOverlay()
}

function doSignOut() {
  userMenuOpen.value = false
  hamburgerOpen.value = false
  store.signOut()
}

function openTelegram() {
  userMenuOpen.value = false
  settingsOpen.value = false
  hamburgerOpen.value = false
  if (!state.supabaseUser) {
    store.showAuthOverlay()
    return
  }
  store.openTelegramModal()
}

function setLang(lang) {
  userMenuOpen.value = false
  settingsOpen.value = false
  hamburgerOpen.value = false
  store.setLanguage(lang)
}

function toggleSettingsMenu() {
  settingsOpen.value = !settingsOpen.value
  userMenuOpen.value = false
}

function toggleHamburgerMenu() {
  hamburgerOpen.value = !hamburgerOpen.value
  settingsOpen.value = false
  userMenuOpen.value = false
}

function brandMenuClick() {
  // On phones the logo collapses to an icon-only button that opens the drawer.
  if (window.matchMedia('(max-width: 480px)').matches) toggleHamburgerMenu()
}

function openFields() {
  hamburgerOpen.value = false
  emit('menu')
}

function openGovernment() {
  settingsOpen.value = false
  hamburgerOpen.value = false
  userMenuOpen.value = false
  store.goToGovernment()
}

function openAdmin() {
  settingsOpen.value = false
  hamburgerOpen.value = false
  userMenuOpen.value = false
  store.goToAdmin()
}

function goCurrentLocation() {
  hamburgerOpen.value = false
  store.locate()
}

function toggleCompare() {
  state.compareMode = !state.compareMode
}

function chooseExport(fmt) {
  settingsOpen.value = false
  hamburgerOpen.value = false
  if (fmt === 'png') store.exportChart()
  else if (fmt === 'pdf') store.exportPdf()
  else if (fmt === 'json') exportFieldJson()
}

async function exportFieldJson() {
  const field = state.fields.find((f) => f.id === state.currentFieldId)
  if (!field) return
  try {
    const { downloadFieldJson } = await import('../services/fieldExport')
    await downloadFieldJson(field)
    store.showToast(t('export.field_json_done'))
  } catch (e) {
    store.showToast(t('export.field_json_failed'))
  }
}

function doSearch() {
  store.searchPlace(searchQuery.value)
}

function onDocClick(e) {
  if (settingsWrap.value && !settingsWrap.value.contains(e.target)) {
    settingsOpen.value = false
  }
  if (userWrap.value && !userWrap.value.contains(e.target)) {
    userMenuOpen.value = false
  }
  if (hamburgerWrap.value && !hamburgerWrap.value.contains(e.target)) {
    hamburgerOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
})
</script>
