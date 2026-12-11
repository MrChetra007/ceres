<template>
  <div class="acm-overlay" @click.self="close">
    <div class="acm-modal">
      <header class="acm-head">
        <div>
          <h2>{{ isNew ? t('admin.crops.modal_new') : t('admin.crops.modal_edit', { name: form.name_en || form.id }) }}</h2>
          <p>{{ t('admin.crops.modal_sub') }}</p>
        </div>
        <button class="acm-close" :title="t('admin.crops.cancel')" @click="close">
          <i class="ti ti-x"></i>
        </button>
      </header>

      <form class="acm-form" @submit.prevent="save">
        <div class="acm-section">
          <h3>{{ t('admin.crops.identity') }}</h3>
          <div class="acm-grid">
            <label class="acm-field">
              <span>{{ t('admin.crops.id') }}</span>
              <input v-model="form.id" type="text" :disabled="!isNew" placeholder="e.g. rice_aromatic" />
            </label>
            <label class="acm-field">
              <span>{{ t('admin.crops.key') }}</span>
              <input v-model="form.key" type="text" placeholder="e.g. rice" />
            </label>
            <label class="acm-field">
              <span>{{ t('admin.crops.name_en') }}</span>
              <input v-model="form.name_en" type="text" />
            </label>
            <label class="acm-field">
              <span>{{ t('admin.crops.name_kh') }}</span>
              <input v-model="form.name_kh" type="text" />
            </label>
            <label class="acm-field acm-span2">
              <span>{{ t('admin.crops.scientific') }}</span>
              <input v-model="form.scientific_name" type="text" />
            </label>
          </div>
        </div>

        <div class="acm-section">
          <h3>{{ t('admin.crops.classification') }}</h3>
          <div class="acm-grid">
            <label class="acm-field">
              <span>{{ t('admin.crops.category') }}</span>
              <input v-model="form.category" type="text" placeholder="cereal, vegetable, fruit..." />
            </label>
            <label class="acm-field">
              <span>{{ t('admin.crops.life_cycle') }}</span>
              <input v-model="form.life_cycle" type="text" placeholder="annual, perennial..." />
            </label>
            <label class="acm-field">
              <span>{{ t('admin.crops.confidence') }}</span>
              <select v-model="form.calendar_confidence">
                <option v-for="c in confidenceOptions" :key="c" :value="c">{{ t('calendar.confidence_' + c) }}</option>
              </select>
            </label>
            <label class="acm-field">
              <span>{{ t('admin.crops.sort_priority') }}</span>
              <input v-model="form.sort_priority" type="number" step="1" />
            </label>
            <label class="acm-check">
              <input v-model="form.active" type="checkbox" />
              <span>{{ t('admin.crops.active') }}</span>
            </label>
          </div>
        </div>

        <div class="acm-section">
          <h3>{{ t('admin.crops.timing') }}</h3>
          <div class="acm-grid">
            <label class="acm-field">
              <span>{{ t('admin.crops.duration_min') }}</span>
              <input v-model="form.duration_min_days" type="number" min="0" step="1" />
            </label>
            <label class="acm-field">
              <span>{{ t('admin.crops.duration_max') }}</span>
              <input v-model="form.duration_max_days" type="number" min="0" step="1" />
            </label>
            <label class="acm-field">
              <span>{{ t('admin.crops.years_min') }}</span>
              <input v-model="form.years_min" type="number" min="0" step="1" />
            </label>
            <label class="acm-field">
              <span>{{ t('admin.crops.years_max') }}</span>
              <input v-model="form.years_max" type="number" min="0" step="1" />
            </label>
          </div>
        </div>

        <div class="acm-section">
          <h3>{{ t('admin.crops.notes') }}</h3>
          <textarea v-model="form.notes" rows="3" :placeholder="t('admin.crops.notes_hint')"></textarea>
        </div>

        <div class="acm-section">
          <h3>{{ t('admin.crops.aliases') }}</h3>
          <div class="acm-grid">
            <label class="acm-field">
              <span>{{ t('admin.crops.aliases_en') }}</span>
              <input v-model="form.aliases_en" type="text" :placeholder="t('admin.crops.aliases_hint')" />
            </label>
            <label class="acm-field">
              <span>{{ t('admin.crops.aliases_km') }}</span>
              <input v-model="form.aliases_km" type="text" :placeholder="t('admin.crops.aliases_hint')" />
            </label>
          </div>
        </div>

        <div class="acm-section">
          <div class="acm-section-head">
            <h3>{{ t('admin.crops.planting_windows') }}</h3>
            <button type="button" class="acm-add" @click="addWindow(plantingWindows)">
              <i class="ti ti-plus"></i>{{ t('admin.crops.add_window') }}
            </button>
          </div>
          <WindowEditor
            :windows="plantingWindows"
            :months="monthOptions"
            :confidence-options="confidenceOptions"
            @remove="(i) => removeWindow(plantingWindows, i)"
          />
        </div>

        <div class="acm-section">
          <div class="acm-section-head">
            <h3>{{ t('admin.crops.harvest_windows') }}</h3>
            <button type="button" class="acm-add" @click="addWindow(harvestWindows)">
              <i class="ti ti-plus"></i>{{ t('admin.crops.add_window') }}
            </button>
          </div>
          <WindowEditor
            :windows="harvestWindows"
            :months="monthOptions"
            :confidence-options="confidenceOptions"
            @remove="(i) => removeWindow(harvestWindows, i)"
          />
        </div>

        <div v-if="error" class="acm-error">{{ error }}</div>

        <div class="acm-actions">
          <button type="button" class="acm-btn ghost" @click="close">{{ t('admin.crops.cancel') }}</button>
          <button type="submit" class="acm-btn primary" :disabled="saving">
            {{ saving ? t('admin.crops.saving') : t('admin.crops.save') }}
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup>
import { computed, h, ref, onMounted, onBeforeUnmount } from 'vue'
import { upsertCrop } from '../../services/admin'
import { monthLabel } from '../../services/cropCalendar'
import { useI18n } from '../../i18n'

