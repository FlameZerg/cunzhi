use crate::config::{load_standalone_config, AppConfig, AppState};
use crate::ui::AudioController;
use crate::app::{setup::setup_application, commands::*};
use crate::log_important;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use tauri::Builder;
#[cfg(windows)]
use tauri::Manager;

/// 构建Tauri应用
pub fn build_tauri_app() -> Builder<tauri::Wry> {
    // 在创建原生窗口前完成磁盘读取，避免首屏等待配置锁或读到临时默认值。
    let config = load_standalone_config().unwrap_or_else(|e| {
        log_important!(warn, "读取启动配置失败，使用默认配置: {}", e);
        AppConfig::default()
    });
    build_with_config(config)
}

fn build_with_config(config: AppConfig) -> Builder<tauri::Wry> {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())

        .manage(AppState {
            config: Mutex::new(config),
            ..AppState::default()
        })
        .manage(AudioController {
            should_stop: Arc::new(AtomicBool::new(false)),
        })
        .invoke_handler(tauri::generate_handler![
            // 基础应用命令
            get_app_info,
            get_always_on_top,
            set_always_on_top,
            sync_window_state,
            reload_config,

            // 音频命令
            get_audio_notification_enabled,
            set_audio_notification_enabled,
            get_audio_url,
            set_audio_url,
            play_notification_sound,
            test_audio_sound,
            stop_audio_sound,
            get_available_audio_assets,
            refresh_audio_assets,

            // 主题和窗口命令
            get_theme,
            set_theme,
            get_window_config,
            set_window_config,
            get_reply_config,
            set_reply_config,
            get_ui_settings,
            get_window_settings,
            set_window_settings,
            get_window_settings_for_mode,
            get_window_constraints_cmd,
            get_current_window_size,
            apply_window_constraints,
            update_window_size,

            // 字体命令
            get_font_config,
            set_font_family,
            set_font_size,
            set_custom_font_family,
            get_font_family_options,
            get_font_size_options,
            reset_font_config,

            // MCP 命令
            get_mcp_tools_config,
            set_mcp_tool_enabled,
            get_mcp_tools_status,
            reset_mcp_tools_config,
            send_mcp_response,
            get_cli_args,
            read_mcp_request,
            notify_popup,
            popup_ready,
            select_image_files,
            build_mcp_send_response,
            build_mcp_continue_response,
            create_test_popup,
            
            // acemcp命令（迁移至 tools::acemcp::commands）
            crate::mcp::tools::acemcp::commands::get_acemcp_config,
            crate::mcp::tools::acemcp::commands::save_acemcp_config,
            crate::mcp::tools::acemcp::commands::test_acemcp_connection,
            crate::mcp::tools::acemcp::commands::read_acemcp_logs,
            crate::mcp::tools::acemcp::commands::clear_acemcp_cache,
            crate::mcp::tools::acemcp::commands::debug_acemcp_search,
            crate::mcp::tools::acemcp::commands::execute_acemcp_tool,

            // 自定义prompt命令
            get_custom_prompt_config,
            add_custom_prompt,
            update_custom_prompt,
            delete_custom_prompt,
            set_custom_prompt_enabled,
            update_custom_prompt_order,
            update_conditional_prompt_state,

            // 快捷键命令
            get_shortcut_config,
            update_shortcut_binding,
            reset_shortcuts_to_default,

            // 配置管理命令
            get_config_file_path,

            // Telegram 命令
            get_telegram_config,
            set_telegram_config,
            test_telegram_connection_cmd,
            auto_get_chat_id,
            start_telegram_sync,

            // 系统命令
            open_external_url,
            exit_app,
            handle_app_exit_request,
            force_exit_app,
            reset_exit_attempts_cmd,

            // 更新命令
            check_for_updates,
            download_and_install_update,
            get_current_version,
            restart_app
        ])
        .on_page_load(|webview, payload| {
            log::info!(
                "窗口 {} 页面加载阶段: {:?}，进程号 {}",
                webview.label(),
                payload.event(),
                std::process::id()
            );
            #[cfg(windows)]
            if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                crate::ui::popup_refresh::watch_loading(webview.app_handle());
            }
        })
        .setup(|app| setup_application(app.handle()))
}

/// 运行Tauri应用
pub fn run_tauri_app() {
    run_builder(None);
}

/// 复用命令行判断 Telegram 模式时读取的同一份配置。
pub(super) fn run_popup(config: AppConfig) {
    run_builder(Some(config));
}

fn run_builder(popup_config: Option<AppConfig>) {
    let context = tauri::generate_context!();
    #[cfg(windows)]
    let context = {
        let mut context = context;
        // WebView2 创建控制器期间会处理窗口消息，此时先避免接收键盘和焦点事件。
        if let Some(main) = context.config_mut().app.windows.iter_mut().find(|w| w.label == "main") {
            main.visible = false;
            main.focus = false;
            if let Some(config) = &popup_config {
                // 创建控制器时就使用最终的客户区尺寸，避免首帧绘制中途调整大小和层级。
                let size = &config.ui_config.window_config;
                main.width = size.current_width();
                main.height = size.current_height();
                main.min_width = Some(size.min_width);
                main.min_height = Some(size.min_height);
                main.max_width = Some(size.max_width);
                main.max_height = Some(size.max_height);
                main.always_on_top = config.ui_config.always_on_top;
                // 与 index.html 的启动层一致，覆盖 WebView 首次提交画面前的空白区域。
                main.background_color = Some(tauri::window::Color(16, 16, 20, 255));
            }
        }
        context
    };

    let builder = match popup_config {
        Some(config) => {
            let builder = build_with_config(config);
            // 首次导航可能早于 setup，创建 WebView 前就登记当前弹窗的加载状态。
            #[cfg(windows)]
            let builder = builder.manage(crate::ui::popup_refresh::watch_window_creation());
            builder
        }
        None => build_tauri_app(),
    };
    log::info!("开始创建应用窗口，进程号 {}", std::process::id());
    builder.run(context).expect("运行应用失败");
}
