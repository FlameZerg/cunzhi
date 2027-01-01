// 便携版使用图形子系统，双击时直接打开设置，MCP 客户端通过继承的管道通信。
#![cfg_attr(all(windows, feature = "portable"), windows_subsystem = "windows")]

use cunzhi::{log_important, mcp::run_server, utils::auto_init_logger};

#[cfg(all(windows, feature = "portable"))]
fn use_mcp_server() -> bool {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{GetFileType, FILE_TYPE_PIPE};

    // 弹窗子进程也有重定向的标准流，必须优先按 --mcp-request 分派。
    if let Some(argument) = std::env::args_os().nth(1) {
        return argument == "--mcp";
    }

    let input = HANDLE(std::io::stdin().as_raw_handle());
    // 安全性：只查询进程标准输入句柄的类型，不读取、接管或关闭句柄。
    !input.is_invalid() && unsafe { GetFileType(input) == FILE_TYPE_PIPE }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    auto_init_logger()?;

    // 在建立服务运行时之前进入现有 GUI 入口，避免弹窗和 Telegram 模式嵌套运行时。
    #[cfg(all(windows, feature = "portable"))]
    if !use_mcp_server() {
        cunzhi::app::handle_cli_args()?;
        return Ok(());
    }

    log_important!(info, "启动 MCP 服务器");
    tokio::runtime::Runtime::new()?.block_on(run_server())
}