const props = defineProps({
  crop: { type: Object, default: null },
})
const emit = defineEmits(['close', 'saved'])

const { t, lang } = useI18n()

const isNew = !props.crop

const confidenceOptions = ['high', 'medium', 'low']

function blankWindow() {
  return { season: '', start_month: '', end_month: '', confidence: '', note: '' }
}

function fromDbWindows(list) {
  return (Array.isArray(list) ? list : []).map((w) => ({
    season: w.season || '',
    start_month: w.start_month != null ? w.start_month : '',
    end_month: w.end_month != null ? w.end_month : '',
    confidence: w.confidence || '',
    note: w.note || '',
  }))
}

const form = ref({
  id: props.crop && props.crop.id ? props.crop.id : '',
  key: props.crop && props.crop.key ? props.crop.key : '',
  name_en: props.crop && props.crop.name_en ? props.crop.name_en : '',
  name_kh: props.crop && props.crop.name_kh ? props.crop.name_kh : '',
  scientific_name: props.crop && props.crop.scientific_name ? props.crop.scientific_name : '',
  category: props.crop && props.crop.category ? props.crop.category : '',
  life_cycle: props.crop && props.crop.life_cycle ? props.crop.life_cycle : '',
  duration_min_days: props.crop && props.crop.duration_min_days != null ? props.crop.duration_min_days : '',
  duration_max_days: props.crop && props.crop.duration_max_days != null ? props.crop.duration_max_days : '',
  years_min: props.crop && props.crop.years_min != null ? props.crop.years_min : '',
  years_max: props.crop && props.crop.years_max != null ? props.crop.years_max : '',
  calendar_confidence: props.crop && props.crop.calendar_confidence ? props.crop.calendar_confidence : 'low',
  sort_priority: props.crop && props.crop.sort_priority != null ? props.crop.sort_priority : 1000,
  active: props.crop ? !!props.crop.active : true,
  notes: Array.isArray(props.crop && props.crop.notes) ? props.crop.notes.join('\n') : '',
  aliases_en: Array.isArray(props.crop && props.crop.aliases_en) ? props.crop.aliases_en.join(', ') : '',
  aliases_km: Array.isArray(props.crop && props.crop.aliases_km) ? props.crop.aliases_km.join(', ') : '',
})

