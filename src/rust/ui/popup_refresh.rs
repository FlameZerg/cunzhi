//! Windows 弹窗加载异常时，提供独立于 Vue 和页面脚本的原生刷新入口。
use super::popup_input;
use crate::config::{AppState, PopupStatus};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, MenuItemKind};
use tauri::{AppHandle, Manager, WebviewWindow};

const REFRESH_ID: &str = "refresh-popup";
const MENU_ID: &str = "popup-recovery";
const SHOW_MENU_AFTER: Duration = Duration::from_secs(5);
const MENU_DISPATCH_TIMEOUT: Duration = Duration::from_secs(2);
// 每个命令行弹窗都有独立进程，页面刷新只重建 WebView 的文档。
static WINDOW_CREATED: AtomicBool = AtomicBool::new(false);

pub(crate) struct PopupLoad {
    generation: AtomicUsize,
    script_generation: AtomicUsize,
    input_before_creation: Option<u32>,
}

pub(crate) fn watch_window_creation() -> PopupLoad {
    // 此阶段还没有窗口句柄，单独记录控制器创建或原生初始化的停滞。
    tauri::async_runtime::spawn(async {
        tokio::time::sleep(SHOW_MENU_AFTER).await;
        if !WINDOW_CREATED.load(Ordering::Relaxed) {
            log::warn!(
                "弹窗原生初始化超过 {} 秒，尚未完成窗口显示，进程号 {}",
                SHOW_MENU_AFTER.as_secs(),
                std::process::id()
            );
        }
    });
    PopupLoad {
        generation: AtomicUsize::new(0),
        script_generation: AtomicUsize::new(0),
        input_before_creation: popup_input::last_input_tick(),
    }
}

pub(crate) fn install_and_show(window: &WebviewWindow) -> tauri::Result<()> {
    window.on_menu_event(|window, event| {
        if event.id() != REFRESH_ID {
            return;
        }
        let Some(popup) = window.get_webview_window(window.label()) else {
            log::warn!("无法刷新，弹窗已关闭");
            return;
        };
        // 写入大回复时不在窗口线程等待标准输出锁，已写出的请求也不能再次加载。
        let state = window.state::<AppState>();
        match state.popup_status.try_lock() {
            Ok(status) if *status == PopupStatus::Pending => {}
            Ok(_) | Err(std::sync::TryLockError::WouldBlock) => return,
            Err(std::sync::TryLockError::Poisoned(e)) => {
                log::error!("刷新时无法读取弹窗回复状态: {}", e);
                return;
            }
        }
        // 直接重载当前 WebView，保持窗口和父进程的响应通道。
        if let Err(e) = popup.as_ref().reload() {
            log::error!("刷新弹窗失败: {}", e);
        }
    });

    // 仅在未收到 WebView2 导航开始事件时补计时，避免覆盖脚本已经取得的编号。
    let load = window.state::<PopupLoad>();
    if load.generation.load(Ordering::Relaxed) == 0 {
        watch_loading(window.app_handle());
    }
    // 显示或首次激活也可能触发窗口消息，完成后再结束原生初始化计时。
    popup_input::show(window, load.input_before_creation)?;
    WINDOW_CREATED.store(true, Ordering::Relaxed);
    Ok(())
}

