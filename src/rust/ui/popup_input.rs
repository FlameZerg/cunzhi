//! Windows 命令行弹窗的宿主窗口输入与首次激活。
use tauri::WebviewWindow;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    DefWindowProcW, SetForegroundWindow, WM_KEYDOWN, WM_NCDESTROY, WM_SYSDEADCHAR,
};

// Windows 通过回调地址和编号共同标识本窗口的子类过程。
const POPUP_INPUT_ID: usize = 1;

// 只比较本次会话最后一次输入的时间戳，不读取按键或鼠标内容。
pub(super) fn last_input_tick() -> Option<u32> {
    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    // 安全性：结构体已按 Win32 要求填写长度，调用期间指针指向有效的栈内存。
    if unsafe { GetLastInputInfo(&mut info) }.as_bool() {
        Some(info.dwTime)
    } else {
        log::warn!("无法读取最近输入时间，弹窗将等待点击激活");
        None
    }
}

// Tao 0.33 在合成按键及输入法字符时持锁调用 PeekMessageW，重入的焦点消息可能再次
// 请求同一把锁。弹窗的输入、录制和快捷键都由 WebView2 子窗口处理，宿主无需合成这些事件。
unsafe extern "system" fn popup_window_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    subclass_id: usize,
    _data: usize,
) -> LRESULT {
    // 安全性：仅转交当前系统回调收到的原始句柄和参数，未保存窗口指针或借用数据。
    unsafe {
        // 覆盖普通键、系统键及对应的字符和死键。由系统保留 Alt+F4 等默认行为。
        if (WM_KEYDOWN..=WM_SYSDEADCHAR).contains(&message) {
            return DefWindowProcW(hwnd, message, wparam, lparam);
        }
        if message == WM_NCDESTROY {
            let removed = RemoveWindowSubclass(hwnd, Some(popup_window_proc), subclass_id);
            if !removed.as_bool() {
                log::warn!("移除弹窗按键处理失败");
            }
        }
        // 焦点、输入法组合、菜单和尺寸消息仍需经过 Wry 和 Tao 的窗口过程。
        DefSubclassProc(hwnd, message, wparam, lparam)
    }
}

pub(super) fn show(window: &WebviewWindow, input_before_creation: Option<u32>) -> tauri::Result<()> {
    let hwnd = match window.hwnd() {
        Ok(hwnd) => hwnd,
        Err(e) => {
            log::warn!("获取弹窗句柄失败，窗口将等待点击激活: {}", e);
            return window.show();
        }
    };
    // 安全性：在创建窗口的主线程、首次显示前安装。回调随宿主窗口销毁而移除。
    let installed = unsafe { SetWindowSubclass(hwnd, Some(popup_window_proc), POPUP_INPUT_ID, 0) };
    if !installed.as_bool() {
        log::warn!("安装弹窗按键处理失败，窗口将等待点击激活");
        return window.show();
    }
    window.show()?;

    let Some(before) = input_before_creation else {
        return Ok(());
    };
    if last_input_tick() != Some(before) {
        log::info!("弹窗创建期间检测到输入，保留当前前台窗口");
        return Ok(());
    }
    // 安全性：在主线程使用当前窗口的句柄，只申请一次，避免 Tao 模拟 Alt 按键。
    let activated = unsafe { SetForegroundWindow(hwnd) };
    if !activated.as_bool() {
        log::info!("系统未授予弹窗前台焦点，可点击窗口激活");
    }
    Ok(())
}
