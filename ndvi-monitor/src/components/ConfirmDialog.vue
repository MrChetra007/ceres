<template>
  <Teleport to="body">
    <Transition name="confirm-fade">
      <div v-if="confirmDialog.visible" class="confirm-overlay" @click.self="cancel">
        <div class="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
          <div class="confirm-icon" :class="confirmDialog.danger ? 'danger' : 'info'">
            <i class="ti" :class="confirmDialog.danger ? 'ti-alert-triangle' : 'ti-help-circle'"></i>
          </div>
          <div class="confirm-body">
            <h3 v-if="confirmDialog.title" id="confirm-title">{{ confirmDialog.title }}</h3>
            <p v-if="confirmDialog.message">{{ confirmDialog.message }}</p>
          </div>
          <div class="confirm-actions">
            <button ref="cancelBtn" type="button" class="confirm-btn ghost" @click="cancel">
              {{ cancelText }}
            </button>
            <button
              type="button"
              class="confirm-btn"
              :class="confirmDialog.danger ? 'danger' : 'primary'"
              @click="ok"
            >
              {{ confirmText }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { confirmDialog, resolveConfirm } from '../store'
import { useI18n } from '../i18n'

const { t } = useI18n()
const cancelBtn = ref(null)

const cancelText = computed(() => confirmDialog.cancelText || t('common.cancel'))
const confirmText = computed(
  () => confirmDialog.confirmText || (confirmDialog.danger ? t('common.delete') : t('common.confirm')),
)

function ok() {
  resolveConfirm(true)
}

function cancel() {
  resolveConfirm(false)
}

function onKeydown(e) {
  if (!confirmDialog.visible) return
  if (e.key === 'Escape') {
    e.preventDefault()
    cancel()
  }
}

watch(
  () => confirmDialog.visible,
  async (open) => {
    if (open) {
      await nextTick()
      if (cancelBtn.value) cancelBtn.value.focus()
    }
  },
)

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
.confirm-overlay {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(3, 8, 12, 0.62);
  backdrop-filter: blur(4px);
}

.confirm-card {
  width: 100%;
  max-width: 420px;
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 14px;
  padding: 22px;
  background: var(--panel, #12161d);
  border: 1px solid var(--panel-border-strong, rgba(255, 255, 255, 0.14));
  border-radius: 18px;
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.55);
  color: var(--text, #eef1f4);
}

.confirm-icon {
  width: 40px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  font-size: 20px;
}

.confirm-icon.danger {
  background: var(--red-dim, rgba(239, 91, 91, 0.16));
  color: var(--red, #ef5b5b);
}

.confirm-icon.info {
  background: var(--accent-dim, rgba(34, 201, 142, 0.16));
  color: var(--accent, #22c98e);
}

.confirm-body {
  min-width: 0;
}

.confirm-body h3 {
  margin: 2px 0 6px;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.3;
}

.confirm-body p {
  margin: 0;
  color: var(--text-dim, #9aa4b1);
  font-size: 13px;
  line-height: 1.5;
}

.confirm-actions {
  grid-column: 1 / -1;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 8px;
}

.confirm-btn {
  border-radius: 10px;
  padding: 9px 18px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.confirm-btn.ghost {
  background: transparent;
  color: var(--text-dim, #9aa4b1);
}

.confirm-btn.ghost:hover {
  background: var(--panel-2, #171c24);
  color: var(--text, #eef1f4);
}

.confirm-btn.danger {
  background: var(--red, #ef5b5b);
  color: #fff;
  border-color: transparent;
}

.confirm-btn.danger:hover {
  filter: brightness(1.08);
}

.confirm-btn.primary {
  background: var(--accent, #22c98e);
  color: #06251b;
  border-color: transparent;
}

.confirm-btn.primary:hover {
  filter: brightness(1.05);
}

.confirm-btn:focus-visible {
  outline: 2px solid var(--accent, #22c98e);
  outline-offset: 2px;
}

/* Motion */
.confirm-fade-enter-active,
.confirm-fade-leave-active {
  transition: opacity 0.18s ease;
}

.confirm-fade-enter-from,
.confirm-fade-leave-to {
  opacity: 0;
}

.confirm-fade-enter-active .confirm-card,
.confirm-fade-leave-active .confirm-card {
  transition: transform 0.18s ease, opacity 0.18s ease;
}

.confirm-fade-enter-from .confirm-card,
.confirm-fade-leave-to .confirm-card {
  transform: translateY(8px) scale(0.97);
  opacity: 0;
}

@media (max-width: 480px) {
  .confirm-card {
    padding: 18px;
  }
  .confirm-actions {
    flex-direction: column-reverse;
  }
  .confirm-actions .confirm-btn {
    width: 100%;
  }
}
</style>
