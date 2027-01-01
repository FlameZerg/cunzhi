import type { ShortcutBinding, ShortcutConfig, ShortcutKey } from '../types/popup'
import { invoke } from '@tauri-apps/api/core'
import { computed, ref } from 'vue'
import { readStartupData } from './readStartupData'

// 标准化按键名称
export function normalizeShortcutKey(key: string): string {
  // 处理特殊键名
  const keyMap: Record<string, string> = {
    ' ': 'Space',
    'Enter': 'Enter',
    'Tab': 'Tab',
    'ArrowUp': 'Up',
    'ArrowDown': 'Down',
    'ArrowLeft': 'Left',
    'ArrowRight': 'Right',
    'Delete': 'Del',
    'Insert': 'Ins',
    'PageUp': 'PgUp',
    'PageDown': 'PgDn',
    'Home': 'Home',
    'End': 'End',
  }

  return keyMap[key] || key.toUpperCase()
}

/**
 * 自定义快捷键管理
 */
export function useShortcuts() {
  const shortcutConfig = ref<ShortcutConfig>({
    shortcuts: {},
  })

  // 检测操作系统
  const isMac = computed(() => {
    if (typeof navigator !== 'undefined') {
      return navigator.platform.toUpperCase().includes('MAC')
    }
    return false
  })

  // 返回实际加载状态，弹窗用它判断快捷键是否就绪。
  async function loadShortcutConfig(): Promise<boolean> {
    try {
      // 快捷键读取超时也要解除等待，允许操作栏提示用户使用按钮。
      const config = await readStartupData<ShortcutConfig>('get_shortcut_config')
      if (!config?.shortcuts || typeof config.shortcuts !== 'object')
        throw new Error('快捷键配置缺少有效的绑定列表')
      shortcutConfig.value = config
      return true
    }
    catch (error) {
      console.error('加载快捷键配置失败:', error)
      return false
    }
  }

  // 保存快捷键配置
  async function saveShortcutBinding(shortcutId: string, binding: ShortcutBinding) {
    try {
      await invoke('update_shortcut_binding', {
        shortcutId,
        binding,
      })
      shortcutConfig.value = { shortcuts: { ...shortcutConfig.value.shortcuts, [shortcutId]: binding } }
    }
    catch (error) {
      console.error('保存快捷键配置失败:', error)
      throw error
    }
  }

  // 重置快捷键为默认值
  async function resetShortcutsToDefault() {
    try {
      await invoke('reset_shortcuts_to_default')
      const loaded = await loadShortcutConfig()
      if (!loaded)
        throw new Error('快捷键已重置，但读取新配置失败，请刷新界面')
    }
    catch (error) {
      console.error('重置快捷键失败:', error)
      throw error
    }
  }

  // 将快捷键组合转换为字符串表示
  function shortcutKeyToString(shortcutKey: ShortcutKey): string {
    const parts: string[] = []

    if (isMac.value) {
      if (shortcutKey.meta)
        parts.push('⌘')
      if (shortcutKey.ctrl)
        parts.push('⌃')
      if (shortcutKey.alt)
        parts.push('⌥')
      if (shortcutKey.shift)
        parts.push('⇧')
    }
    else {
      if (shortcutKey.ctrl)
        parts.push('Ctrl')
      if (shortcutKey.alt)
        parts.push('Alt')
      if (shortcutKey.shift)
        parts.push('Shift')
      if (shortcutKey.meta)
        parts.push('Meta')
    }

    parts.push(shortcutKey.key)
    return parts.join(isMac.value ? '' : '+')
  }

  // 统一冲突检测的大小写，兼容设置页早期录制的全大写键名。
  function shortcutKeyToMagicKey(shortcutKey: ShortcutKey): string {
    const parts: string[] = []

    if (shortcutKey.ctrl)
      parts.push('Ctrl')
    if (shortcutKey.alt)
      parts.push('Alt')
    if (shortcutKey.shift)
      parts.push('Shift')
    if (shortcutKey.meta)
      parts.push('Meta')

    parts.push(normalizeShortcutKey(shortcutKey.key).toUpperCase())
    return parts.join('+')
  }

  // 检查快捷键是否冲突（全局唯一，不区分作用域）
  function checkShortcutConflict(newBinding: ShortcutBinding, excludeId?: string): string | null {
    const newKeyStr = shortcutKeyToMagicKey(newBinding.key_combination)

    for (const [id, binding] of Object.entries(shortcutConfig.value.shortcuts)) {
      if (id === excludeId)
        continue

      const existingKeyStr = shortcutKeyToMagicKey(binding.key_combination)
      if (existingKeyStr === newKeyStr) {
        return binding.name
      }
    }

    return null
  }

  // 获取指定动作的快捷键
  function getShortcutByAction(action: string): ShortcutBinding | null {
    for (const binding of Object.values(shortcutConfig.value.shortcuts)) {
      if (binding.enabled && binding.action === action) {
        return binding
      }
    }
    return null
  }

  // 获取快速发送快捷键的显示文本
  const quickSubmitShortcutText = computed(() => {
    const binding = getShortcutByAction('submit')
    if (!binding) {
      return '点击发送'
    }
    return `${shortcutKeyToString(binding.key_combination)} ${binding.name}`
  })

  // 获取增强快捷键的显示文本
  const enhanceShortcutText = computed(() => {
    const binding = getShortcutByAction('enhance')
    if (!binding) {
      return '点击增强'
    }
    return `${shortcutKeyToString(binding.key_combination)} ${binding.name}`
  })

  // 获取继续快捷键的显示文本
  const continueShortcutText = computed(() => {
    const binding = getShortcutByAction('continue')
    if (!binding) {
      return '点击继续'
    }
    return `${shortcutKeyToString(binding.key_combination)} ${binding.name}`
  })

  // 录制和使用快捷键共用键名规则，兼容旧配置中的 Enter 和 ENTER 等写法。
  function getShortcutAction(event: KeyboardEvent) {
    const key = normalizeShortcutKey(event.key).toUpperCase()
    for (const binding of Object.values(shortcutConfig.value.shortcuts)) {
      if (!binding.enabled || !['submit', 'continue', 'enhance'].includes(binding.action))
        continue
      const combo = binding.key_combination
      if (combo.ctrl === event.ctrlKey && combo.alt === event.altKey
        && combo.shift === event.shiftKey && combo.meta === event.metaKey
        && normalizeShortcutKey(combo.key).toUpperCase() === key)
        return binding.action
    }
    return null
  }

  return {
    shortcutConfig,
    isMac,
    loadShortcutConfig,
    saveShortcutBinding,
    resetShortcutsToDefault,
    shortcutKeyToString,
    shortcutKeyToMagicKey,
    checkShortcutConflict,
    getShortcutByAction,
    quickSubmitShortcutText,
    enhanceShortcutText,
    continueShortcutText,
    getShortcutAction,
  }
}
