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

      <section v-else-if="tab === 'users'" class="admin-section">
        <div class="admin-toolbar">
          <div class="admin-search">
            <i class="ti ti-search"></i>
            <input
              v-model="usersSearch"
              :placeholder="t('admin.users.search')"
              @input="onUsersSearch"
            />
          </div>
          <button class="admin-refresh" :disabled="usersLoading" @click="loadUsers">
            <i class="ti ti-refresh"></i>{{ t('admin.refresh') }}
          </button>
        </div>

        <div v-if="usersLoading" class="admin-state">{{ t('admin.loading') }}</div>
        <div v-else-if="usersError" class="admin-state error">
          <span>{{ t('admin.users.error') }}</span>
          <button class="admin-refresh" @click="loadUsers">{{ t('admin.refresh') }}</button>
        </div>
        <div v-else-if="!users.length" class="admin-state">{{ t('admin.users.empty') }}</div>
        <div v-else class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>{{ t('admin.users.email') }}</th>
                <th>{{ t('admin.users.name') }}</th>
                <th>{{ t('admin.users.role') }}</th>
                <th>{{ t('admin.users.plan') }}</th>
                <th>{{ t('admin.users.fields') }}</th>
                <th>{{ t('admin.users.created') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in users" :key="row.id">
                <td class="mono admin-email">{{ row.email || '—' }}</td>
                <td>
                  <div>{{ row.full_name || '—' }}</div>
                  <div v-if="row.co_op_name" class="admin-sub">{{ row.co_op_name }}</div>
                </td>
                <td>
                  <select
                    class="admin-role-select"
                    :value="row.role"
                    :disabled="isSelf(row) || roleChanging === row.id"
                    @change="changeRole(row, $event)"
                  >
                    <option v-for="r in roleOptions" :key="r.value" :value="r.value">
                      {{ t(r.key) }}
                    </option>
                  </select>
                </td>
                <td>
                  <span class="admin-tier" :class="row.subscription_tier">
                    {{ t('subs.' + (row.subscription_tier || 'free')) }}
                  </span>
                  <span class="admin-sub">{{ row.subscription_status }}</span>
                </td>
                <td class="mono">{{ row.field_count }}</td>
                <td class="mono">{{ formatDateShort(row.created_at) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="usersTotal > usersPageSize" class="admin-pager">
          <button :disabled="usersOffset === 0 || usersLoading" @click="prevUsers">←</button>
          <span class="mono">{{ usersPage }} / {{ usersPages }}</span>
          <button :disabled="usersOffset + usersPageSize >= usersTotal || usersLoading" @click="nextUsers">→</button>
        </div>
      </section>

      <section v-else-if="tab === 'subscriptions'" class="admin-section">
        <div class="admin-toolbar">
          <div class="admin-search">
            <i class="ti ti-search"></i>
            <input
              v-model="usersSearch"
              :placeholder="t('admin.subs.search')"
              @input="onUsersSearch"
            />
          </div>
          <button class="admin-refresh" :disabled="usersLoading" @click="loadUsers">
            <i class="ti ti-refresh"></i>{{ t('admin.refresh') }}
          </button>
        </div>

        <div v-if="usersLoading" class="admin-state">{{ t('admin.loading') }}</div>
        <div v-else-if="usersError" class="admin-state error">
          <span>{{ t('admin.subs.error') }}</span>
          <button class="admin-refresh" @click="loadUsers">{{ t('admin.refresh') }}</button>
        </div>
        <div v-else-if="!users.length" class="admin-state">{{ t('admin.subs.empty') }}</div>
        <div v-else class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>{{ t('admin.subs.email') }}</th>
                <th>{{ t('admin.subs.tier') }}</th>
                <th>{{ t('admin.subs.status') }}</th>
                <th>{{ t('admin.subs.renews') }}</th>
                <th>{{ t('admin.subs.aois') }}</th>
                <th>{{ t('admin.subs.hectares') }}</th>
                <th>{{ t('admin.subs.ai') }}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in users" :key="row.id">
                <td>
                  <div class="mono admin-email">{{ row.email || '—' }}</div>
                  <div v-if="row.full_name || row.co_op_name" class="admin-sub">
                    {{ row.full_name || '' }}<span v-if="row.co_op_name"> · {{ row.co_op_name }}</span>
                  </div>
                </td>
                <td>
                  <span class="admin-tier" :class="row.subscription_tier">
                    {{ t('subs.' + (row.subscription_tier || 'free')) }}
                  </span>
                </td>
                <td>{{ t(statusKey(row.subscription_status)) }}</td>
                <td class="mono">{{ row.subscription_renews_at ? formatDateShort(row.subscription_renews_at) : '—' }}</td>
                <td class="mono">{{ row.max_aois }}</td>
                <td class="mono">{{ row.max_hectares }}</td>
                <td>{{ row.consult_ai_enabled ? t('admin.subs.on') : t('admin.subs.off') }}</td>
                <td>
                  <button class="admin-link-btn" @click="openSub(row)">
                    <i class="ti ti-edit"></i>{{ t('admin.subs.edit') }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="usersTotal > usersPageSize" class="admin-pager">
          <button :disabled="usersOffset === 0 || usersLoading" @click="prevUsers">←</button>
          <span class="mono">{{ usersPage }} / {{ usersPages }}</span>
          <button :disabled="usersOffset + usersPageSize >= usersTotal || usersLoading" @click="nextUsers">→</button>
        </div>
      </section>

      <section v-else-if="tab === 'fields'" class="admin-section">
        <div class="admin-toolbar">
          <div class="admin-search">
            <i class="ti ti-search"></i>
            <input
              v-model="fieldsSearch"
              :placeholder="t('admin.fields.search')"
              @input="onFieldsSearch"
            />
          </div>
          <button class="admin-refresh" :disabled="fieldsLoading" @click="loadFields">
            <i class="ti ti-refresh"></i>{{ t('admin.refresh') }}
          </button>
        </div>

        <div v-if="fieldsLoading" class="admin-state">{{ t('admin.loading') }}</div>
        <div v-else-if="fieldsError" class="admin-state error">
          <span>{{ t('admin.fields.error') }}</span>
          <button class="admin-refresh" @click="loadFields">{{ t('admin.refresh') }}</button>
        </div>
        <div v-else-if="!fields.length" class="admin-state">{{ t('admin.fields.empty') }}</div>
        <div v-else class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>{{ t('admin.fields.name') }}</th>
                <th>{{ t('admin.fields.owner') }}</th>
                <th>{{ t('admin.fields.area') }}</th>
                <th>{{ t('admin.fields.planting') }}</th>
                <th>{{ t('admin.fields.harvest') }}</th>
                <th>{{ t('admin.fields.location') }}</th>
                <th>{{ t('admin.fields.shared') }}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in fields" :key="row.id">
                <td>
                  <div>{{ row.name || '—' }}</div>
                  <div v-if="row.crop_name || row.crop_english" class="admin-sub">
                    {{ row.crop_name || '' }}<span v-if="row.crop_name && row.crop_english"> · </span>{{ row.crop_english || '' }}
                  </div>
                </td>
                <td class="mono">{{ row.owner_email || '—' }}</td>
                <td class="mono">{{ areaText(row) }}</td>
                <td class="mono">{{ row.planting_date || '—' }}</td>
                <td class="mono">{{ row.harvest_date || '—' }}</td>
                <td class="mono">{{ locationText(row) }}</td>
                <td>{{ row.share_with_authorities ? t('admin.subs.on') : t('admin.subs.off') }}</td>
                <td class="admin-row-actions">
                  <button class="admin-link-btn" @click="openField(row)">
                    <i class="ti ti-edit"></i>{{ t('admin.fields.edit') }}
                  </button>
                  <button
                    class="admin-link-btn danger"
                    :disabled="fieldDeleting === row.id"
                    @click="removeField(row)"
                  >
                    <i class="ti ti-trash"></i>{{ t('admin.fields.delete') }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="fieldsTotal > fieldsPageSize" class="admin-pager">
          <button :disabled="fieldsOffset === 0 || fieldsLoading" @click="prevFields">←</button>
          <span class="mono">{{ fieldsPage }} / {{ fieldsPages }}</span>
          <button :disabled="fieldsOffset + fieldsPageSize >= fieldsTotal || fieldsLoading" @click="nextFields">→</button>
        </div>
      </section>

      <section v-else-if="tab === 'crops'" class="admin-section">
        <div class="admin-toolbar">
          <div class="admin-search">
            <i class="ti ti-search"></i>
            <input v-model="cropsSearch" :placeholder="t('admin.crops.search')" />
          </div>
          <div class="admin-toolbar-actions">
            <button class="admin-run-btn" @click="newCrop">
              <i class="ti ti-plus"></i>{{ t('admin.crops.add') }}
            </button>
            <button class="admin-refresh" :disabled="cropsLoading" @click="loadCrops">
              <i class="ti ti-refresh"></i>{{ t('admin.refresh') }}
            </button>
          </div>
        </div>

        <div v-if="cropsLoading" class="admin-state">{{ t('admin.loading') }}</div>
        <div v-else-if="cropsError" class="admin-state error">
          <span>{{ t('admin.crops.error') }}</span>
          <button class="admin-refresh" @click="loadCrops">{{ t('admin.refresh') }}</button>
        </div>
        <div v-else-if="!filteredCrops.length" class="admin-state">{{ t('admin.crops.empty') }}</div>
        <div v-else class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>{{ t('admin.crops.name') }}</th>
                <th>{{ t('admin.crops.key') }}</th>
                <th>{{ t('admin.crops.category') }}</th>
                <th>{{ t('admin.crops.duration') }}</th>
                <th>{{ t('calendar.planting') }}</th>
                <th>{{ t('admin.crops.active') }}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in filteredCrops" :key="row.id">
                <td>
                  <div>{{ row.name_en }}</div>
                  <div v-if="row.name_kh" class="admin-sub">{{ row.name_kh }}</div>
                </td>
                <td class="mono">{{ row.key }}</td>
                <td>{{ row.category || '—' }}</td>
                <td class="mono">{{ cropDuration(row) }}</td>
                <td class="mono">{{ cropWindowsText(row.planting_windows) }}</td>
                <td>
                  <label class="admin-switch">
                    <input
                      type="checkbox"
                      :checked="row.active"
                      :disabled="cropToggling === row.id"
                      @change="toggleCrop(row)"
                    />
                    <span>{{ row.active ? t('admin.subs.on') : t('admin.subs.off') }}</span>
                  </label>
                </td>
                <td class="admin-row-actions">
                  <button class="admin-link-btn" @click="editCrop(row)">
                    <i class="ti ti-edit"></i>{{ t('admin.crops.edit') }}
                  </button>
                  <button class="admin-link-btn danger" @click="removeCrop(row)">
                    <i class="ti ti-trash"></i>{{ t('admin.crops.delete') }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-else-if="tab === 'alerts'" class="admin-section">
        <div class="admin-toolbar">
          <div class="admin-search">
            <i class="ti ti-search"></i>
            <input
              v-model="alertsSearch"
              :placeholder="t('admin.alerts.search')"
              @input="onAlertsSearch"
            />
          </div>
          <div class="admin-toolbar-actions">
            <button class="admin-run-btn" :disabled="workerRunning" @click="runWorker">
              <i class="ti ti-send"></i>{{ workerRunning ? t('admin.alerts.running') : t('admin.alerts.run') }}
            </button>
            <button class="admin-refresh" :disabled="alertsLoading" @click="loadAlerts">
              <i class="ti ti-refresh"></i>{{ t('admin.refresh') }}
            </button>
          </div>
        </div>

        <div v-if="alertsLoading" class="admin-state">{{ t('admin.loading') }}</div>
        <div v-else-if="alertsError" class="admin-state error">
          <span>{{ t('admin.alerts.error') }}</span>
          <button class="admin-refresh" @click="loadAlerts">{{ t('admin.refresh') }}</button>
        </div>
        <div v-else-if="!alerts.length" class="admin-state">{{ t('admin.alerts.empty') }}</div>
        <div v-else class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>{{ t('admin.alerts.when') }}</th>
                <th>{{ t('admin.alerts.field') }}</th>
                <th>{{ t('admin.alerts.owner') }}</th>
                <th>{{ t('admin.alerts.status') }}</th>
                <th>{{ t('admin.alerts.ndvi') }}</th>
                <th>{{ t('admin.alerts.telegram') }}</th>
                <th>{{ t('admin.alerts.message') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in alerts" :key="row.id">
                <td class="mono">{{ formatDateTime(row.sent_at) }}</td>
                <td>{{ row.field_name || '—' }}</td>
                <td class="mono">{{ row.owner_email || '—' }}</td>
                <td>{{ t(alertStatusKey(row.status)) }}</td>
                <td class="mono">{{ row.ndvi_value != null ? Number(row.ndvi_value).toFixed(3) : '—' }}</td>
                <td>{{ telegramText(row.telegram_sent) }}</td>
                <td class="admin-msg" :title="row.message || ''">{{ row.message || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="alertsTotal > alertsPageSize" class="admin-pager">
          <button :disabled="alertsOffset === 0 || alertsLoading" @click="prevAlerts">←</button>
          <span class="mono">{{ alertsPage }} / {{ alertsPages }}</span>
          <button :disabled="alertsOffset + alertsPageSize >= alertsTotal || alertsLoading" @click="nextAlerts">→</button>
        </div>
      </section>

      <section v-else-if="tab === 'audit'" class="admin-section">
        <div class="admin-toolbar">
          <span></span>
          <button class="admin-refresh" :disabled="auditLoading" @click="loadAudit">
            <i class="ti ti-refresh"></i>{{ t('admin.refresh') }}
          </button>
        </div>

        <div v-if="auditLoading" class="admin-state">{{ t('admin.loading') }}</div>
        <div v-else-if="auditError" class="admin-state error">
          <span>{{ t('admin.audit.error') }}</span>
          <button class="admin-refresh" @click="loadAudit">{{ t('admin.refresh') }}</button>
        </div>
        <div v-else-if="!audit.length" class="admin-state">{{ t('admin.audit.empty') }}</div>
        <div v-else class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>{{ t('admin.audit.when') }}</th>
                <th>{{ t('admin.audit.admin') }}</th>
                <th>{{ t('admin.audit.action') }}</th>
                <th>{{ t('admin.audit.target') }}</th>
                <th>{{ t('admin.audit.details') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in audit" :key="row.id">
                <td class="mono">{{ formatDateTime(row.created_at) }}</td>
                <td class="mono">{{ row.admin_email || '—' }}</td>
                <td>{{ row.action }}</td>
                <td>
                  <div>{{ row.target_type || '—' }}</div>
                  <div v-if="row.target_id" class="admin-sub mono">{{ shortId(row.target_id) }}</div>
                </td>
                <td class="admin-msg mono" :title="formatDetails(row.details)">{{ formatDetails(row.details) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="auditTotal > auditPageSize" class="admin-pager">
          <button :disabled="auditOffset === 0 || auditLoading" @click="prevAudit">←</button>
          <span class="mono">{{ auditPage }} / {{ auditPages }}</span>
          <button :disabled="auditOffset + auditPageSize >= auditTotal || auditLoading" @click="nextAudit">→</button>
        </div>
      </section>

      <section v-else class="admin-section">
        <div class="admin-placeholder">
          <i class="ti ti-tools"></i>
          <p>{{ t('admin.coming_soon') }}</p>
        </div>
      </section>

      <AdminSubscriptionModal
        v-if="subUser"
        :user="subUser"
        @close="subUser = null"
        @saved="onSubSaved"
      />

      <AdminFieldModal
        v-if="fieldRow"
        :field="fieldRow"
        @close="fieldRow = null"
        @saved="onFieldSaved"
      />

      <AdminCropModal
        v-if="cropModalOpen"
        :key="cropRow ? cropRow.id : 'new-crop'"
        :crop="cropRow"
        @close="cropModalOpen = false"
        @saved="onCropSaved"
      />
    </main>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { state } from '../../store'
import * as store from '../../store'
import { sb } from '../../services/supabase'
import {
  listUsers, setUserRole, listFields, deleteField, listAlerts, triggerAlertsWorker, listAuditLog,
  listCrops, setCropActive, deleteCrop,
} from '../../services/admin'
import { loadCropCatalogFromDb } from '../../services/cropCatalogApi'
import { monthLabel } from '../../services/cropCalendar'
import { useI18n } from '../../i18n'
import AdminSubscriptionModal from './AdminSubscriptionModal.vue'
import AdminFieldModal from './AdminFieldModal.vue'
import AdminCropModal from './AdminCropModal.vue'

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
  { id: 'crops', key: 'admin.tab_crops', icon: 'ti-plant-2' },
  { id: 'alerts', key: 'admin.tab_alerts', icon: 'ti-bell' },
  { id: 'audit', key: 'admin.tab_audit', icon: 'ti-history' },
]

// ── Users & roles ───────────────────────────────────────────────────────────
const roleOptions = [
  { value: 'farmer', key: 'admin.role_farmer' },
  { value: 'extension_viewer', key: 'admin.role_extension' },
  { value: 'super_admin', key: 'admin.role_super' },
]

const users = ref([])
const usersTotal = ref(0)
const usersLoading = ref(false)
const usersError = ref(false)
const usersSearch = ref('')
const usersOffset = ref(0)
const usersPageSize = 25
const roleChanging = ref(null)
const subUser = ref(null)
let usersReq = 0
let usersSearchTimer = null

const statusKeys = {
  active: 'admin.subs.status_active',
  trialing: 'admin.subs.status_trialing',
  past_due: 'admin.subs.status_past_due',
  canceled: 'admin.subs.status_canceled',
}

function statusKey(status) {
  return statusKeys[status] || status || '—'
}

// ── Fields ──────────────────────────────────────────────────────────────────
const fields = ref([])
const fieldsTotal = ref(0)
const fieldsLoading = ref(false)
const fieldsError = ref(false)
const fieldsSearch = ref('')
const fieldsOffset = ref(0)
const fieldsPageSize = 25
const fieldRow = ref(null)
const fieldDeleting = ref(null)
let fieldsReq = 0
let fieldsSearchTimer = null

const fieldsPage = computed(() => Math.floor(fieldsOffset.value / fieldsPageSize) + 1)
const fieldsPages = computed(() => Math.max(1, Math.ceil(fieldsTotal.value / fieldsPageSize)))

function areaText(row) {
  return row.area_ha != null ? Number(row.area_ha).toFixed(2) : '—'
}

function locationText(row) {
  const parts = [row.province_code, row.commune_code].filter(Boolean)
  return parts.length ? parts.join(' / ') : '—'
}

async function loadFields() {
  const req = ++fieldsReq
  fieldsLoading.value = true
  fieldsError.value = false
  try {
    const rows = await listFields({
      search: fieldsSearch.value.trim() || null,
      limit: fieldsPageSize,
      offset: fieldsOffset.value,
    })
    if (req !== fieldsReq) return
    fields.value = Array.isArray(rows) ? rows : []
    fieldsTotal.value = fields.value.length ? Number(fields.value[0].total_count || 0) : 0
  } catch (e) {
    if (req !== fieldsReq) return
    fields.value = []
    fieldsTotal.value = 0
    fieldsError.value = true
  } finally {
    if (req === fieldsReq) fieldsLoading.value = false
  }
}

function onFieldsSearch() {
  clearTimeout(fieldsSearchTimer)
  fieldsSearchTimer = setTimeout(() => {
    fieldsOffset.value = 0
    loadFields()
  }, 300)
}

function prevFields() {
  if (fieldsOffset.value <= 0) return
  fieldsOffset.value = Math.max(0, fieldsOffset.value - fieldsPageSize)
  loadFields()
}

function nextFields() {
  if (fieldsOffset.value + fieldsPageSize >= fieldsTotal.value) return
  fieldsOffset.value += fieldsPageSize
  loadFields()
}

function openField(row) {
  fieldRow.value = row
}

function onFieldSaved() {
  fieldRow.value = null
  store.showToast(t('admin.fields.saved'))
  loadFields()
  loadStats()
}

async function removeField(row) {
  if (fieldDeleting.value) return
  const ok = await store.askConfirm({
    title: t('admin.fields.delete'),
    message: t('admin.fields.delete_confirm', { name: row.name || row.id }),
    confirmText: t('common.delete'),
    danger: true,
  })
  if (!ok) return
  fieldDeleting.value = row.id
  try {
    await deleteField(row.id)
    store.showToast(t('admin.fields.deleted'))
    if (fields.value.length === 1 && fieldsOffset.value > 0) {
      fieldsOffset.value = Math.max(0, fieldsOffset.value - fieldsPageSize)
    }
    await loadFields()
    loadStats()
  } catch (e) {
    store.showToast(t('admin.fields.delete_failed'))
  } finally {
    fieldDeleting.value = null
  }
}

// ── Crop calendar ───────────────────────────────────────────────────────────
const crops = ref([])
const cropsLoading = ref(false)
const cropsError = ref(false)
const cropsSearch = ref('')
const cropModalOpen = ref(false)
const cropRow = ref(null)
const cropToggling = ref(null)
let cropsReq = 0

const filteredCrops = computed(() => {
  const q = cropsSearch.value.trim().toLowerCase()
  if (!q) return crops.value
  return crops.value.filter((c) =>
    [c.name_en, c.name_kh, c.key, c.id, c.category]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q)),
  )
})

function cropDuration(row) {
  const a = row.duration_min_days
  const b = row.duration_max_days
  if (a == null && b == null) return '—'
  if (a != null && b != null && b !== a) return a + '–' + b + 'd'
  return String(a != null ? a : b) + 'd'
}

function cropWindowsText(windows) {
  const parts = (Array.isArray(windows) ? windows : [])
    .map((w) => {
      if (w.start_month == null || w.end_month == null) return null
      return monthLabel(w.start_month, state.preferredLanguage) + '–' + monthLabel(w.end_month, state.preferredLanguage)
    })
    .filter(Boolean)
  return Array.from(new Set(parts)).join(', ') || '—'
}

async function loadCrops() {
  const req = ++cropsReq
  cropsLoading.value = true
  cropsError.value = false
  try {
    const rows = await listCrops()
    if (req !== cropsReq) return
    crops.value = Array.isArray(rows) ? rows : []
  } catch (e) {
    if (req !== cropsReq) return
    crops.value = []
    cropsError.value = true
  } finally {
    if (req === cropsReq) cropsLoading.value = false
  }
}

function newCrop() {
  cropRow.value = null
  cropModalOpen.value = true
}

function editCrop(row) {
  cropRow.value = row
  cropModalOpen.value = true
}

function onCropSaved() {
  cropModalOpen.value = false
  cropRow.value = null
  store.showToast(t('admin.crops.saved'))
  loadCrops()
  loadCropCatalogFromDb({ force: true }).catch(() => {})
  loadStats()
}

async function toggleCrop(row) {
  if (cropToggling.value) return
  cropToggling.value = row.id
  try {
    await setCropActive(row.id, !row.active)
    await loadCrops()
    loadCropCatalogFromDb({ force: true }).catch(() => {})
  } catch (e) {
    store.showToast(t('admin.crops.save_failed'))
  } finally {
    cropToggling.value = null
  }
}

async function removeCrop(row) {
  const ok = await store.askConfirm({
    title: t('admin.crops.delete'),
    message: t('admin.crops.delete_confirm', { name: row.name_en || row.id }),
    confirmText: t('common.delete'),
    danger: true,
  })
  if (!ok) return
  try {
    await deleteCrop(row.id)
    store.showToast(t('admin.crops.deleted'))
    await loadCrops()
    loadCropCatalogFromDb({ force: true }).catch(() => {})
    loadStats()
  } catch (e) {
    store.showToast(t('admin.crops.delete_failed'))
  }
}

const usersPage = computed(() => Math.floor(usersOffset.value / usersPageSize) + 1)
const usersPages = computed(() => Math.max(1, Math.ceil(usersTotal.value / usersPageSize)))

function isSelf(row) {
  return !!(state.supabaseUser && row && row.id === state.supabaseUser.id)
}

function formatDateShort(value) {
  if (!value) return '—'
  try {
    return new Date(value).toLocaleDateString(
      state.preferredLanguage === 'km' ? 'km-KH' : 'en',
      { year: 'numeric', month: 'short', day: 'numeric' },
    )
  } catch (e) {
    return '—'
  }
}

async function loadUsers() {
  const req = ++usersReq
  usersLoading.value = true
  usersError.value = false
  try {
    const rows = await listUsers({
      search: usersSearch.value.trim() || null,
      limit: usersPageSize,
      offset: usersOffset.value,
    })
    if (req !== usersReq) return
    users.value = Array.isArray(rows) ? rows : []
    usersTotal.value = users.value.length ? Number(users.value[0].total_count || 0) : 0
  } catch (e) {
    if (req !== usersReq) return
    users.value = []
    usersTotal.value = 0
    usersError.value = true
  } finally {
    if (req === usersReq) usersLoading.value = false
  }
}

function onUsersSearch() {
  clearTimeout(usersSearchTimer)
  usersSearchTimer = setTimeout(() => {
    usersOffset.value = 0
    loadUsers()
  }, 300)
}

function prevUsers() {
  if (usersOffset.value <= 0) return
  usersOffset.value = Math.max(0, usersOffset.value - usersPageSize)
  loadUsers()
}

function nextUsers() {
  if (usersOffset.value + usersPageSize >= usersTotal.value) return
  usersOffset.value += usersPageSize
  loadUsers()
}

async function changeRole(row, event) {
  const nextRole = event && event.target ? event.target.value : row.role
  if (!nextRole || nextRole === row.role) return
  if (isSelf(row)) {
    store.showToast(t('admin.users.cannot_change_self'))
    if (event && event.target) event.target.value = row.role
    return
  }

  const roleLabel = t((roleOptions.find((r) => r.value === nextRole) || {}).key || '.')
  const ok = await store.askConfirm({
    title: t('admin.users.role'),
    message: t('admin.users.confirm_role', { email: row.email || row.id, role: roleLabel }),
    confirmText: t('common.confirm'),
    danger: false,
  })
  if (!ok) {
    if (event && event.target) event.target.value = row.role
    return
  }

  roleChanging.value = row.id
  try {
    await setUserRole(row.id, nextRole)
    store.showToast(t('admin.users.role_updated'))
    await loadUsers()
  } catch (e) {
    store.showToast(t('admin.users.role_failed'))
    if (event && event.target) event.target.value = row.role
  } finally {
    roleChanging.value = null
  }
}

// ── Subscriptions ───────────────────────────────────────────────────────────
function openSub(row) {
  subUser.value = row
}

function onSubSaved() {
  subUser.value = null
  store.showToast(t('admin.subs.saved'))
  loadUsers()
  loadStats()
}

// ── Alerts ──────────────────────────────────────────────────────────────────
const alerts = ref([])
const alertsTotal = ref(0)
const alertsLoading = ref(false)
const alertsError = ref(false)
const alertsSearch = ref('')
const alertsOffset = ref(0)
const alertsPageSize = 25
const workerRunning = ref(false)
let alertsReq = 0
let alertsSearchTimer = null

const alertsPage = computed(() => Math.floor(alertsOffset.value / alertsPageSize) + 1)
const alertsPages = computed(() => Math.max(1, Math.ceil(alertsTotal.value / alertsPageSize)))

const alertStatusKeys = {
  healthy: 'gov.legend_healthy',
  below_expected: 'gov.legend_below',
  stressed: 'gov.legend_stressed',
  radar_flag: 'gov.legend_radar',
  no_data: 'gov.legend_no_data',
}

function alertStatusKey(status) {
  return alertStatusKeys[status] || status || '—'
}

function formatDateTime(value) {
  if (!value) return '—'
  try {
    return new Date(value).toLocaleString(
      state.preferredLanguage === 'km' ? 'km-KH' : 'en',
      { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
    )
  } catch (e) {
    return '—'
  }
}

function telegramText(value) {
  if (value === true) return t('admin.subs.on')
  if (value === false) return t('admin.subs.off')
  return '—'
}

async function loadAlerts() {
  const req = ++alertsReq
  alertsLoading.value = true
  alertsError.value = false
  try {
    const rows = await listAlerts({
      search: alertsSearch.value.trim() || null,
      limit: alertsPageSize,
      offset: alertsOffset.value,
    })
    if (req !== alertsReq) return
    alerts.value = Array.isArray(rows) ? rows : []
    alertsTotal.value = alerts.value.length ? Number(alerts.value[0].total_count || 0) : 0
  } catch (e) {
    if (req !== alertsReq) return
    alerts.value = []
    alertsTotal.value = 0
    alertsError.value = true
  } finally {
    if (req === alertsReq) alertsLoading.value = false
  }
}

function onAlertsSearch() {
  clearTimeout(alertsSearchTimer)
  alertsSearchTimer = setTimeout(() => {
    alertsOffset.value = 0
    loadAlerts()
  }, 300)
}

function prevAlerts() {
  if (alertsOffset.value <= 0) return
  alertsOffset.value = Math.max(0, alertsOffset.value - alertsPageSize)
  loadAlerts()
}

function nextAlerts() {
  if (alertsOffset.value + alertsPageSize >= alertsTotal.value) return
  alertsOffset.value += alertsPageSize
  loadAlerts()
}

async function runWorker() {
  if (workerRunning.value) return
  const ok = await store.askConfirm({
    title: t('admin.alerts.run'),
    message: t('admin.alerts.run_confirm'),
    confirmText: t('admin.alerts.run'),
    danger: false,
  })
  if (!ok) return
  workerRunning.value = true
  try {
    await triggerAlertsWorker()
    store.showToast(t('admin.alerts.run_queued'))
  } catch (e) {
    store.showToast(t('admin.alerts.run_failed'))
  } finally {
    workerRunning.value = false
  }
}

// ── Audit log ───────────────────────────────────────────────────────────────
const audit = ref([])
const auditTotal = ref(0)
const auditLoading = ref(false)
const auditError = ref(false)
const auditOffset = ref(0)
const auditPageSize = 50
let auditReq = 0

const auditPage = computed(() => Math.floor(auditOffset.value / auditPageSize) + 1)
const auditPages = computed(() => Math.max(1, Math.ceil(auditTotal.value / auditPageSize)))

function formatDetails(value) {
  if (value == null) return '—'
  try {
    return JSON.stringify(value)
  } catch (e) {
    return String(value)
  }
}

function shortId(value) {
  if (!value) return '—'
  return String(value).slice(0, 8)
}

async function loadAudit() {
  const req = ++auditReq
  auditLoading.value = true
  auditError.value = false
  try {
    const rows = await listAuditLog({ limit: auditPageSize, offset: auditOffset.value })
    if (req !== auditReq) return
    audit.value = Array.isArray(rows) ? rows : []
    auditTotal.value = audit.value.length ? Number(audit.value[0].total_count || 0) : 0
  } catch (e) {
    if (req !== auditReq) return
    audit.value = []
    auditTotal.value = 0
    auditError.value = true
  } finally {
    if (req === auditReq) auditLoading.value = false
  }
}

function prevAudit() {
  if (auditOffset.value <= 0) return
  auditOffset.value = Math.max(0, auditOffset.value - auditPageSize)
  loadAudit()
}

function nextAudit() {
  if (auditOffset.value + auditPageSize >= auditTotal.value) return
  auditOffset.value += auditPageSize
  loadAudit()
}

watch(tab, (next) => {
  if (next === 'users' || next === 'subscriptions') loadUsers()
  else if (next === 'fields') loadFields()
  else if (next === 'crops') loadCrops()
  else if (next === 'alerts') loadAlerts()
  else if (next === 'audit') loadAudit()
})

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

.admin-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}

.admin-search {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--panel, #12161d);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 10px;
  padding: 0 12px;
  min-width: 240px;
  flex: 1;
  max-width: 420px;
}

.admin-search .ti {
  color: var(--text-faint, #626c79);
}

.admin-search input {
  flex: 1;
  background: transparent;
  border: 0;
  outline: none;
  color: var(--text);
  padding: 10px 0;
  font-size: 13px;
}

.admin-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 14px;
  background: var(--panel, #12161d);
}

.admin-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  min-width: 720px;
}

.admin-table th {
  text-align: left;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-dim, #9aa4b1);
  padding: 12px 14px;
  border-bottom: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  white-space: nowrap;
}

.admin-table td {
  padding: 12px 14px;
  border-bottom: 1px solid var(--panel-border, rgba(255, 255, 255, 0.06));
  vertical-align: middle;
}

.admin-table tbody tr:last-child td {
  border-bottom: 0;
}

.admin-table tbody tr:hover {
  background: rgba(255, 255, 255, 0.02);
}

.admin-email {
  color: var(--text);
}

.admin-sub {
  display: block;
  color: var(--text-faint, #626c79);
  font-size: 11px;
  margin-top: 2px;
}

.admin-role-select {
  background: var(--panel-2, #171c24);
  color: var(--text);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 8px;
  padding: 6px 8px;
  font-size: 12px;
  cursor: pointer;
}

.admin-role-select:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.admin-tier {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--panel-2, #171c24);
  color: var(--text-dim, #9aa4b1);
}

.admin-tier.individual {
  background: var(--accent-dim, rgba(34, 201, 142, 0.16));
  color: var(--accent, #22c98e);
}

.admin-tier.coop {
  background: var(--amber-dim, rgba(245, 166, 35, 0.16));
  color: var(--amber, #f5a623);
}

.admin-pager {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 14px;
  color: var(--text-dim, #9aa4b1);
}

.admin-pager button {
  background: var(--panel-2, #171c24);
  color: var(--text);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 8px;
  width: 34px;
  height: 34px;
  cursor: pointer;
}

.admin-pager button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.admin-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--panel-2, #171c24);
  color: var(--text);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.admin-link-btn:hover {
  border-color: var(--accent, #22c98e);
  color: var(--accent, #22c98e);
}

.admin-link-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.admin-link-btn.danger:hover {
  border-color: var(--red, #ef5b5b);
  color: var(--red, #ef5b5b);
}

.admin-row-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.admin-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-dim, #9aa4b1);
  cursor: pointer;
}

.admin-switch input {
  accent-color: var(--accent, #22c98e);
}

.admin-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.admin-run-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--accent, #22c98e);
  color: #06251b;
  border: 1px solid transparent;
  border-radius: 10px;
  padding: 9px 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.admin-run-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.admin-msg {
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-dim, #9aa4b1);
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
