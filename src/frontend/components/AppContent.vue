<script setup lang="ts">
import type { McpRequest, McpResponse } from '../types/popup'
import { useMessage } from 'naive-ui'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { removeExitWarningListener, setupExitWarningListener } from '../composables/useExitWarning'
import { useKeyboard } from '../composables/useKeyboard'
import { useSettings } from '../composables/useSettings'
import { useVersionCheck } from '../composables/useVersionCheck'
import UpdateModal from './common/UpdateModal.vue'
import LayoutWrapper from './layout/LayoutWrapper.vue'
import McpPopup from './popup/McpPopup.vue'
import PopupHeader from './popup/PopupHeader.vue'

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
  mcpRequest: McpRequest | null
  showMcpPopup: boolean
  appConfig: AppConfig
  isInitializing: boolean
  initializationError: string
  sendResponse: (response: McpResponse) => Promise<void>
}

interface Emits {
  mcpCancel: []
  themeChange: [theme: string]
  toggleAlwaysOnTop: []
  toggleAudioNotification: []
  updateAudioUrl: [url: string]
  testAudio: []
  stopAudio: []
  testAudioError: [error: any]
  updateWindowSize: [size: { width: number, height: number, fixed: boolean }]
  updateReplyConfig: [config: { enable_continue_reply?: boolean, continue_prompt?: string }]
  messageReady: [message: any]
  configReloaded: []
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

// 版本检查相关
const { versionInfo, showUpdateModal } = useVersionCheck()

// 弹窗中的设置显示控制
const showPopupSettings = ref(false)
const activePopup = ref<InstanceType<typeof McpPopup> | null>(null)
const { uiSettingsReady, loadWindowSettings } = useSettings()

// 初始化 Naive UI 消息实例
const message = useMessage()

// 键盘快捷键处理
const { handleExitShortcut } = useKeyboard()

// 切换弹窗设置显示
function togglePopupSettings() {
  if (activePopup.value?.submitting)
    return
  showPopupSettings.value = !showPopupSettings.value
  // 设置面板直接写入原生配置，返回时读取最新的回复开关和提示词。
  if (!showPopupSettings.value)
    loadWindowSettings()
}

// 只重新加载当前 WebView，保留原生进程、请求文件和 MCP 响应通道。
function refreshPage() {
  if (!activePopup.value?.submitting)
    window.location.reload()
}

// 监听 MCP 请求变化，当有新请求时重置设置页面状态
watch(() => props.mcpRequest, (newRequest) => {
  if (newRequest && showPopupSettings.value) {
    // 有新的 MCP 请求时，自动切换回消息页面
    showPopupSettings.value = false
  }
}, { immediate: true })

// 全局键盘事件处理器
function handleGlobalKeydown(event: KeyboardEvent) {
  // 提交期间同时拦截 F5、强制刷新及浏览器的 Ctrl/Cmd + R 组合。
  const isReload = event.key === 'F5' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r')
  if (activePopup.value?.submitting && isReload) {
    event.preventDefault()
    return
  }
  if (event.defaultPrevented)
    return
  handleExitShortcut(event, activePopup.value?.submitting)
}

onMounted(() => {
  // 骨架屏上的刷新按钮已可接管，即使初始化仍在等待 IPC。
  document.getElementById('boot-retry')?.remove()
  // 将消息实例传递给父组件
  emit('messageReady', message)
  // 设置退出警告监听器（统一处理主界面和弹窗）
  setupExitWarningListener(message)

  // 添加全局键盘事件监听器
  document.addEventListener('keydown', handleGlobalKeydown)
})

onUnmounted(() => {
  removeExitWarningListener()
  // 移除键盘事件监听器
  document.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <div class="min-h-screen bg-black">
    <!-- MCP弹窗模式 -->
    <div
      v-if="props.showMcpPopup && props.mcpRequest"
      class="flex flex-col w-full h-screen bg-black text-white select-none"
    >
      <!-- 头部 - 固定在顶部 -->
      <div class="sticky top-0 z-50 flex-shrink-0 bg-black-100 border-b-2 border-black-200">
        <PopupHeader
          :current-theme="props.appConfig.theme"
          :loading="activePopup?.submitting"
          :show-main-layout="showPopupSettings"
          :always-on-top="props.appConfig.window.alwaysOnTop"
          @refresh="refreshPage"
          @theme-change="$emit('themeChange', $event)"
          @open-main-layout="togglePopupSettings"
          @toggle-always-on-top="$emit('toggleAlwaysOnTop')"
        />
      </div>

      <!-- 设置界面 -->
      <div
        v-if="showPopupSettings"
        class="flex-1 overflow-y-auto scrollbar-thin"
      >
        <LayoutWrapper
          :app-config="props.appConfig"
          @theme-change="$emit('themeChange', $event)"
          @toggle-always-on-top="$emit('toggleAlwaysOnTop')"
          @toggle-audio-notification="$emit('toggleAudioNotification')"
          @update-audio-url="$emit('updateAudioUrl', $event)"
          @test-audio="$emit('testAudio')"
          @stop-audio="$emit('stopAudio')"
          @test-audio-error="$emit('testAudioError', $event)"
          @update-window-size="$emit('updateWindowSize', $event)"
          @config-reloaded="$emit('configReloaded')"
        />
      </div>

      <!-- 切换设置时只隐藏表单，文本、选项和图片仍由当前请求持有。 -->
      <McpPopup
        v-show="!showPopupSettings"
        ref="activePopup"
        :key="props.mcpRequest.id"
        :active="!showPopupSettings"
        :settings-ready="uiSettingsReady"
        :request="props.mcpRequest"
        :app-config="props.appConfig"
        :send-response="props.sendResponse"
        @cancel="$emit('mcpCancel')"
        @theme-change="$emit('themeChange', $event)"
      />
    </div>

    <!-- 文件或 IPC 失败时显示具体原因，仍然允许重读同一请求。 -->
    <div v-else-if="props.initializationError" class="h-screen flex flex-col justify-center items-center gap-4 px-8">
      <n-alert type="error" title="加载界面失败">
        {{ props.initializationError }}
      </n-alert>
      <n-button @click="refreshPage">
        刷新界面 (F5)
      </n-button>
    </div>

    <!-- 弹窗加载骨架屏 或 初始化骨架屏 -->
    <div
      v-else-if="props.showMcpPopup || props.isInitializing"
      class="flex flex-col w-full h-screen bg-black text-white"
    >
      <!-- 头部骨架 -->
      <div class="flex-shrink-0 bg-black-100 border-b-2 border-black-200 px-4 py-3">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-3">
            <n-skeleton
              circle
              :width="12"
              :height="12"
            />
            <n-skeleton
              text
              :width="256"
            />
          </div>
          <n-button size="small" quaternary @click="refreshPage">
            <template #icon>
              <div class="i-carbon-renew" />
            </template>
            刷新界面 (F5)
          </n-button>
        </div>
      </div>

      <!-- 内容骨架 -->
      <div class="flex-1 p-4">
        <div class="bg-black-100 rounded-lg p-4 mb-4">
          <n-skeleton
            text
            :repeat="3"
          />
        </div>

        <div class="space-y-3">
          <n-skeleton
            text
            :width="128"
          />
          <n-skeleton
            text
            :repeat="3"
          />
        </div>
      </div>

      <!-- 底部骨架 -->
      <div class="flex-shrink-0 bg-black-100 border-t-2 border-black-200 p-4">
        <div class="flex justify-between items-center">
          <n-skeleton
            text
            :width="96"
          />
          <div class="flex gap-2">
            <n-skeleton
              text
              :width="64"
              :height="32"
            />
            <n-skeleton
              text
              :width="64"
              :height="32"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- 主界面 - 只在非弹窗模式且非初始化时显示 -->
    <LayoutWrapper
      v-else
      :app-config="props.appConfig"
      @theme-change="$emit('themeChange', $event)"
      @toggle-always-on-top="$emit('toggleAlwaysOnTop')"
      @toggle-audio-notification="$emit('toggleAudioNotification')"
      @update-audio-url="$emit('updateAudioUrl', $event)"
      @test-audio="$emit('testAudio')"
      @stop-audio="$emit('stopAudio')"
      @test-audio-error="$emit('testAudioError', $event)"
      @update-window-size="$emit('updateWindowSize', $event)"
      @config-reloaded="$emit('configReloaded')"
    />

    <!-- 更新弹窗 -->
    <UpdateModal
      v-model:show="showUpdateModal"
      :version-info="versionInfo"
    />
  </div>
</template>
