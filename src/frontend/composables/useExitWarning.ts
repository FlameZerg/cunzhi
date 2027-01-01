import { listen } from '@tauri-apps/api/event'

/**
 * 退出警告监听器管理
 */
class ExitWarningManager {
  private unlistenExitWarning: (() => void) | null = null
  private generation = 0

  /**
   * 设置退出警告监听器
   */
  async setupListener(messageInstance: any): Promise<void> {
    // 先移除已存在的监听器
    this.removeListener()
    const generation = this.generation

    if (typeof window !== 'undefined') {
      try {
        const unlisten = await listen('exit-warning', (event: any) => {
          if (generation !== this.generation)
            return
          const message = event.payload as string

          // 显示退出警告消息
          if (messageInstance) {
            messageInstance.warning(message, {
              duration: 3000,
              closable: true,
            })
          }
          else {
            console.warn('Message实例未准备好')
          }
        })
        // 刷新或重新挂载期间，旧的异步注册可能比新注册更晚完成。
        if (generation !== this.generation)
          unlisten()
        else
          this.unlistenExitWarning = unlisten
      }
      catch (error) {
        console.error('设置退出警告监听器失败:', error)
      }
    }
  }

  /**
   * 移除退出警告监听器
   */
  removeListener(): void {
    this.generation++
    if (this.unlistenExitWarning) {
      this.unlistenExitWarning()
      this.unlistenExitWarning = null
    }
  }
}

// 全局单例实例
const exitWarningManager = new ExitWarningManager()

/**
 * 设置退出警告监听器（独立函数，不依赖Vue）
 */
export async function setupExitWarningListener(messageInstance: any): Promise<void> {
  await exitWarningManager.setupListener(messageInstance)
}

/**
 * 移除退出警告监听器（独立函数，不依赖Vue）
 */
export function removeExitWarningListener(): void {
  exitWarningManager.removeListener()
}

/**
 * 退出警告处理组合式函数（保留向后兼容性）
 * @deprecated 推荐直接使用 setupExitWarningListener 和 removeExitWarningListener
 */
export function useExitWarning() {
  return {
    setupExitWarningListener,
    removeExitWarningListener,
  }
}
