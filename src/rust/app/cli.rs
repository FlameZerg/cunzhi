use crate::config::{load_standalone_config, AppConfig};
use crate::telegram::handle_telegram_only_mcp_request;
use crate::log_important;
use crate::app::builder::{run_popup, run_tauri_app};
use anyhow::Result;

/// 刷新后按进程原始参数恢复弹窗，页面和通知共用同一套模式判断。
pub(crate) fn mcp_request_path() -> Option<String> {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() == Some("--mcp-request") {
        return args.next();
    }
    None
}

/// 处理命令行参数
pub fn handle_cli_args() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();

    match args.len() {
        // 无参数：正常启动GUI
        1 => {
            run_tauri_app();
        }
        // 单参数：帮助或版本
        2 => {
            match args[1].as_str() {
                "--help" | "-h" => print_help(),
                "--version" | "-v" => print_version(),
                _ => {
                    eprintln!("未知参数: {}", args[1]);
                    print_help();
                    std::process::exit(1);
                }
            }
        }
        // 多参数：MCP请求模式
        _ => {
            if args[1] == "--mcp-request" && args.len() >= 3 {
                handle_mcp_request(&args[2])?;
            } else {
                eprintln!("无效的命令行参数");
                print_help();
                std::process::exit(1);
            }
        }
    }

    Ok(())
}

/// 处理MCP请求
fn handle_mcp_request(request_file: &str) -> Result<()> {
    // 检查Telegram配置，决定是否启用纯Telegram模式
    match load_standalone_config() {
        Ok(config) => {
            let telegram_config = &config.telegram_config;
            if telegram_config.enabled && telegram_config.hide_frontend_popup {
                // 纯Telegram模式：不启动GUI，直接处理
                if let Err(e) = tokio::runtime::Runtime::new()
                    .unwrap()
                    .block_on(handle_telegram_only_mcp_request(request_file))
                {
                    log_important!(error, "处理Telegram请求失败: {}", e);
                    std::process::exit(1);
                }
            } else {
                // 正常模式：启动GUI处理弹窗
                run_popup(config);
            }
        }
        Err(e) => {
            log_important!(warn, "加载Telegram配置失败: {}，使用默认GUI模式", e);
            // 使用同一次配置读取的结果，避免在启动窗口时重复访问故障文件。
            run_popup(AppConfig::default());
        }
    }
    Ok(())
}

/// 显示帮助信息
fn print_help() {
    // 便携版将设置、MCP 服务和请求弹窗放在同一个程序中。
    let portable = cfg!(all(windows, feature = "portable"));
    let program = if portable { "寸止.exe" } else { "等一下" };
    println!("寸止 - 智能代码审查工具");
    println!();
    println!("用法:");
    println!("  {program}                    启动设置界面");
    if portable {
        println!("  {program} --mcp              启动 MCP 服务（客户端管道启动时可省略）");
    }
    println!("  {program} --mcp-request <文件>  处理 MCP 请求");
    println!("  {program} --help             显示此帮助信息");
    println!("  {program} --version          显示版本信息");
}

/// 显示版本信息
fn print_version() {
    println!("寸止 v{}", env!("CARGO_PKG_VERSION"));
}
