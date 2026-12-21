<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { ROUTES, navigateRoute } from '../core/routes'
import { addNote, removeNote, state, touchNote } from '../core/store'
import { askConfirm, toast } from '../core/ui'

const MAX_TITLE = 128
const MAX_CONTENT = 20000

const selectedId = ref('')
const contentEl = ref(null)

const selectedNote = computed(() => {
  if (!state.notes.length) return null
  return state.notes.find((note) => note.id === selectedId.value) || state.notes[0]
})

watch(() => selectedNote.value && selectedNote.value.id, (id) => {
  if (id) selectedId.value = id
}, { immediate: true })

function selectNote(note) {
  selectedId.value = note.id
}

async function createNote() {
  const note = addNote()
  selectedId.value = note.id
  await nextTick()
  if (contentEl.value) contentEl.value.focus()
}

function onTitleInput(note, event) {
  const value = event.target.value.slice(0, MAX_TITLE)
  if (event.target.value !== value) event.target.value = value
  note.title = value
  touchNote(note)
}

function onContentInput(note, event) {
  const value = event.target.value.slice(0, MAX_CONTENT)
  if (event.target.value !== value) event.target.value = value
  note.content = value
  touchNote(note)
}

function noteLabel(note) {
  if (note.title && note.title.trim()) return note.title.trim()
  const first = (note.content || '').split('\n').map((line) => line.trim()).find(Boolean)
  return first ? first.slice(0, 24) : '无标题便签'
}

function notePreview(note) {
  const text = (note.content || '').replace(/\s+/g, ' ').trim()
  return text ? text.slice(0, 48) : '暂无内容'
}

function formatTime(ms) {
  const date = new Date(Number(ms) || 0)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const hm = pad(date.getHours()) + ':' + pad(date.getMinutes())
  if (date.toDateString() === now.toDateString()) return hm
  const md = pad(date.getMonth() + 1) + '-' + pad(date.getDate())
  if (date.getFullYear() === now.getFullYear()) return md + ' ' + hm
  return date.getFullYear() + '-' + md
}

function deleteNote(note) {
  if (!note) return
  askConfirm({
    title: '删除便签',
    message: '确定删除「' + noteLabel(note) + '」吗？删除后会同步到其它设备，且无法恢复。',
    okLabel: '删除',
    danger: true,
    onOk: () => {
      removeNote(note.id)
      if (selectedId.value === note.id) selectedId.value = state.notes.length ? state.notes[0].id : ''
      toast('便签已删除')
    }
  })
}

function goHome() {
  navigateRoute(ROUTES.home)
}
</script>

<template>
  <div class="note-page">
    <header class="note-topbar">
      <div class="brand"><span class="brand-dot" aria-hidden="true"></span>WayMarkTag</div>
      <div class="top-actions">
        <button type="button" class="icon-btn" title="返回首页" aria-label="返回首页" @click="goHome">
          <svg class="od-icon icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="m11 6-6 6 6 6"/></svg>
          <span class="btn-label">返回首页</span>
        </button>
      </div>
    </header>

    <main class="note-main">
      <aside class="note-side" aria-label="便签列表">
        <div class="note-side-head">
          <h1>便签</h1>
          <button type="button" class="btn btn-primary note-new" @click="createNote">
            <svg class="od-icon icon-14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
            <span>新建</span>
          </button>
        </div>

        <div v-if="state.notes.length" class="note-list">
          <button
            v-for="note in state.notes"
            :key="note.id"
            type="button"
            class="note-item"
            :class="{ 'is-active': selectedNote && selectedNote.id === note.id }"
            @click="selectNote(note)"
          >
            <span class="note-item-title">{{ noteLabel(note) }}</span>
            <span class="note-item-preview">{{ notePreview(note) }}</span>
            <span class="note-item-time">{{ formatTime(note.updatedAt) }}</span>
          </button>
        </div>
        <div v-else class="note-side-empty">还没有便签</div>
      </aside>

      <section class="note-editor" aria-label="便签编辑">
        <template v-if="selectedNote">
          <div class="note-editor-head">
            <input
              class="note-title-input"
              type="text"
              :maxlength="MAX_TITLE"
              placeholder="标题（可选）"
              autocomplete="off"
              spellcheck="false"
              :value="selectedNote.title"
              @input="onTitleInput(selectedNote, $event)"
            >
            <button type="button" class="note-del-btn" title="删除便签" aria-label="删除便签" @click="deleteNote(selectedNote)">
              <svg class="od-icon icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="m6 7 1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M10 11v6M14 11v6"/></svg>
            </button>
          </div>
          <textarea
            ref="contentEl"
            class="note-content"
            placeholder="随手写点什么…"
            spellcheck="false"
            :maxlength="MAX_CONTENT"
            :value="selectedNote.content"
            @input="onContentInput(selectedNote, $event)"
          ></textarea>
          <div class="note-foot">
            <span class="note-foot-dot" aria-hidden="true"></span>
            <span>已自动保存 · 多端同步</span>
            <span class="note-count">{{ selectedNote.content.length }} 字</span>
          </div>
        </template>

        <div v-else class="note-editor-empty">
          <svg class="od-icon icon-20 note-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h14a1 1 0 0 1 1 1v10l-5 5H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z"/><path d="M15 20v-4a1 1 0 0 1 1-1h4"/><path d="M8 9h8M8 13h5"/></svg>
          <p>还没有便签，点击「新建」随手写点什么吧。</p>
          <button type="button" class="btn btn-primary" @click="createNote">新建便签</button>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.note-page {
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  padding: 18px clamp(16px, 4vw, 40px) 20px;
}

