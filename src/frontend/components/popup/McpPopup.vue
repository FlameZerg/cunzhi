<script setup lang="ts">
import type { McpRequest, McpResponse } from '../../types/popup'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useMessage } from 'naive-ui'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { sendMcpResponse } from '../../composables/useMcpHandler'

import PopupActions from './PopupActions.vue'
import PopupContent from './PopupContent.vue'
import PopupInput from './PopupInput.vue'

interface AppConfig {
  theme: string
  window: {
    alwaysOnTop: boolean
    width: number
    height: number
    fixed: boolean
  }
  audio: {
    enabled: boolean
    url: string
  }
  reply: {
    enabled: boolean
    prompt: string
  }
}

interface Props {
  request: McpRequest | null
  appConfig?: AppConfig
  currentTheme?: string
  active?: boolean
  settingsReady?: boolean
  sendResponse?: (response: McpResponse) => Promise<void>
  mockMode?: boolean
  testMode?: boolean
}

interface Emits {
  response: [response: McpResponse]
  cancel: []
  themeChange: [theme: string]
  openMainLayout: []
  toggleAlwaysOnTop: []
  toggleAudioNotification: []
  updateAudioUrl: [url: string]
  testAudio: []
  stopAudio: []
  testAudioError: [error: any]
  updateWindowSize: [size: { width: number, height: number, fixed: boolean }]
}

const props = withDefaults(defineProps<Props>(), {
  active: true,
  settingsReady: true,
  sendResponse: sendMcpResponse,
  mockMode: false,
  testMode: false,
})

const emit = defineEmits<Emits>()

// 使用消息提示
const message = useMessage()

// 响应式状态
const submitting = ref(false)
const selectedOptions = ref<string[]>([])
const userInput = ref('')
const draggedImages = ref<string[]>([])
const inputRef = ref<InstanceType<typeof PopupInput> | null>(null)

// 发送和退出之间不能重载页面，否则会丢失正在等待的 IPC 返回值。
defineExpose({ submitting })

// 页面统一加载回复和窗口配置，切换设置时沿用当前请求及草稿。
const isVisible = computed(() => !!props.request)
const canSubmit = computed(() =>
  selectedOptions.value.length > 0 || userInput.value.trim().length > 0 || draggedImages.value.length > 0,
)
const inputStatusText = computed(() => inputRef.value?.statusText || '等待输入...')
const continueReplyEnabled = computed(() => props.appConfig?.reply.enabled ?? props.mockMode)

// Telegram事件监听器
let telegramUnlisten: (() => void) | null = null

// 请求改变时清空旧表单，隐藏设置页再返回时保留草稿。
watch(() => props.request, resetForm, { immediate: true })

async function setupTelegramListener() {
  try {
    const unlisten = await listen('telegram-event', (event) => {
      handleTelegramEvent(event.payload)
    })
    if (unmounted)
      unlisten()
    else
      telegramUnlisten = unlisten
  }
  catch (error) {
    console.error('设置 Telegram 事件监听器失败:', error)
  }
}

// 同步远端输入时只更新当前表单，不在日志中记录输入内容。
function handleTelegramEvent(event: unknown) {
  if (!event || typeof event !== 'object' || !('type' in event) || submitting.value)
    return
  switch (event.type) {
    case 'option_toggled': {
      if (!('option' in event) || typeof event.option !== 'string')
        return
      const option = event.option
      const checked = selectedOptions.value.includes(option)
      // 新事件包含明确的选中状态，重复送达时不会反转。兼容早期仅提供选项的事件。
      const selected = 'selected' in event && typeof event.selected === 'boolean' ? event.selected : !checked
      if (checked === selected)
        return
      const options = selected
        ? [...selectedOptions.value, option]
        : selectedOptions.value.filter(value => value !== option)
      inputRef.value?.updateData({ selectedOptions: options })
      break
    }
    case 'text_updated':
      if ('text' in event && typeof event.text === 'string')
        inputRef.value?.updateData({ userInput: event.text })
      break
    case 'continue_pressed':
      handleContinue()
      break
    case 'send_pressed':
      handleSubmit()
      break
  }
}

// 浏览器刷新、原生菜单刷新和工具栏刷新共用离开确认。
function protectDraft(event: BeforeUnloadEvent) {
  if (!submitting.value && !canSubmit.value)
    return
  event.preventDefault()
  event.returnValue = true
}

let unmounted = false

// 返回消息页会重新挂载操作栏，必须等待新快捷键和最新回复配置都可用。
const shortcutsReady = ref(false)
watch(() => props.active, (active) => {
  if (!active)
    shortcutsReady.value = false
})

const readyRequest = computed(() =>
  props.active && props.settingsReady && shortcutsReady.value ? props.request : null,
)
let confirmedRequest: McpRequest | null = null
watch(readyRequest, (request, _, onCleanup) => {
  if (!request || request === confirmedRequest || props.mockMode || props.testMode)
    return
  // 等浏览器获得一次绘制机会。切换页面、重读配置或卸载时取消待执行的回调。
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(async () => {
      if (readyRequest.value !== request || unmounted)
        return
      try {
        await invoke('popup_ready', { generation: request.popup_generation ?? null })
        confirmedRequest = request
      }
      catch (error) {
        console.error('通知弹窗就绪失败:', error)
      }
    })
  })
  onCleanup(() => cancelAnimationFrame(frame))
}, { flush: 'post' })

