import { invoke } from '@tauri-apps/api/core'

// 仅限制可以安全重读的启动数据，提交和通知具有副作用，不能因超时自动重试。
const startupReads = {
  get_cli_args: '读取启动参数',
  read_mcp_request: '读取弹窗请求',
  get_ui_settings: '读取窗口及回复设置',
  get_shortcut_config: '读取快捷键设置',
}
const READ_TIMEOUT_MS = 15000

export async function readStartupData<T>(command: keyof typeof startupReads, args?: Record<string, unknown>): Promise<T> {
  let timer: number | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      reject(new Error(`${startupReads[command]}超时，请刷新界面重试`))
    }, READ_TIMEOUT_MS)
  })
  try {
    // 只在胜出的读取之后更新界面，过期的 IPC 返回值不会覆盖错误页或新表单。
    return await Promise.race([invoke<T>(command, args), timeout])
  }
  finally {
    window.clearTimeout(timer)
  }
}
