<template>
  <div class="subs-overlay" @click.self="close">
    <div class="subs-modal">
      <header class="subs-head">
        <div>
          <h2>{{ t('admin.subs.modal_title', { email: user.email || user.id }) }}</h2>
          <p v-if="user.full_name || user.co_op_name">
            {{ user.full_name || '' }}
            <span v-if="user.co_op_name">· {{ user.co_op_name }}</span>
          </p>
        </div>
        <button class="subs-close" :title="t('admin.subs.cancel')" @click="close">
          <i class="ti ti-x"></i>
        </button>
      </header>

      <form class="subs-form" @submit.prevent="save">
        <label class="subs-field">
          <span>{{ t('admin.subs.tier') }}</span>
          <select v-model="form.tier">
            <option v-for="o in tierOptions" :key="o.value" :value="o.value">{{ t(o.key) }}</option>
          </select>
        </label>

        <label class="subs-field">
          <span>{{ t('admin.subs.status') }}</span>
          <select v-model="form.status">
            <option v-for="o in statusOptions" :key="o.value" :value="o.value">{{ t(o.key) }}</option>
          </select>
        </label>

        <label class="subs-field">
          <span>{{ t('admin.subs.source') }}</span>
          <select v-model="form.source">
            <option v-for="o in sourceOptions" :key="o.value" :value="o.value">{{ t(o.key) }}</option>
          </select>
        </label>

        <label class="subs-field">
          <span>{{ t('admin.subs.renews_at') }}</span>
          <input v-model="form.renewsAt" type="datetime-local" />
        </label>

        <label class="subs-field">
          <span>{{ t('admin.subs.max_aois') }}</span>
          <input v-model="form.maxAois" type="number" min="1" step="1" />
        </label>

        <label class="subs-field">
          <span>{{ t('admin.subs.max_hectares') }}</span>
          <input v-model="form.maxHectares" type="number" min="0" step="0.1" />
        </label>

        <label class="subs-check">
          <input v-model="form.consultAi" type="checkbox" />
          <span>{{ t('admin.subs.consult_ai') }}</span>
        </label>

        <div v-if="error" class="subs-error">{{ t('admin.subs.save_failed') }}</div>

        <div class="subs-actions">
          <button type="button" class="subs-btn ghost" @click="close">{{ t('admin.subs.cancel') }}</button>
          <button type="submit" class="subs-btn primary" :disabled="saving">
            {{ saving ? t('admin.subs.saving') : t('admin.subs.save') }}
          </button>
        </div>
      </form>

      <section class="subs-history">
        <div class="subs-history-head">
          <h3>{{ t('admin.subs.history') }}</h3>
          <button class="subs-refresh" :title="t('admin.subs.refresh')" @click="loadHistory">
            <i class="ti ti-refresh"></i>
          </button>
        </div>

        <div v-if="historyLoading" class="subs-muted">{{ t('admin.loading') }}</div>
        <div v-else-if="historyError" class="subs-error">{{ t('admin.subs.history_error') }}</div>
        <template v-else>
          <div v-if="!billingEvents.length" class="subs-muted">{{ t('admin.subs.no_history') }}</div>
          <table v-else class="subs-table">
            <thead>
              <tr>
                <th>{{ t('admin.subs.when') }}</th>
                <th>{{ t('admin.subs.event') }}</th>
                <th>{{ t('admin.subs.tier') }}</th>
                <th>{{ t('admin.subs.source') }}</th>
                <th>{{ t('admin.subs.amount') }}</th>
                <th>{{ t('admin.subs.notes') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="e in billingEvents" :key="e.id">
                <td class="mono">{{ formatDate(e.created_at) }}</td>
                <td>{{ e.event_type }}</td>
                <td>{{ e.tier }}</td>
                <td>{{ e.source }}</td>
                <td class="mono">{{ e.amount != null ? e.amount + ' ' + (e.currency || '') : '—' }}</td>
                <td class="subs-notes">{{ e.notes || '—' }}</td>
              </tr>
            </tbody>
          </table>

          <h3 class="subs-subhead">{{ t('admin.subs.payments') }}</h3>
          <div v-if="!payments.length" class="subs-muted">{{ t('admin.subs.no_payments') }}</div>
          <table v-else class="subs-table">
            <thead>
              <tr>
                <th>{{ t('admin.subs.when') }}</th>
                <th>{{ t('admin.subs.tier') }}</th>
                <th>{{ t('admin.subs.amount') }}</th>
                <th>{{ t('admin.subs.status') }}</th>
                <th>{{ t('admin.subs.tran') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in payments" :key="p.id">
                <td class="mono">{{ formatDate(p.created_at) }}</td>
                <td>{{ p.tier }}</td>
                <td class="mono">{{ p.amount != null ? p.amount + ' ' + (p.currency || '') : '—' }}</td>
                <td>{{ p.status }}</td>
                <td class="mono subs-notes">{{ p.tran_id }}</td>
              </tr>
            </tbody>
          </table>
        </template>
      </section>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { state } from '../../store'
import { setSubscription, listBillingEvents, listPayments } from '../../services/admin'
import { useI18n } from '../../i18n'

const props = defineProps({
  user: { type: Object, required: true },
})
const emit = defineEmits(['close', 'saved'])

const { t } = useI18n()

const tierOptions = [
  { value: 'free', key: 'subs.free' },
  { value: 'individual', key: 'subs.individual' },
  { value: 'coop', key: 'subs.coop' },
]
const statusOptions = [
  { value: 'active', key: 'admin.subs.status_active' },
  { value: 'trialing', key: 'admin.subs.status_trialing' },
  { value: 'past_due', key: 'admin.subs.status_past_due' },
  { value: 'canceled', key: 'admin.subs.status_canceled' },
]
const sourceOptions = [
  { value: 'none', key: 'admin.subs.source_none' },
  { value: 'manual_grant', key: 'admin.subs.source_manual' },
  { value: 'aba_payway', key: 'admin.subs.source_aba' },
]

function toLocalInput(value) {
  if (!value) return ''
  const d = new Date(value)
  if (isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return (
    d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
  )
}

const form = ref({
  tier: props.user.subscription_tier || 'free',
  status: props.user.subscription_status || 'active',
  source: props.user.subscription_source || 'none',
  renewsAt: toLocalInput(props.user.subscription_renews_at),
  maxAois: props.user.max_aois != null ? props.user.max_aois : 1,
  maxHectares: props.user.max_hectares != null ? props.user.max_hectares : 0,
  consultAi: !!props.user.consult_ai_enabled,
})

const saving = ref(false)
const error = ref(false)

const billingEvents = ref([])
const payments = ref([])
const historyLoading = ref(false)
const historyError = ref(false)

function formatDate(value) {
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

function close() {
  if (saving.value) return
  emit('close')
}

function toNumberOrNull(value) {
  if (value === '' || value == null) return null
  const n = Number(value)
  return isNaN(n) ? null : n
}

async function save() {
  if (saving.value) return
  saving.value = true
  error.value = false
  try {
    await setSubscription({
      userId: props.user.id,
      tier: form.value.tier,
      status: form.value.status,
      source: form.value.source,
      renewsAt: form.value.renewsAt ? new Date(form.value.renewsAt).toISOString() : null,
      maxAois: toNumberOrNull(form.value.maxAois),
      maxHectares: toNumberOrNull(form.value.maxHectares),
      consultAi: !!form.value.consultAi,
    })
    emit('saved')
  } catch (e) {
    error.value = true
  } finally {
    saving.value = false
  }
}

async function loadHistory() {
  historyLoading.value = true
  historyError.value = false
  try {
    const [events, pays] = await Promise.all([
      listBillingEvents({ userId: props.user.id, limit: 10, offset: 0 }),
      listPayments({ userId: props.user.id, limit: 10, offset: 0 }),
    ])
    billingEvents.value = Array.isArray(events) ? events : []
    payments.value = Array.isArray(pays) ? pays : []
  } catch (e) {
    billingEvents.value = []
    payments.value = []
    historyError.value = true
  } finally {
    historyLoading.value = false
  }
}

function onKeydown(e) {
  if (e.key === 'Escape') close()
}

onMounted(() => {
  loadHistory()
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
})
</script>

<style scoped>
.subs-overlay {
  position: fixed;
  inset: 0;
  z-index: 120;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(3px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.subs-modal {
  width: 100%;
  max-width: 720px;
  max-height: 90vh;
  overflow-y: auto;
  background: var(--panel, #12161d);
  border: 1px solid var(--panel-border-strong, rgba(255, 255, 255, 0.14));
  border-radius: 18px;
  box-shadow: var(--shadow, 0 8px 32px rgba(0, 0, 0, 0.45));
  color: var(--text);
}

.subs-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 20px 22px;
  border-bottom: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
}

.subs-head h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.subs-head p {
  margin: 4px 0 0;
  color: var(--text-dim, #9aa4b1);
  font-size: 12px;
}

.subs-close {
  background: transparent;
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  color: var(--text-dim, #9aa4b1);
  border-radius: 8px;
  width: 32px;
  height: 32px;
  cursor: pointer;
}

.subs-close:hover {
  color: var(--text);
}

.subs-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  padding: 20px 22px;
}

.subs-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--text-dim, #9aa4b1);
}

.subs-field select,
.subs-field input {
  background: var(--panel-2, #171c24);
  color: var(--text);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 9px;
  padding: 9px 10px;
  font-size: 13px;
  outline: none;
}

.subs-check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text);
  grid-column: 1 / -1;
}

.subs-error {
  grid-column: 1 / -1;
  color: var(--red, #ef5b5b);
  font-size: 12px;
}

.subs-actions {
  grid-column: 1 / -1;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 4px;
}

.subs-btn {
  border-radius: 9px;
  padding: 9px 16px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
}

.subs-btn.ghost {
  background: transparent;
  color: var(--text-dim, #9aa4b1);
}

.subs-btn.ghost:hover {
  color: var(--text);
}

.subs-btn.primary {
  background: var(--accent, #22c98e);
  color: #06251b;
  border-color: transparent;
  font-weight: 600;
}

.subs-btn.primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.subs-history {
  padding: 6px 22px 22px;
  border-top: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
}

.subs-history-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 14px 0 10px;
}

.subs-history-head h3,
.subs-subhead {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.subs-subhead {
  margin-top: 18px;
}

.subs-refresh {
  background: var(--panel-2, #171c24);
  color: var(--text-dim, #9aa4b1);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 8px;
  width: 30px;
  height: 30px;
  cursor: pointer;
}

.subs-refresh:hover {
  color: var(--text);
}

.subs-muted {
  color: var(--text-faint, #626c79);
  font-size: 12px;
  padding: 10px 0;
}

.subs-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.subs-table th {
  text-align: left;
  color: var(--text-dim, #9aa4b1);
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 8px 8px;
  border-bottom: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  white-space: nowrap;
}

.subs-table td {
  padding: 8px 8px;
  border-bottom: 1px solid var(--panel-border, rgba(255, 255, 255, 0.06));
  vertical-align: top;
}

.subs-table tbody tr:last-child td {
  border-bottom: 0;
}

.subs-notes {
  color: var(--text-faint, #626c79);
  word-break: break-word;
}

.mono {
  font-family: 'JetBrains Mono', monospace;
}

@media (max-width: 600px) {
  .subs-form {
    grid-template-columns: 1fr;
  }
}
</style>
