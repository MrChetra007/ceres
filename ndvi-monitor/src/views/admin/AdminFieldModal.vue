<template>
  <div class="afm-overlay" @click.self="close">
    <div class="afm-modal">
      <header class="afm-head">
        <div>
          <h2>{{ t('admin.fields.modal_title', { name: field.name || field.id }) }}</h2>
          <p v-if="field.owner_email">
            {{ t('admin.fields.owner') }}: {{ field.owner_email }}
          </p>
        </div>
        <button class="afm-close" :title="t('admin.fields.cancel')" @click="close">
          <i class="ti ti-x"></i>
        </button>
      </header>

      <form class="afm-form" @submit.prevent="save">
        <label class="afm-field">
          <span>{{ t('admin.fields.name') }}</span>
          <input v-model="form.name" type="text" maxlength="120" />
        </label>

        <label class="afm-field">
          <span>{{ t('admin.fields.area') }}</span>
          <input :value="areaText" type="text" disabled />
        </label>

        <label class="afm-field">
          <span>{{ t('admin.fields.crop_name') }}</span>
          <input v-model="form.cropName" type="text" maxlength="80" />
        </label>

        <label class="afm-field">
          <span>{{ t('admin.fields.crop_key') }}</span>
          <input v-model="form.cropEnglish" type="text" maxlength="80" />
        </label>

        <label class="afm-field">
          <span>{{ t('admin.fields.planting') }}</span>
          <input v-model="form.plantingDate" type="date" />
        </label>

        <label class="afm-field">
          <span>{{ t('admin.fields.planting_source') }}</span>
          <select v-model="form.plantingDateSource">
            <option value="manual">{{ t('admin.fields.source_manual') }}</option>
            <option value="estimated">{{ t('admin.fields.source_estimated') }}</option>
          </select>
        </label>

        <label class="afm-field">
          <span>{{ t('admin.fields.harvest') }}</span>
          <input v-model="form.harvestDate" type="date" />
        </label>

        <div class="afm-location">
          <span class="afm-section">{{ t('admin.fields.location') }}</span>
          <AdminLocationPicker v-model="location" />
          <label v-if="location.commune_code" class="afm-consent">
            <input v-model="location.share_with_authorities" type="checkbox" />
            <span>{{ t('location.consent') }}</span>
          </label>
          <p v-else class="afm-hint">{{ t('location.consent_hint') }}</p>
        </div>

        <div v-if="error" class="afm-error">{{ errorText }}</div>

        <div class="afm-actions">
          <button type="button" class="afm-btn ghost" @click="close">{{ t('admin.fields.cancel') }}</button>
          <button type="submit" class="afm-btn primary" :disabled="saving">
            {{ saving ? t('admin.fields.saving') : t('admin.fields.save') }}
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import AdminLocationPicker from '../../components/AdminLocationPicker.vue'
import { updateField } from '../../services/admin'
import { useI18n } from '../../i18n'

const props = defineProps({
  field: { type: Object, required: true },
})
const emit = defineEmits(['close', 'saved'])

const { t } = useI18n()

const form = ref({
  name: props.field.name || '',
  cropName: props.field.crop_name || '',
  cropEnglish: props.field.crop_english || '',
  plantingDate: props.field.planting_date || '',
  plantingDateSource: props.field.planting_date_source || 'manual',
  harvestDate: props.field.harvest_date || '',
})

const location = ref({
  province_code: props.field.province_code || null,
  district_code: props.field.district_code || null,
  commune_code: props.field.commune_code || null,
  village_code: props.field.village_code || null,
  share_with_authorities: !!props.field.share_with_authorities,
})

const saving = ref(false)
const error = ref('')

const areaText = computed(() =>
  props.field.area_ha != null ? Number(props.field.area_ha).toFixed(2) + ' ha' : '—'
)
const errorText = computed(() => error.value || t('admin.fields.save_failed'))

// Clearing the commune clears consent (same rule as the field form).
watch(
  () => location.value.commune_code,
  (code) => {
    if (!code && location.value.share_with_authorities) {
      location.value.share_with_authorities = false
    }
  },
)

function emptyToNull(value) {
  const v = (value || '').trim()
  return v ? v : null
}

function validate() {
  if (!form.value.name || !form.value.name.trim()) return t('admin.fields.name_required')
  if (form.value.plantingDate && form.value.harvestDate && form.value.harvestDate < form.value.plantingDate) {
    return t('admin.fields.harvest_invalid')
  }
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
    await updateField({
      fieldId: props.field.id,
      name: form.value.name.trim(),
      cropName: emptyToNull(form.value.cropName),
      cropEnglish: emptyToNull(form.value.cropEnglish),
      plantingDate: emptyToNull(form.value.plantingDate),
      plantingDateSource: form.value.plantingDateSource || 'manual',
      harvestDate: emptyToNull(form.value.harvestDate),
      provinceCode: location.value.province_code || null,
      districtCode: location.value.district_code || null,
      communeCode: location.value.commune_code || null,
      villageCode: location.value.village_code || null,
      shareWithAuthorities: !!location.value.share_with_authorities,
    })
    emit('saved')
  } catch (e) {
    error.value = (e && e.message) || t('admin.fields.save_failed')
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
.afm-overlay {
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

.afm-modal {
  width: 100%;
  max-width: 680px;
  max-height: 90vh;
  overflow-y: auto;
  background: var(--panel, #12161d);
  border: 1px solid var(--panel-border-strong, rgba(255, 255, 255, 0.14));
  border-radius: 18px;
  box-shadow: var(--shadow, 0 8px 32px rgba(0, 0, 0, 0.45));
  color: var(--text);
}

.afm-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 20px 22px;
  border-bottom: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
}

.afm-head h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.afm-head p {
  margin: 4px 0 0;
  color: var(--text-dim, #9aa4b1);
  font-size: 12px;
}

.afm-close {
  background: transparent;
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  color: var(--text-dim, #9aa4b1);
  border-radius: 8px;
  width: 32px;
  height: 32px;
  cursor: pointer;
}

.afm-close:hover {
  color: var(--text);
}

.afm-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  padding: 20px 22px;
}

.afm-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--text-dim, #9aa4b1);
}

.afm-field input,
.afm-field select {
  background: var(--panel-2, #171c24);
  color: var(--text);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  border-radius: 9px;
  padding: 9px 10px;
  font-size: 13px;
  outline: none;
}

.afm-field input:disabled {
  opacity: 0.65;
}

.afm-location {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-top: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  padding-top: 14px;
}

.afm-section {
  font-size: 12px;
  color: var(--text-dim, #9aa4b1);
}

.afm-consent {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text);
}

.afm-hint {
  margin: 0;
  font-size: 11.5px;
  color: var(--text-faint, #626c79);
}

.afm-error {
  grid-column: 1 / -1;
  color: var(--red, #ef5b5b);
  font-size: 12px;
}

.afm-actions {
  grid-column: 1 / -1;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 4px;
}

.afm-btn {
  border-radius: 9px;
  padding: 9px 16px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
}

.afm-btn.ghost {
  background: transparent;
  color: var(--text-dim, #9aa4b1);
}

.afm-btn.ghost:hover {
  color: var(--text);
}

.afm-btn.primary {
  background: var(--accent, #22c98e);
  color: #06251b;
  border-color: transparent;
  font-weight: 600;
}

.afm-btn.primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 600px) {
  .afm-form {
    grid-template-columns: 1fr;
  }
}
</style>