pub fn watch_loading(app: &AppHandle) {
    let Some(load) = app.try_state::<PopupLoad>() else {
        return;
    };
    let generation = load.generation.fetch_add(1, Ordering::Relaxed).wrapping_add(1);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SHOW_MENU_AFTER).await;
        let load = app.state::<PopupLoad>();
        if load.generation.load(Ordering::Relaxed) != generation {
            return;
        }
        // 即使主线程无法处理消息，也能在后台留下超时记录。
        let stage = if load.script_generation.load(Ordering::Relaxed) == generation {
            "等待请求、回复配置、快捷键或首帧"
        } else {
            "等待页面脚本"
        };
        log::warn!(
            "弹窗等待 {} 秒仍未就绪，阶段为{}，进程号 {}",
            SHOW_MENU_AFTER.as_secs(),
            stage,
            std::process::id()
        );
        let (completed, result) = tokio::sync::oneshot::channel();
        let handle = app.clone();
        if let Err(e) = app.run_on_main_thread(move || {
            if let Err(e) = show_refresh_menu(&handle, generation) {
                log::error!("显示原生刷新菜单失败: {}", e);
            }
            // 迟到的回执在超时后自动丢弃，主线程仍可继续完成本次恢复。
            let _ = completed.send(());
        }) {
            log::error!("无法调度弹窗加载检查: {}", e);
            return;
        }
        let handled = tokio::time::timeout(MENU_DISPATCH_TIMEOUT, result).await;
        if !matches!(handled, Ok(Ok(()))) && load.generation.load(Ordering::Relaxed) == generation {
            log::warn!(
                "窗口线程在 {} 秒内未完成刷新菜单处理，进程号 {}",
                MENU_DISPATCH_TIMEOUT.as_secs(),
                std::process::id()
            );
        }
    });
}

pub fn page_started(app: &AppHandle) -> Option<usize> {
    let load = app.try_state::<PopupLoad>()?;
    if load.generation.load(Ordering::Relaxed) == 0 {
        watch_loading(app);
    }
    let generation = load.generation.load(Ordering::Relaxed);
    // index.html 已先行注册 F5。让录制、提交拦截和自定义绑定都优先于浏览器刷新。
    load.script_generation.store(generation, Ordering::Relaxed);
    if let Some(menu) = app.get_webview_window("main").and_then(|window| window.menu()) {
        if let Err(e) = set_refresh_key(&menu, None) {
            log::error!("移交弹窗刷新快捷键失败: {}", e);
        }
    }
    Some(generation)
}

fn set_refresh_key(menu: &Menu<tauri::Wry>, key: Option<&str>) -> tauri::Result<()> {
    if menu.id() == MENU_ID {
        if let Some(MenuItemKind::MenuItem(item)) = menu.get(REFRESH_ID) {
            item.set_accelerator(key)?;
        }
    }
    Ok(())
}

fn show_refresh_menu(app: &AppHandle, generation: usize) -> tauri::Result<()> {
    // 主线程排队期间页面可能已经就绪，安装菜单前再检查一次。
    let load = app.state::<PopupLoad>();
    if load.generation.load(Ordering::Relaxed) != generation {
        return Ok(());
    }
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    // 旧菜单可跨导航存活，脚本未启动时重新启用原生 F5。
    let key = (load.script_generation.load(Ordering::Relaxed) != generation).then_some("F5");
    if let Some(menu) = window.menu() {
        set_refresh_key(&menu, key)?;
    } else {
        let refresh = MenuItem::with_id(&window, REFRESH_ID, "刷新界面", true, key)?;
        let menu = Menu::with_id_and_items(&window, MENU_ID, &[&refresh])?;
        window.set_menu(menu)?;
        log::info!("已显示原生刷新菜单，进程号 {}", std::process::id());
    }
    Ok(())
}

pub fn mark_ready(window: &WebviewWindow, generation: usize) -> tauri::Result<()> {
    if let Some(load) = window.try_state::<PopupLoad>() {
        // 仅当前页面能取消自己的超时检查，迟到的旧页面回调不能撤下新页面的菜单。
        let expected = load.generation.compare_exchange(
            generation,
            generation.wrapping_add(1),
            Ordering::Relaxed,
            Ordering::Relaxed,
        );
        if expected.is_err() {
            return Ok(());
        }
        if window.menu().is_some_and(|menu| menu.id() == MENU_ID) {
            window.remove_menu()?;
        }
        log::info!("弹窗已就绪，进程号 {}", std::process::id());
    }
    Ok(())
}
