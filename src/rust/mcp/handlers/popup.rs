use anyhow::{Context, Result};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::mcp::types::PopupRequest;
use crate::mcp::utils::generate_request_id;

/// 弹窗会等待用户操作，避免等待子进程期间占用 MCP 或设置页的异步工作线程。
pub async fn create_tauri_popup_async(request: PopupRequest) -> Result<String> {
    tokio::task::spawn_blocking(move || create_tauri_popup(&request))
        .await
        .context("等待弹窗任务失败")?
}

/// 创建 Tauri 弹窗
///
/// 便携版复用当前程序，双程序版本优先调用同目录的 UI 命令。
pub fn create_tauri_popup(request: &PopupRequest) -> Result<String> {
    // 查找程序和序列化均成功后才创建文件，避免启动失败时遗留请求。
    let command_path = find_ui_command()?;
    let request_json = serde_json::to_vec(request)?;
    // 每次启动独占一份文件，即使业务请求编号相同，刷新也只会重读本次请求。
    let temp_file = std::env::temp_dir().join(format!("mcp_request_{}.json", generate_request_id()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp_file)
        .context("创建弹窗请求文件失败")?;
    let written = file.write_all(&request_json).context("写入弹窗请求失败");
    drop(file);
    // 子进程可能长时间等待用户，写入后立即释放序列化副本。
    drop(request_json);

    // 等待整个原生进程退出，WebView 重载期间保持请求文件可用。
    let output = written.and_then(|()| {
        Command::new(command_path)
            .arg("--mcp-request")
            .arg(&temp_file)
            .output()
            .context("启动或等待弹窗进程失败")
    });
    // 写入或启动失败也经过同一个清理点，清理错误不能覆盖已经收到的回复。
    if let Err(e) = fs::remove_file(&temp_file) {
        log::warn!("清理弹窗请求文件失败: {}", e);
    }
    let output = output?;

    if output.status.success() {
        let response = String::from_utf8_lossy(&output.stdout);
        let response = response.trim();
        if response.is_empty() {
            Ok("用户取消了操作".to_string())
        } else {
            Ok(response.to_string())
        }
    } else {
        let error = String::from_utf8_lossy(&output.stderr);
        anyhow::bail!("UI进程失败: {}", error);
    }
}

/// 选择处理 --mcp-request 的程序。
fn find_ui_command() -> Result<PathBuf> {
    // 便携版只分发一个文件，弹窗始终使用当前版本，即使 PATH 中还有旧版等一下。
    if cfg!(all(windows, feature = "portable")) {
        return std::env::current_exe().context("无法定位寸止便携版程序");
    }

    // 1. 优先尝试与当前 MCP 服务器同目录的等一下命令
    if let Ok(current_exe) = std::env::current_exe() {
        if let Some(exe_dir) = current_exe.parent() {
            // Windows 需要检查带 .exe 后缀的同版本程序，避免误用 PATH 中的旧弹窗。
            let local_ui_path = exe_dir.join(format!("等一下{}", std::env::consts::EXE_SUFFIX));
            if local_ui_path.is_file() && is_executable(&local_ui_path) {
                return Ok(local_ui_path);
            }
        }
    }

    // 2. 尝试全局命令（最常见的部署方式）
    if test_command_available("等一下") {
        return Ok(PathBuf::from("等一下"));
    }

    // 3. 如果都找不到，返回详细错误信息
    anyhow::bail!(
        "找不到等一下 UI 命令。请确保：\n\
         1. 已编译项目：cargo build --release\n\
         2. 或已全局安装：./install.sh\n\
         3. 或等一下命令在同目录下"
    )
}

/// 测试命令是否可用
fn test_command_available(command: &str) -> bool {
    Command::new(command)
        .arg("--version")
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

/// 检查文件是否可执行
fn is_executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .map(|metadata| metadata.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }

    #[cfg(windows)]
    {
        // Windows 上检查文件扩展名
        path.extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("exe"))
            .unwrap_or(false)
    }
}