.note-topbar {
  width: 100%;
  max-width: 1000px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.note-main {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  max-width: 1000px;
  margin: 18px auto 0;
  display: grid;
  grid-template-columns: 270px minmax(0, 1fr);
  gap: 16px;
}

.note-side,
.note-editor {
  min-height: 0;
  border: 1px solid var(--stroke);
  border-radius: 20px;
  background: var(--glass);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  box-shadow: var(--shadow);
}

.note-side {
  display: flex;
  flex-direction: column;
  padding: 14px 12px 12px;
}

.note-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 4px 10px;
}

.note-side-head h1 {
  font-size: 16px;
  font-weight: 650;
  letter-spacing: 0.01em;
}

.note-new {
  height: 32px;
  padding: 0 11px;
  border-radius: 9px;
  font-size: 12.5px;
  gap: 4px;
}

.note-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-right: 2px;
}

.note-list::-webkit-scrollbar { width: 6px; }
.note-list::-webkit-scrollbar-thumb { background: var(--stroke); border-radius: 999px; }

.note-item {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 9px 11px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: transparent;
  text-align: left;
  transition: background var(--dur) var(--ease), border-color var(--dur) var(--ease);
}

@media (hover: hover) {
  .note-item:hover { background: var(--tile-hover); }
}

.note-item.is-active {
  background: var(--accent-soft);
  border-color: var(--stroke-strong);
}

.note-item-title {
  max-width: 100%;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.note-item-preview {
  max-width: 100%;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-3);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.note-item-time {
  font-size: 11px;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

.note-side-empty {
  flex: 1 1 auto;
  display: grid;
  place-items: center;
  color: var(--text-3);
  font-size: 13px;
}

.note-editor {
  display: flex;
  flex-direction: column;
  padding: 16px 20px 12px;
}

.note-editor-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--stroke);
}

.note-title-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 38px;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: var(--text);
  font-size: 19px;
  font-weight: 650;
  letter-spacing: -0.01em;
  outline: none;
}

.note-title-input::placeholder { color: var(--text-3); font-weight: 500; }

.note-del-btn {
  flex: none;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--text-3);
  transition: color var(--dur) var(--ease), background var(--dur) var(--ease), border-color var(--dur) var(--ease);
}

@media (hover: hover) {
  .note-del-btn:hover { color: var(--danger); background: var(--danger-soft); border-color: var(--stroke); }
}

.note-content {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  padding: 14px 4px;
  border: 0;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 15.5px;
  line-height: 1.8;
  resize: none;
  outline: none;
}

.note-content::placeholder { color: var(--text-3); }

.note-foot {
  display: flex;
  align-items: center;
  gap: 7px;
  padding-top: 10px;
  border-top: 1px solid var(--stroke);
  font-size: 12px;
  color: var(--text-3);
}

.note-foot-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  opacity: 0.6;
}

.note-count {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.note-editor-empty {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  color: var(--text-3);
  font-size: 13.5px;
  text-align: center;
}

.note-empty-icon { --od-icon-size: 30px; opacity: 0.6; }

@media (max-width: 720px) {
  .note-page { padding: 14px 14px 14px; }
  .note-main {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 180px) minmax(0, 1fr);
    gap: 10px;
    margin-top: 12px;
  }
  .note-editor { padding: 12px 14px 10px; }
  .note-title-input { font-size: 17px; }
}
</style>