const plantingWindows = ref(fromDbWindows(props.crop && props.crop.planting_windows))
const harvestWindows = ref(fromDbWindows(props.crop && props.crop.harvest_windows))

const saving = ref(false)
const error = ref('')

const monthOptions = computed(() =>
  Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: monthLabel(i + 1, lang.value) })),
)

// Small inline render-function component for the window rows.
const WindowEditor = {
  props: {
    windows: { type: Array, required: true },
    months: { type: Array, required: true },
    confidenceOptions: { type: Array, required: true },
  },
  emits: ['remove'],
  setup(winProps, { emit: emitWindow }) {
    return () =>
      h(
        'div',
        { class: 'acm-windows' },
        winProps.windows.length
          ? winProps.windows.map((w, i) =>
              h('div', { class: 'acm-window-row', key: i }, [
                h('input', {
                  class: 'acm-win-season',
                  value: w.season,
                  placeholder: 'season',
                  onInput: (e) => (w.season = e.target.value),
                }),
                h(
                  'select',
                  {
                    class: 'acm-win-month',
                    value: w.start_month,
                    onChange: (e) => (w.start_month = e.target.value),
                  },
                  [
                    h('option', { value: '' }, '—'),
                    ...winProps.months.map((m) => h('option', { value: m.value }, m.label)),
                  ],
                ),
                h(
                  'select',
                  {
                    class: 'acm-win-month',
                    value: w.end_month,
                    onChange: (e) => (w.end_month = e.target.value),
                  },
                  [
                    h('option', { value: '' }, '—'),
                    ...winProps.months.map((m) => h('option', { value: m.value }, m.label)),
                  ],
                ),
                h(
                  'select',
                  {
                    class: 'acm-win-conf',
                    value: w.confidence,
                    onChange: (e) => (w.confidence = e.target.value),
                  },
                  [
                    h('option', { value: '' }, '—'),
                    ...winProps.confidenceOptions.map((c) =>
                      h('option', { value: c }, t('calendar.confidence_' + c)),
                    ),
                  ],
                ),
                h('input', {
                  class: 'acm-win-note',
                  value: w.note,
                  placeholder: t('admin.crops.window_note'),
                  onInput: (e) => (w.note = e.target.value),
                }),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'acm-win-remove',
                    title: t('admin.crops.remove_window'),
                    onClick: () => emitWindow('remove', i),
                  },
                  '×',
                ),
              ]),
            )
          : [h('p', { class: 'acm-window-empty' }, t('admin.crops.no_windows'))],
      )
  },
}

function addWindow(list) {
  list.push(blankWindow())
}

function removeWindow(list, index) {
  list.splice(index, 1)
}

