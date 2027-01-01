use crate::config::{apply_window_settings, AppState};
use crate::ui::{initialize_audio_asset_manager, setup_window_event_listeners};
use crate::ui::exit_handler::setup_exit_handlers;
use crate::log_important;
use tauri::{AppHandle, Manager};

/// 应用设置和初始化
pub fn setup_application(app_handle: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    // Windows 命令行弹窗已经在创建前应用配置，避免再次触发尺寸和焦点消息。
    let windows_popup = cfg!(windows) && super::cli::mcp_request_path().is_some();
    if !windows_popup {
        apply_window_settings(&app_handle.state::<AppState>(), app_handle)?;
    }

    // 初始化音频资源管理器
    if let Err(e) = initialize_audio_asset_manager(app_handle) {
        log_important!(warn, "初始化音频资源管理器失败: {}", e);
    }

    // 设置窗口事件监听器
    setup_window_event_listeners(app_handle);

    // 设置退出处理器
    if let Err(e) = setup_exit_handlers(app_handle) {
        log_important!(warn, "设置退出处理器失败: {}", e);
    }

    #[cfg(windows)]
    {
        let window = app_handle.get_webview_window("main")
            .ok_or("无法显示主窗口，未找到 main")?;
        // 弹窗在显示前接入输入处理和刷新菜单，独立设置页沿用正常激活方式。
        if windows_popup {
            crate::ui::popup_refresh::install_and_show(&window)?;
        } else {
            window.show()?;
            if let Err(e) = window.set_focus() {
                log_important!(warn, "窗口已显示，获取焦点失败: {}", e);
            }
        }
    }
    log::info!("原生窗口初始化完成，进程号 {}", std::process::id());
    Ok(())
}
