<script setup lang="ts">
import type { McpRequest } from '../../types/popup'
import darkHighlight from 'highlight.js/styles/github-dark.css?inline'
import lightHighlight from 'highlight.js/styles/github.css?inline'
import { useMessage } from 'naive-ui'
import { ref, watch } from 'vue'

const props = withDefaults(defineProps<Props>(), {
  loading: false,
  currentTheme: 'dark',
})

const emit = defineEmits<Emits>()

// 预处理引用内容，移除增强prompt格式标记
function preprocessQuoteContent(content: string): string {
  let processedContent = content

  // 定义需要移除的格式标记
  const markersToRemove = [
    /### BEGIN RESPONSE ###\s*/gi,
    /Here is an enhanced version of the original instruction that is more specific and clear:\s*/gi,
    /<augment-enhanced-prompt>\s*/gi,
    /<\/augment-enhanced-prompt>\s*/gi,
    /### END RESPONSE ###\s*/gi,
  ]

  // 逐个移除格式标记
  markersToRemove.forEach((marker) => {
    processedContent = processedContent.replace(marker, '')
  })

  // 清理多余的空行和首尾空白
  processedContent = processedContent
    .replace(/\n\s*\n\s*\n/g, '\n\n') // 将多个连续空行合并为两个
    .trim() // 移除首尾空白

  return processedContent
}

// 引用消息内容
function quoteMessage() {
  if (props.request?.message) {
    // 预处理内容，移除增强prompt格式标记
    const processedContent = preprocessQuoteContent(props.request.message)
    emit('quoteMessage', processedContent)
  }
}

interface Props {
  request: McpRequest | null
  loading?: boolean
  currentTheme?: string
}

interface Emits {
  quoteMessage: [message: string]
}

const message = useMessage()
const renderedHtml = ref('')
const MARKDOWN_TIMEOUT_MS = 15000

// 原文、输入框和快捷键可先使用，主题和输入变化不会触发重复解析。
watch(() => (!props.loading && props.request?.is_markdown) ? props.request.message : '', (content, _, onCleanup) => {
  renderedHtml.value = ''
  if (!content)
    return

  let worker: Worker
  try {
    worker = new Worker(new URL('./popupMarkdown.worker.ts', import.meta.url), { type: 'module' })
  }
  catch {
    message.warning('无法启动 Markdown 渲染，已显示原文')
    return
  }

  // 切换请求、卸载和超时时都终止旧任务，防止迟到的结果覆盖新消息。
  const timer = window.setTimeout(() => fail('Markdown 渲染超时'), MARKDOWN_TIMEOUT_MS)
  function dispose() {
    window.clearTimeout(timer)
    worker.onmessage = null
    worker.onerror = null
    worker.onmessageerror = null
    worker.terminate()
  }

  function fail(reason: string) {
    dispose()
    message.warning(`${reason}，已显示原文`)
  }

  onCleanup(dispose)
  worker.onmessage = (event: MessageEvent<string>) => {
    dispose()
    renderedHtml.value = event.data
  }
  worker.onerror = () => fail('Markdown 渲染失败')
  worker.onmessageerror = () => fail('读取 Markdown 渲染结果失败')
  try {
    worker.postMessage(content)
  }
  catch {
    fail('提交 Markdown 渲染任务失败')
  }
}, { immediate: true })

// 使用随应用打包的高亮主题，离线时也能展示，卸载时移除对应样式。
watch([() => props.currentTheme, () => !!renderedHtml.value], ([theme, rendered], _, onCleanup) => {
  if (!rendered)
    return
  const style = document.createElement('style')
  style.textContent = theme === 'light' ? lightHighlight : darkHighlight
  document.head.appendChild(style)
  onCleanup(() => style.remove())
}, { immediate: true })

// 将复制事件限制在当前消息内，避免每次更新都扫描整个文档和重复注册监听器。
async function copyCode(event: MouseEvent) {
  if (!(event.target instanceof Element))
    return
  const button = event.target.closest('button.copy-button')
  const code = button
    ? button.closest('pre')?.querySelector('code')
    : event.target.closest('p code, li code')
  if (!code || (!button && code.closest('pre')))
    return

  event.preventDefault()
  try {
    await navigator.clipboard.writeText(code.textContent ?? '')
    message.success('代码已复制到剪贴板')
  }
  catch {
    message.error('复制失败')
  }
}
</script>

