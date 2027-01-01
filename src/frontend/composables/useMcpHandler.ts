import type { McpRequest, McpResponse } from '../types/popup'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { onScopeDispose, ref } from 'vue'
import { readStartupData } from './readStartupData'

// 实际提交只有一个入口，错误返回给表单以恢复输入和重试。
export async function sendMcpResponse(response: McpResponse | 'CANCELLED') {
  await invoke('send_mcp_response', { response, exitAfterSend: true })
}

/**
 * MCP处理组合式函数
 */
export function useMcpHandler() {
  const mcpRequest = ref<McpRequest | null>(null)
  const showMcpPopup = ref(false)
  let unlistenRequest: (() => void) | undefined
  let disposed = false

  // 刷新设置页时释放旧文档注册的原生事件，避免重复处理后续请求。
  onScopeDispose(() => {
    disposed = true
    unlistenRequest?.()
  })

  /**
   * 统一的MCP取消处理
   */
  async function handleMcpCancel() {
    try {
      // 发送取消信息并退出应用
      await sendMcpResponse('CANCELLED')
    }
    catch (error) {
      console.error('MCP取消处理失败:', error)
    }
  }

  /**
   * 显示MCP弹窗
   */
  function showMcpDialog(request: McpRequest, visible = true) {
    if (visible) {
      mcpRequest.value = request
      showMcpPopup.value = true
    }

    // 由原生进程负责通知去重，避免网络请求拖延界面初始化。
    invoke('notify_popup', {
      message: request.message,
      predefinedOptions: request.predefined_options ?? [],
      isMarkdown: request.is_markdown ?? false,
    }).catch(error => console.error('启动弹窗通知失败:', error))
  }

  /**
   * 检查MCP模式
   */
  async function checkMcpMode() {
    const args = await readStartupData<{ mcp_request?: string, popup_generation?: number }>('get_cli_args')
    if (disposed)
      return
    if (args.mcp_request === undefined) {
      return { isMcp: false, mcpContent: null }
    }

    // 原生入口已经分流纯 Telegram 模式。读取失败时保留错误和刷新入口。
    const content = await readStartupData<McpRequest>('read_mcp_request', { filePath: args.mcp_request })
    // 快速刷新时，已卸载的页面不能再展示请求或发起通知。
    if (disposed)
      return
    if (!content || typeof content.message !== 'string') {
      throw new Error('弹窗请求缺少有效的消息内容')
    }
    // Rust 未提供选项时会写入 null，旧请求也可能省略此字段。
    const options = content.predefined_options
    if (options != null && (!Array.isArray(options) || options.some(option => typeof option !== 'string'))) {
      throw new Error('弹窗请求的预定义选项应为文本列表')
    }
    if (content.is_markdown != null && typeof content.is_markdown !== 'boolean') {
      throw new Error('弹窗请求的 Markdown 设置应为布尔值')
    }
    showMcpDialog({ ...content, popup_generation: args.popup_generation })
    return { isMcp: true, mcpContent: content }
  }

  /**
   * 设置MCP事件监听器
   */
  async function setupMcpEventListener() {
    if (disposed)
      return
    try {
      const unlisten = await listen<McpRequest>('mcp-request', async (event) => {
        // 常驻设置页收到的事件仍需按当前配置判断是否显示界面。
        let visible = true
        try {
          const config = await invoke<{ enabled: boolean, hide_frontend_popup: boolean }>('get_telegram_config')
          visible = !(config.enabled && config.hide_frontend_popup)
        }
        catch (error) {
          console.error('获取 Telegram 配置失败:', error)
        }
        if (!disposed)
          showMcpDialog(event.payload, visible)
      })
      if (disposed)
        unlisten()
      else
        unlistenRequest = unlisten
    }
    catch (error) {
      console.error('设置MCP事件监听器失败:', error)
    }
  }

  return {
    mcpRequest,
    showMcpPopup,
    handleMcpResponse: sendMcpResponse,
    handleMcpCancel,
    showMcpDialog,
    checkMcpMode,
    setupMcpEventListener,
  }
}
