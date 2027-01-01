import { onScopeDispose, ref } from 'vue'
import { useFontManager } from './useFontManager'
import { initMcpTools } from './useMcpTools'
import { useSettings } from './useSettings'
import { useVersionCheck } from './useVersionCheck'

/**
 * 应用初始化组合式函数
 */
export function useAppInitialization(mcpHandler: ReturnType<typeof import('./useMcpHandler').useMcpHandler>) {
  const isInitializing = ref(true)
  const { loadFontConfig, loadFontOptions } = useFontManager()
  const settings = useSettings()
  const { autoCheckUpdate } = useVersionCheck()
  const { checkMcpMode, setupMcpEventListener } = mcpHandler
  // 页面重载后，上一轮异步初始化不能再安装窗口监听器或启动更新检查。
  let disposed = false
  onScopeDispose(() => {
    disposed = true
  })

  /**
   * 初始化应用
   */
  async function initializeApp() {
    // 优先展示原始请求，字体和设置不会阻塞弹窗挂载。
    const mode = await checkMcpMode()
    if (!mode || disposed)
      return
    await Promise.all([
      loadFontConfig(),
      loadFontOptions(),
      settings.loadWindowSettings(),
      // 约束常量只在页面初始化时读取一次。
      settings.loadWindowConstraints(),
    ])
    if (disposed)
      return
    await settings.setupWindowFocusListener()

    // 仅在设置页自动检查更新，避免刷新弹窗时发起额外请求或出现更新遮罩。
    if (!mode.isMcp && !disposed) {
      await initMcpTools()
      await setupMcpEventListener()
      if (!disposed)
        autoCheckUpdate().catch(error => console.error('自动检查更新失败:', error))
    }
    if (disposed)
      return
    isInitializing.value = false
    // 保留历史初始化标记，存储不可用时仍可查看和回复已经加载的请求。
    try {
      if (!localStorage.getItem('app-initialized'))
        localStorage.setItem('app-initialized', 'true')
    }
    catch (error) {
      console.warn('写入应用初始化标记失败:', error)
    }
    return mode
  }

  return {
    isInitializing,
    initializeApp,
  }
}
