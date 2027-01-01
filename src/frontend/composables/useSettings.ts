import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { ref } from 'vue'
import { readStartupData } from './readStartupData'

// 对应原生 get_ui_settings，仅包含窗口、音频和回复设置。
interface UiSettings {
  always_on_top: boolean
  window_config: {
    auto_resize: boolean
    min_width: number
    min_height: number
    max_width: number
    max_height: number
    fixed: boolean
  }
  current_width: number
  current_height: number
  audio: { notification_enabled: boolean, custom_url: string }
  reply: { enable_continue_reply: boolean, continue_prompt: string }
}

// 单例实例
let settingsInstance: ReturnType<typeof createSettings> | null = null

function createSettings() {
  // 页面离开后，迟到的原生回调不能再注册监听或保存旧尺寸。
  let disposed = false
  const alwaysOnTop = ref(true) // 与后端默认值保持一致
  const audioNotificationEnabled = ref(true)
  const audioUrl = ref('')
  const windowConfig = ref({
    auto_resize: true,
    max_width: 1500,
    max_height: 1000,
    min_width: 600,
    min_height: 400,
  })
  const windowWidth = ref(600)
  const windowHeight = ref(900)
  const fixedWindowSize = ref(false)

  // 配置就绪后再允许继续，避免启动期间误发默认提示词。
  const uiSettingsReady = ref(false)
  const continueReplyEnabled = ref(false)
  const continuePrompt = ref('')

  // 窗口约束和 UI 常量
  const windowConstraints = ref({
    min_width: 600,
    min_height: 400,
    max_width: 1500,
    max_height: 1000,
    resize_step: 50,
    resize_throttle_ms: 1000,
    size_update_delay_ms: 500,
    size_check_delay_ms: 100,
  })

  // Naive UI 消息实例
  let message: any = null

  // 节流定时器
  let resizeThrottleTimer: number | null = null

  // 窗口大小变化监听器
  let windowResizeUnlisten: (() => void) | null = null

  function setMessageInstance(messageInstance: any) {
    message = messageInstance
  }

  function getMessageInstance() {
    return message
  }

  // 加载窗口约束
  async function loadWindowConstraints() {
    try {
      const constraints = await invoke('get_window_constraints_cmd')
      if (constraints) {
        windowConstraints.value = constraints as any
      }
    }
    catch (error) {
      console.error('加载窗口约束失败:', error)
    }
  }

  // 返回弹窗和焦点重载可能相邻发生，只应用最后一次读取的结果。
  let settingsRead = 0
  async function loadWindowSettings() {
    if (disposed)
      return
    const read = ++settingsRead
    // 从设置页返回时，上一轮的提示词不能用于当前的继续操作。
    uiSettingsReady.value = false
    try {
      const settings = await readStartupData<UiSettings>('get_ui_settings')
      if (read !== settingsRead)
        return
      alwaysOnTop.value = settings.always_on_top
      audioNotificationEnabled.value = settings.audio.notification_enabled
      audioUrl.value = settings.audio.custom_url
      windowConfig.value = settings.window_config
      windowWidth.value = settings.current_width
      windowHeight.value = settings.current_height
      fixedWindowSize.value = settings.window_config.fixed
      continueReplyEnabled.value = settings.reply.enable_continue_reply
      continuePrompt.value = settings.reply.continue_prompt
      // 尺寸监听器不参与交互就绪判断，注册延迟不应阻塞键盘操作。
      uiSettingsReady.value = true

      if (fixedWindowSize.value)
        removeWindowResizeListener()
      else
        await setupWindowResizeListener()
    }
    catch (error) {
      console.error('加载窗口设置失败:', error)
      if (read === settingsRead) {
        continueReplyEnabled.value = false
        message?.error('无法加载窗口及回复设置，请刷新界面重试')
      }
    }
  }

  // 切换置顶设置
  async function toggleAlwaysOnTop() {
    try {
      const newValue = !alwaysOnTop.value
      await invoke('set_always_on_top', { enabled: newValue })
      alwaysOnTop.value = newValue
    }
    catch (error) {
      console.error('切换置顶设置失败:', error)
    }
  }

  // 切换音频通知设置
  async function toggleAudioNotification() {
    try {
      const newValue = !audioNotificationEnabled.value
      await invoke('set_audio_notification_enabled', { enabled: newValue })
      audioNotificationEnabled.value = newValue
    }
    catch (error) {
      console.error('切换音频通知设置失败:', error)
    }
  }

  // 更新音效URL
  async function updateAudioUrl(url: string) {
    try {
      await invoke('set_audio_url', { url })
      audioUrl.value = url
    }
    catch (error) {
      console.error('更新音效URL失败:', error)
    }
  }

  // 测试音效
  async function testAudioSound() {
    try {
      await invoke('test_audio_sound')
      // 只有在成功时才显示成功提示
      if (message) {
        message.success('音效测试播放成功')
      }
    }
    catch (error) {
      // 显示错误提示给用户
      console.error('音效测试失败:', error)
      if (message) {
        message.error(`音效测试失败: ${error}`)
      }
    }
  }

  // 停止音效
  async function stopAudioSound() {
    try {
      await invoke('stop_audio_sound')
    }
    catch (error) {
      console.error('停止音效失败:', error)
    }
  }

  // 更新窗口大小
  async function updateWindowSize(size: { width: number, height: number, fixed: boolean }) {
    try {
      // update_window_size 命令已经会同时更新 WindowConfig 中的所有相关设置
      await invoke('update_window_size', { sizeUpdate: size })

      // 更新本地状态
      windowWidth.value = size.width
      windowHeight.value = size.height
      fixedWindowSize.value = size.fixed

      // 根据模式设置监听器
      if (size.fixed) {
        // 固定模式：移除监听器
        removeWindowResizeListener()
      }
      else {
        // 自由拉伸模式：启用监听器
        await setupWindowResizeListener()
      }

      if (message) {
        const mode = size.fixed ? '固定大小' : '自由拉伸'
        message.success(`窗口设置已更新：${mode} ${size.width}x${size.height}`)
      }
    }
    catch (error) {
      console.error('更新窗口大小失败:', error)
      if (message) {
        message.error(`更新窗口大小失败: ${error}`)
      }
    }
  }

  // 节流保存窗口尺寸
  function throttledSaveWindowSize() {
    if (resizeThrottleTimer) {
      clearTimeout(resizeThrottleTimer)
    }

    resizeThrottleTimer = window.setTimeout(async () => {
      try {
        // 只在自由拉伸模式下保存
        if (!fixedWindowSize.value) {
          // 获取当前窗口的逻辑尺寸
          const result = await invoke('get_current_window_size')
          if (disposed || fixedWindowSize.value)
            return
          if (result && typeof result === 'object') {
            const { width, height } = result as any

            // 验证尺寸，如果小于最小限制则调整为最小尺寸
            let adjustedWidth = width
            let adjustedHeight = height
            let wasAdjusted = false

            if (width < windowConstraints.value.min_width) {
              adjustedWidth = windowConstraints.value.min_width
              wasAdjusted = true
            }
            if (height < windowConstraints.value.min_height) {
              adjustedHeight = windowConstraints.value.min_height
              wasAdjusted = true
            }

            if (wasAdjusted) {
              console.log(`窗口尺寸已调整: ${width}x${height} -> ${adjustedWidth}x${adjustedHeight}`)
            }

            await invoke('set_window_settings', {
              windowSettings: {
                free_width: adjustedWidth,
                free_height: adjustedHeight,
                fixed: false,
              },
            })

            // 更新本地状态
            windowWidth.value = adjustedWidth
            windowHeight.value = adjustedHeight

            console.log(`窗口尺寸已保存: ${adjustedWidth}x${adjustedHeight}`)
          }
        }
      }
      catch (error) {
        // 如果是窗口最小化或尺寸过小的错误，静默处理
        if (error && typeof error === 'string'
          && (error.includes('窗口已最小化') || error.includes('窗口尺寸过小'))) {
          console.debug('跳过窗口尺寸保存:', error)
        }
        else {
          console.error('保存窗口尺寸失败:', error)
        }
      }
    }, windowConstraints.value.resize_throttle_ms) // 使用配置的节流时间
  }

  // 设置窗口大小变化监听器
  async function setupWindowResizeListener() {
    // 多次获得焦点时复用已安装的监听器。
    if (disposed || windowResizeUnlisten)
      return
    try {
      const webview = getCurrentWebviewWindow()

      // 监听窗口大小变化
      const unlisten = await webview.onResized(() => {
        if (!disposed && !fixedWindowSize.value)
          throttledSaveWindowSize()
      })
      // 注册期间窗口可能切换为固定模式，或另一次注册已完成。
      if (disposed || fixedWindowSize.value || windowResizeUnlisten)
        unlisten()
      else
        windowResizeUnlisten = unlisten
    }
    catch (error) {
      console.error('设置窗口大小变化监听器失败:', error)
    }
  }

  // 移除窗口大小变化监听器
  function removeWindowResizeListener() {
    if (windowResizeUnlisten) {
      windowResizeUnlisten()
      windowResizeUnlisten = null
    }

    if (resizeThrottleTimer) {
      clearTimeout(resizeThrottleTimer)
      resizeThrottleTimer = null
    }
  }

  // 更新继续回复设置
  async function updateReplyConfig(config: { enable_continue_reply?: boolean, continue_prompt?: string }) {
    try {
      await invoke('set_reply_config', { config })

      if (config.enable_continue_reply !== undefined) {
        continueReplyEnabled.value = config.enable_continue_reply
      }
      if (config.continue_prompt !== undefined) {
        continuePrompt.value = config.continue_prompt
      }

      if (message) {
        message.success('继续回复设置已更新')
      }
    }
    catch (error) {
      console.error('更新继续回复设置失败:', error)
      if (message) {
        message.error('更新继续回复设置失败')
      }
    }
  }

  // 同一轮焦点切换和手动重载共用一次读取，避免较早的结果覆盖新状态。
  let pendingReload: Promise<void> | null = null
  function reloadAllSettings() {
    if (!pendingReload) {
      pendingReload = reloadSettings().finally(() => {
        pendingReload = null
      })
    }
    return pendingReload
  }

  async function reloadSettings() {
    try {
      // 首先重新加载后端配置文件到内存
      await invoke('reload_config')

      // 然后重新加载前端设置
      const previousAlwaysOnTop = alwaysOnTop.value
      await loadWindowSettings()

      // 启动时原生端已经应用置顶设置，避免每次获得焦点都改写窗口状态。
      if (!disposed && previousAlwaysOnTop !== alwaysOnTop.value)
        await invoke('sync_window_state')
    }
    catch (error) {
      console.error('重新加载设置失败:', error)
    }
  }

  // 窗口焦点监听器
  let windowFocusUnlisten: (() => void) | null = null

  // 设置窗口焦点监听
  async function setupWindowFocusListener() {
    if (disposed || windowFocusUnlisten)
      return
    try {
      const webview = getCurrentWebviewWindow()

      // 仅在失焦后重新激活时重读磁盘，避开启动阶段首次授予焦点的重复读取。
      let lostFocus = false
      const unlisten = await webview.onFocusChanged(({ payload: focused }) => {
        if (!disposed && focused && lostFocus)
          reloadAllSettings()
        lostFocus = !focused
      })
      if (disposed || windowFocusUnlisten)
        unlisten()
      else
        windowFocusUnlisten = unlisten
    }
    catch (error) {
      console.error('设置窗口焦点监听器失败:', error)
    }
  }

  // 移除窗口焦点监听器
  function removeWindowFocusListener() {
    if (windowFocusUnlisten) {
      windowFocusUnlisten()
      windowFocusUnlisten = null
    }
  }

  // 使读盘中的旧配置失效，并释放已经完成注册的两个监听器。
  function dispose() {
    disposed = true
    settingsRead++
    removeWindowFocusListener()
    removeWindowResizeListener()
    settingsInstance = null
  }

  return {
    // 状态
    alwaysOnTop,
    audioNotificationEnabled,
    audioUrl,
    windowConfig,
    windowWidth,
    windowHeight,
    fixedWindowSize,
    windowConstraints,
    uiSettingsReady,
    continueReplyEnabled,
    continuePrompt,

    // 方法
    dispose,
    setMessageInstance,
    getMessageInstance,
    loadWindowSettings,
    loadWindowConstraints,
    toggleAlwaysOnTop,
    toggleAudioNotification,
    updateAudioUrl,
    testAudioSound,
    stopAudioSound,
    updateWindowSize,
    updateReplyConfig,
    setupWindowResizeListener,
    removeWindowResizeListener,
    reloadAllSettings,
    setupWindowFocusListener,
    removeWindowFocusListener,
  }
}

export function useSettings() {
  if (!settingsInstance) {
    settingsInstance = createSettings()
  }
  return settingsInstance
}