<template>
  <div class="text-white">
    <!-- 加载状态 -->
    <div v-if="loading" class="flex flex-col items-center justify-center py-8">
      <n-spin size="medium" />
      <p class="text-sm mt-3 text-white opacity-60">
        加载中...
      </p>
    </div>

    <!-- 消息显示区域 -->
    <div v-else-if="request?.message" class="relative">
      <!-- 主要内容 -->
      <div
        v-if="renderedHtml"
        class="markdown-content prose prose-sm max-w-none prose-headings:font-semibold prose-headings:leading-tight prose-h1:!mt-4 prose-h1:!mb-2 prose-h1:!text-lg prose-h1:!font-bold prose-h1:!leading-tight prose-h2:!mt-3 prose-h2:!mb-1.5 prose-h2:!text-base prose-h2:!font-semibold prose-h2:!leading-tight prose-h3:!mt-2.5 prose-h3:!mb-1 prose-h3:!text-sm prose-h3:!font-medium prose-h3:!leading-tight prose-h4:!mt-2 prose-h4:!mb-1 prose-h4:!text-sm prose-h4:!font-medium prose-h4:!leading-tight prose-p:my-1 prose-p:leading-relaxed prose-p:text-sm prose-ul:my-1 prose-ul:text-sm prose-ul:pl-4 prose-ol:my-1 prose-ol:text-sm prose-ol:pl-4 prose-li:my-1 prose-li:text-sm prose-li:leading-relaxed prose-blockquote:my-2 prose-blockquote:text-sm prose-blockquote:pl-4 prose-blockquote:ml-0 prose-blockquote:italic prose-blockquote:border-l-4 prose-blockquote:border-primary-500 prose-pre:relative prose-pre:border prose-pre:rounded-lg prose-pre:p-4 prose-pre:my-3 prose-pre:overflow-x-auto scrollbar-code prose-code:px-1 prose-code:py-0.5 prose-code:text-xs prose-code:cursor-pointer prose-code:font-mono prose-a:text-primary-500 prose-a:no-underline prose-a:cursor-default" :class="[
          currentTheme === 'light' ? 'prose-slate' : 'prose-invert',
          currentTheme === 'light' ? 'prose-headings:text-gray-900' : 'prose-headings:text-white',
          currentTheme === 'light' ? 'prose-p:text-gray-700' : 'prose-p:text-white prose-p:opacity-85',
          currentTheme === 'light' ? 'prose-ul:text-gray-700 prose-ol:text-gray-700 prose-li:text-gray-700' : 'prose-ul:text-white prose-ul:opacity-85 prose-ol:text-white prose-ol:opacity-85 prose-li:text-white prose-li:opacity-85',
          currentTheme === 'light' ? 'prose-blockquote:text-gray-600' : 'prose-blockquote:text-gray-300 prose-blockquote:opacity-90',
          currentTheme === 'light' ? 'prose-pre:bg-gray-50 prose-pre:border-gray-200' : 'prose-pre:bg-black prose-pre:border-gray-700',
          currentTheme === 'light' ? 'prose-strong:text-gray-900 prose-strong:font-semibold' : 'prose-strong:text-white prose-strong:font-semibold',
          currentTheme === 'light' ? 'prose-em:text-gray-600 prose-em:italic' : 'prose-em:text-gray-300 prose-em:italic',
        ]"
        @click="copyCode"
        v-html="renderedHtml"
      />
      <div v-else class="whitespace-pre-wrap break-words leading-relaxed text-white">
        {{ request.message }}
      </div>

      <!-- 引用原文按钮 - 位于右下角 -->
      <div class="flex justify-end mt-4 pt-3 border-t border-gray-600/30" data-guide="quote-message">
        <div
          title="点击将AI的消息内容引用到输入框中"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-500/20 hover:bg-blue-500/30 text-white rounded-md transition-all duration-200 cursor-pointer border border-blue-500/50 hover:border-blue-500/70 shadow-sm hover:shadow-md"
          @click="quoteMessage"
        >
          <div class="i-carbon-quotes w-3.5 h-3.5" />
          <span>引用原文</span>
        </div>
      </div>
    </div>

    <!-- 错误状态 -->
    <n-alert v-else type="error" title="数据加载错误">
      <div class="text-white">
        请求缺少消息内容，请刷新界面后重试。
      </div>
    </n-alert>
  </div>
</template>

<style scoped>
/* 复制按钮由 Markdown 渲染器生成，使用深度选择器作用于当前消息。 */
.markdown-content :deep(pre) {
  position: relative;
}

.markdown-content :deep(.copy-button) {
  position: absolute;
  top: 8px;
  right: 8px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  padding: 0;
  color: #9ca3af;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.markdown-content :deep(.copy-button:hover) {
  color: var(--color-primary, #14b8a6);
}

.markdown-content :deep(.copy-button span) {
  width: 16px;
  height: 16px;
}

.markdown-content :deep(a[aria-disabled]) {
  text-decoration: none;
  cursor: default;
  opacity: 0.6;
}
</style>