function numOrNull(value) {
  if (value === '' || value == null) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function splitCsv(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function toWindows(list) {
  return (list || [])
    .map((w) => ({
      season: w.season ? String(w.season).trim() : null,
      start_month: numOrNull(w.start_month),
      end_month: numOrNull(w.end_month),
      confidence: w.confidence || null,
      note: w.note ? String(w.note).trim() : null,
    }))
    .filter((w) => w.start_month != null || w.end_month != null || w.season || w.note)
}

function validate() {
  if (!form.value.id.trim()) return t('admin.crops.id_required')
  if (!form.value.key.trim()) return t('admin.crops.key_required')
  if (!form.value.name_en.trim()) return t('admin.crops.name_required')
  const dMin = numOrNull(form.value.duration_min_days)
  const dMax = numOrNull(form.value.duration_max_days)
  if (dMin != null && dMax != null && dMin > dMax) return t('admin.crops.duration_invalid')
  return ''
}

function close() {
  if (saving.value) return
  emit('close')
}

async function save() {
  if (saving.value) return
  error.value = validate()
  if (error.value) return
  saving.value = true
  try {
    await upsertCrop({
      id: form.value.id.trim(),
      key: form.value.key.trim(),
      name_en: form.value.name_en.trim(),
      name_kh: form.value.name_kh.trim() || null,
      scientific_name: form.value.scientific_name.trim() || null,
      category: form.value.category.trim() || null,
      life_cycle: form.value.life_cycle.trim() || null,
      duration_min_days: numOrNull(form.value.duration_min_days),
      duration_max_days: numOrNull(form.value.duration_max_days),
      years_min: numOrNull(form.value.years_min),
      years_max: numOrNull(form.value.years_max),
      planting_windows: toWindows(plantingWindows.value),
      harvest_windows: toWindows(harvestWindows.value),
      notes: String(form.value.notes || '').split('\n').map((s) => s.trim()).filter(Boolean),
      aliases_en: splitCsv(form.value.aliases_en),
      aliases_km: splitCsv(form.value.aliases_km),
      calendar_confidence: form.value.calendar_confidence,
      active: !!form.value.active,
      sort_priority: numOrNull(form.value.sort_priority),
    })
    emit('saved')
  } catch (e) {
    error.value = (e && e.message) || t('admin.crops.save_failed')
  } finally {
    saving.value = false
  }
}

function onKeydown(e) {
  if (e.key === 'Escape') close()
}

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
.acm-overlay {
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

.acm-modal {
  width: 100%;
  max-width: 860px;
  max-height: 90vh;
  overflow-y: auto;
  background: var(--panel, #12161d);
  border: 1px solid var(--panel-border-strong, rgba(255, 255, 255, 0.14));
  border-radius: 18px;
  box-shadow: var(--shadow, 0 8px 32px rgba(0, 0, 0, 0.45));
  color: var(--text);
}

.acm-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 20px 22px;
  border-bottom: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
}

.acm-head h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.acm-head p {
  margin: 4px 0 0;
  color: var(--text-dim, #9aa4b1);
  font-size: 12px;
}

.acm-close {
  background: transparent;
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  color: var(--text-dim, #9aa4b1);
  border-radius: 8px;
  width: 32px;
  height: 32px;
  cursor: pointer;
}

.acm-form {
  padding: 8px 22px 22px;
}

.acm-section {
  border-top: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  padding: 16px 0;
}

.acm-section:first-of-type {
  border-top: 0;
}

.acm-section h3 {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-dim, #9aa4b1);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.acm-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.acm-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.acm-span2 {
  grid-column: 1 / -1;
}

.acm-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--text-dim, #9aa4b1);
}

.acm-field input,
.acm-field select {
  background: var(--panel-2, #171c24);
  color: var(--text);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 9px;
  padding: 9px 10px;
  font-size: 13px;
  outline: none;
}

.acm-field input:disabled {
  opacity: 0.65;
}

.acm-check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text);
  align-self: end;
  padding-bottom: 8px;
}

textarea {
  width: 100%;
  background: var(--panel-2, #171c24);
  color: var(--text);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 9px;
  padding: 9px 10px;
  font-size: 13px;
  outline: none;
  resize: vertical;
}

.acm-add {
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
}

.acm-error {
  color: var(--red, #ef5b5b);
  font-size: 12px;
  margin: 8px 0;
}

.acm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding-top: 12px;
}

.acm-btn {
  border-radius: 9px;
  padding: 9px 16px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
}

.acm-btn.ghost {
  background: transparent;
  color: var(--text-dim, #9aa4b1);
}

.acm-btn.primary {
  background: var(--accent, #22c98e);
  color: #06251b;
  border-color: transparent;
  font-weight: 600;
}

.acm-btn.primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* Window editor rows are rendered by a render function; these class names are
   still scoped because they live inside this component's DOM. */
:deep(.acm-windows) {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

:deep(.acm-window-row) {
  display: grid;
  grid-template-columns: 1.1fr 0.8fr 0.8fr 0.8fr 1.6fr auto;
  gap: 6px;
  align-items: center;
}

:deep(.acm-window-row input),
:deep(.acm-window-row select) {
  background: var(--panel-2, #171c24);
  color: var(--text);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 8px;
  padding: 7px 8px;
  font-size: 12px;
  min-width: 0;
  outline: none;
}

:deep(.acm-win-remove) {
  background: transparent;
  color: var(--red, #ef5b5b);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 8px;
  width: 28px;
  height: 28px;
  cursor: pointer;
}

:deep(.acm-window-empty) {
  margin: 0;
  font-size: 12px;
  color: var(--text-faint, #626c79);
}

@media (max-width: 720px) {
  .acm-grid {
    grid-template-columns: 1fr;
  }
  :deep(.acm-window-row) {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