onMounted(() => {
  setupTelegramListener()
  window.addEventListener('beforeunload', protectDraft)
})

// 组件卸载时清理监听器
onUnmounted(() => {
  unmounted = true
  window.removeEventListener('beforeunload', protectDraft)
  if (telegramUnlisten) {
    telegramUnlisten()
  }
})

// 重置表单
function resetForm() {
  // 兼容复用同一组件接收新请求的场景，切换设置页不会触发此重置。
  inputRef.value?.reset()
  selectedOptions.value = []
  userInput.value = ''
  draggedImages.value = []
  submitting.value = false
}

// 按钮、快捷键和 Telegram 共用一次提交，防止在退出期间再次发出响应。
async function submitResponse(source: string, text: string | null) {
  if (submitting.value)
    return
  submitting.value = true
  const includeAttachments = source === 'popup'
  const response: McpResponse = {
    user_input: text,
    selected_options: includeAttachments ? [...selectedOptions.value] : [],
    images: includeAttachments
      ? draggedImages.value.map(image => ({
          data: image.split(',')[1],
          media_type: 'image/png',
          filename: null,
        }))
      : [],
    metadata: {
      timestamp: new Date().toISOString(),
      request_id: props.request?.id || null,
      source,
    },
  }

  try {
    if (props.mockMode) {
      await new Promise(resolve => setTimeout(resolve, 1000))
      message.success('模拟响应发送成功')
      emit('response', response)
      submitting.value = false
      return
    }
    await props.sendResponse(response)
  }
  catch (error) {
    submitting.value = false
    console.error('提交响应失败:', error)
    message.error('提交失败，请重试')
  }
}

function handleSubmit() {
  if (canSubmit.value)
    return submitResponse('popup', userInput.value.trim() || null)
}

// 以子组件的完整快照为准，删除图片时避免再从同一个数组移除一次。
function handleInputUpdate(data: { userInput: string, selectedOptions: string[], draggedImages: string[] }) {
  userInput.value = data.userInput
  selectedOptions.value = [...data.selectedOptions]
  draggedImages.value = [...data.draggedImages]
}

function handleContinue() {
  // 远端事件和本地快捷键共用配置就绪条件。
  if (props.settingsReady && continueReplyEnabled.value)
    return submitResponse('popup_continue', props.appConfig?.reply.prompt ?? '请按照最佳实践继续')
}

// 处理引用消息
function handleQuoteMessage(messageContent: string) {
  if (inputRef.value) {
    inputRef.value.handleQuoteMessage(messageContent)
  }
}

// 增强请求和普通回复使用同一条发送路径。
function handleEnhance() {
  if (submitting.value || !canSubmit.value)
    return
  const enhancePrompt = `Use the following prompt to optimize and enhance the context of the content in 《》, and return the enhanced result by calling the tool '寸止' after completion.Here is an instruction that I'd like to give you, but it needs to be improved. Rewrite and enhance this instruction to make it clearer, more specific, less ambiguous, and correct any mistakes. Reply immediately with your answer, even if you're not sure. Consider the context of our conversation history when enhancing the prompt. Reply with the following format:

### BEGIN RESPONSE ###
Here is an enhanced version of the original instruction that is more specific and clear:
<augment-enhanced-prompt>enhanced prompt goes here</augment-enhanced-prompt>

### END RESPONSE ###

Here is my original instruction:

《${userInput.value.trim()}》`

  return submitResponse('popup_enhance', enhancePrompt)
}
</script>

<template>
  <div v-if="isVisible" class="flex flex-col flex-1 min-h-0">
    <!-- 内容区域 - 可滚动 -->
    <div class="flex-1 overflow-y-auto scrollbar-thin">
      <!-- 消息内容 - 允许选中 -->
      <div class="mx-2 mt-2 mb-1 px-4 py-3 bg-black-100 rounded-lg select-text" data-guide="popup-content">
        <PopupContent :request="request" :current-theme="props.appConfig?.theme ?? props.currentTheme" @quote-message="handleQuoteMessage" />
      </div>

      <!-- 输入和选项 - 允许选中 -->
      <div class="px-4 pb-3 bg-black select-text">
        <PopupInput
          ref="inputRef" :request="request" :submitting="submitting"
          @update="handleInputUpdate"
        />
      </div>
    </div>

    <!-- 底部操作栏 - 固定在底部 -->
    <div class="flex-shrink-0 bg-black-100 border-t-2 border-black-200" data-guide="popup-actions">
      <PopupActions
        v-if="active"
        :request="request" :submitting="submitting" :can-submit="canSubmit"
        :settings-ready="settingsReady"
        :continue-reply-enabled="continueReplyEnabled" :input-status-text="inputStatusText"
        @ready="shortcutsReady = true" @submit="handleSubmit" @continue="handleContinue" @enhance="handleEnhance"
      />
    </div>
  </div>
</template>
