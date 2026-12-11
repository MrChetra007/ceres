<template>
  <div class="admin-page">
    <header class="admin-top">
      <div class="admin-brand">
        <button class="admin-back" @click="goMap">
          <i class="ti ti-arrow-left"></i>
          <span>{{ t('admin.back_to_map') }}</span>
        </button>
        <div class="admin-title-wrap">
          <h1>{{ t('admin.title') }}</h1>
          <p>{{ t('admin.subtitle') }}</p>
        </div>
      </div>
      <div class="admin-actions">
        <div class="lang-seg">
          <button :class="{ on: state.preferredLanguage === 'en' }" @click="setLang('en')">EN</button>
          <button :class="{ on: state.preferredLanguage === 'km' }" @click="setLang('km')">ខ្មែរ</button>
        </div>
        <button class="admin-signout" @click="signOut">{{ t('common.sign_out') }}</button>
      </div>
    </header>

    <main class="admin-main">
      <nav class="admin-tabs">
        <button
          v-for="item in tabs"
          :key="item.id"
          class="admin-tab"
          :class="{ on: tab === item.id }"
          @click="tab = item.id"
        >
          <i class="ti" :class="item.icon"></i>
          <span>{{ t(item.key) }}</span>
        </button>
      </nav>

      <section v-if="tab === 'overview'" class="admin-section">
        <div v-if="loading" class="admin-state">{{ t('admin.loading') }}</div>
        <div v-else-if="error" class="admin-state error">
          <span>{{ t('admin.error') }}</span>
          <button class="admin-refresh" @click="loadStats">
            <i class="ti ti-refresh"></i>{{ t('admin.refresh') }}
          </button>
        </div>
        <div v-else class="admin-stats">
          <div class="admin-stat">
            <span class="admin-stat-label">{{ t('admin.stats_users') }}</span>
            <b class="admin-stat-value mono">{{ statValue('total_users') }}</b>
          </div>
          <div class="admin-stat">
            <span class="admin-stat-label">{{ t('admin.stats_fields') }}</span>
            <b class="admin-stat-value mono">{{ statValue('total_fields') }}</b>
          </div>
          <div class="admin-stat">
            <span class="admin-stat-label">{{ t('admin.stats_paid') }}</span>
            <b class="admin-stat-value mono">{{ statValue('paid_users') }}</b>
          </div>
          <div class="admin-stat">
            <span class="admin-stat-label">{{ t('admin.stats_alerts') }}</span>
            <b class="admin-stat-value mono">{{ statValue('alerts_24h') }}</b>
          </div>
          <div class="admin-stat">
            <span class="admin-stat-label">{{ t('admin.stats_admins') }}</span>
            <b class="admin-stat-value mono">{{ statValue('super_admins') }}</b>
          </div>
        </div>
      </section>

      <section v-else class="admin-section">
        <div class="admin-placeholder">
          <i class="ti ti-tools"></i>
          <p>{{ t('admin.coming_soon') }}</p>
        </div>
      </section>
    </main>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { state } from '../store'
import * as store from '../store'
import { sb } from '../services/supabase'
import { useI18n } from '../i18n'

const { t } = useI18n()

const tab = ref('overview')
const stats = ref(null)
const loading = ref(false)
const error = ref(false)
let statsReq = 0

const tabs = [
  { id: 'overview', key: 'admin.tab_overview', icon: 'ti-layout-dashboard' },
  { id: 'users', key: 'admin.tab_users', icon: 'ti-users' },
  { id: 'subscriptions', key: 'admin.tab_subscriptions', icon: 'ti-crown' },
  { id: 'fields', key: 'admin.tab_fields', icon: 'ti-map-2' },
  { id: 'alerts', key: 'admin.tab_alerts', icon: 'ti-bell' },
  { id: 'audit', key: 'admin.tab_audit', icon: 'ti-history' },
]

function statValue(key) {
  if (!stats.value) return '—'
  const v = stats.value[key]
  return v == null ? '—' : v
}

async function loadStats() {
  const req = ++statsReq
  loading.value = true
  error.value = false
  try {
    const { data, error: err } = await sb.rpc('admin_stats')
    if (err) throw err
    if (req !== statsReq) return
    const row = Array.isArray(data) ? data[0] : data
    stats.value = row || null
  } catch (e) {
    if (req !== statsReq) return
    stats.value = null
    error.value = true
  } finally {
    if (req === statsReq) loading.value = false
  }
}

function setLang(next) {
  store.setLanguage(next)
}

function goMap() {
  store.goToMap()
}

function signOut() {
  store.signOut()
}

onMounted(async () => {
  if (!state.supabaseUser) {
    store.goToMap()
    return
  }
  if (!state.roleLoaded) {
    await store.loadSubscription()
  }
  if (state.role !== 'super_admin') {
    store.goToMap()
    return
  }
  await loadStats()
})
</script>

<style scoped>
.admin-page {
  min-height: 100vh;
  background: var(--bg, #0b0f14);
  color: var(--text);
  padding-bottom: 40px;
}

.admin-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 24px;
  border-bottom: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  flex-wrap: wrap;
}

.admin-brand {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-wrap: wrap;
}

.admin-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--panel-2, #171c24);
  color: var(--text-dim, #9aa4b1);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 10px;
  padding: 8px 12px;
  cursor: pointer;
}

.admin-back:hover {
  color: var(--text);
  background: var(--panel, #12161d);
}

.admin-title-wrap h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
}

.admin-title-wrap p {
  margin: 2px 0 0;
  color: var(--text-dim, #9aa4b1);
  font-size: 13px;
}

.admin-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.admin-signout {
  background: var(--panel-2, #171c24);
  color: var(--text-dim, #9aa4b1);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 10px;
  padding: 8px 14px;
  cursor: pointer;
}

.admin-signout:hover {
  color: var(--text);
}

.admin-main {
  max-width: 1100px;
  margin: 0 auto;
  padding: 22px 24px;
}

.admin-tabs {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 20px;
}

.admin-tab {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: transparent;
  color: var(--text-dim, #9aa4b1);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 999px;
  padding: 9px 16px;
  cursor: pointer;
  font-size: 13px;
}

.admin-tab:hover {
  color: var(--text);
  border-color: var(--panel-border-strong, rgba(255, 255, 255, 0.14));
}

.admin-tab.on {
  background: var(--accent-dim, rgba(34, 201, 142, 0.16));
  color: var(--accent, #22c98e);
  border-color: transparent;
}

.admin-section {
  min-height: 220px;
}

.admin-state {
  color: var(--text-dim, #9aa4b1);
  padding: 40px 0;
  text-align: center;
}

.admin-state.error {
  color: var(--red, #ef5b5b);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.admin-refresh {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--panel-2, #171c24);
  color: var(--text);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 10px;
  padding: 8px 14px;
  cursor: pointer;
}

.admin-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 14px;
}

.admin-stat {
  background: var(--panel, #12161d);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 14px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.admin-stat-label {
  color: var(--text-dim, #9aa4b1);
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.admin-stat-value {
  font-size: 28px;
  font-weight: 700;
}

.admin-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  color: var(--text-dim, #9aa4b1);
  padding: 60px 0;
  background: var(--panel, #12161d);
  border: 1px dashed var(--panel-border-strong, rgba(255, 255, 255, 0.14));
  border-radius: 16px;
}

.admin-placeholder .ti {
  font-size: 26px;
}

.mono {
  font-family: 'JetBrains Mono', monospace;
}

@media (max-width: 640px) {
  .admin-top {
    padding: 16px;
  }
  .admin-main {
    padding: 16px;
  }
}
</style>
