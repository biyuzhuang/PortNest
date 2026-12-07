//! PortNest - SSH / SFTP 桌面工作区

pub mod ai;
pub mod commands;
pub mod connection;
pub mod db;
pub mod error;
pub mod protocol;
pub mod storage;
mod webview;

pub use error::{Error, Result};

use std::path::PathBuf;
use tauri::Manager;
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter};

pub fn app_data_dir() -> PathBuf {
    let directory_name = if cfg!(dev) { "PortNestDev" } else { "PortNest" };

    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(directory_name)
}

/// 日志 Guard - 保持日志写入线程存活直到应用结束
pub struct LogGuard {
    _guard: WorkerGuard,
}

fn init_tracing(app_dir: &PathBuf) -> LogGuard {
    let log_dir = app_dir.join("logs");
    std::fs::create_dir_all(&log_dir).ok();

    let file_appender = tracing_appender::rolling::daily(&log_dir, "portnest.log");
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);

    // 默认只记录 info 以上级别，避免 russh 的 TRACE 流量日志写满磁盘（曾一天
    // 500MB+）。需要详细排查时可用 RUST_LOG 覆盖，例如 RUST_LOG=portnest_lib=debug。
    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("portnest_lib=info,russh=warn"));

    tracing_subscriber::registry()
        .with(env_filter)
        .with(
            tracing_subscriber::fmt::layer()
                .with_writer(non_blocking)
                .with_ansi(false),
        )
        .init();

    LogGuard { _guard: guard }
}

fn init_app_state(app_dir: PathBuf) -> Result<(commands::AppState, LogGuard)> {
    let log_guard = init_tracing(&app_dir);
    tracing::info!("PortNest 启动中...");
    let state = commands::AppState::new(app_dir)?;
    Ok((state, log_guard))
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_skip_taskbar(false);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show_item = MenuItem::with_id(app, "tray-show", "显示 PortNest", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "tray-quit", "退出 PortNest", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

    let tray = if let Some(tray) = app.tray_by_id("main") {
        tray.set_menu(Some(menu))?;
        tray
    } else {
        let mut builder = TrayIconBuilder::with_id("main")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .tooltip("PortNest");
        if let Some(icon) = app.default_window_icon() {
            builder = builder.icon(icon.clone());
        }
        builder.build(app)?
    };

    tray.set_show_menu_on_left_click(false)?;
    tray.on_menu_event(|app, event| match event.id.as_ref() {
        "tray-show" => show_main_window(app),
        "tray-quit" => app.exit(0),
        _ => {}
    });
    tray.on_tray_icon_event(|tray, event| match event {
        TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } => show_main_window(tray.app_handle()),
        TrayIconEvent::DoubleClick {
            button: MouseButton::Left,
            ..
        } => show_main_window(tray.app_handle()),
        _ => {}
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_dir = app_data_dir();

    std::fs::create_dir_all(&app_dir).ok();

    let (app_state, _log_guard) = match init_app_state(app_dir.clone()) {
        Ok((state, _log_guard)) => (state, _log_guard),
        Err(e) => {
            eprintln!("初始化应用状态失败: {}", e);
            std::process::exit(1);
        }
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(app_state)
        .setup(|app| {
            setup_tray(app)?;
            if let Some(window) = app.get_webview_window("main") {
                webview::disable_browser_accelerators(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::save_connection,
            commands::get_connections,
            commands::delete_connection,
            commands::analyze_connection,
            commands::get_protocols,
            commands::get_connection_config,
            commands::ping_host,
            commands::update_ssh_host_key,
            commands::open_shell,
            commands::open_local_shell,
            commands::write_shell,
            commands::read_shell,
            commands::save_command_snippet,
            commands::list_command_snippets,
            commands::delete_command_snippet,
            commands::render_command_snippet,
            commands::set_shell_encoding,
            commands::start_tunnel,
            commands::stop_tunnel,
            commands::list_tunnels,
            commands::probe_tunnel,
            commands::stop_all_tunnels,
            commands::resize_shell,
            commands::close_shell,
            commands::disconnect_shell,
            commands::mysql_admin::mysql_connect,
            commands::mysql_admin::mysql_disconnect,
            commands::mysql_admin::mysql_list_databases,
            commands::mysql_admin::mysql_list_charsets,
            commands::mysql_admin::mysql_list_tables,
            commands::mysql_admin::mysql_list_columns,
            commands::mysql_admin::mysql_list_indexes,
            commands::mysql_admin::mysql_execute_sql,
            commands::mysql_admin::mysql_autocomplete,
            commands::mysql_admin::mysql_explain_sql,
            commands::mysql_admin::mysql_cancel_query,
            commands::mysql_admin::mysql_save_sql,
            commands::mysql_admin::mysql_fetch_rows,
            commands::mysql_admin::mysql_create_database,
            commands::mysql_admin::mysql_drop_database,
            commands::mysql_admin::mysql_create_table,
            commands::mysql_admin::mysql_preview_table,
            commands::mysql_admin::mysql_apply_table,
            commands::mysql_admin::mysql_table_action,
            commands::mysql_admin::mysql_show_create,
            commands::mysql_admin::mysql_mutate_row,
            commands::mysql_admin::mysql_apply_table_changes,
            commands::mysql_admin::mysql_import_csv,
            commands::mysql_admin::mysql_import_sql,
            commands::mysql_admin::mysql_export_sql,
            // Generic database workspace commands: shared by MySQL / PostgreSQL
            // and designed so future database protocols can reuse the same UI.
            commands::database_admin::database_connect,
            commands::database_admin::database_disconnect,
            commands::database_admin::database_list_databases,
            commands::database_admin::database_list_charsets,
            commands::database_admin::database_list_tables,
            commands::database_admin::database_list_columns,
            commands::database_admin::database_list_indexes,
            commands::database_admin::database_list_foreign_keys,
            commands::database_admin::database_execute_sql,
            commands::database_admin::database_execute_sql_batch,
            commands::database_admin::database_autocomplete,
            commands::database_admin::database_explain_sql,
            commands::database_admin::database_cancel_query,
            commands::database_admin::database_save_sql,
            commands::database_admin::database_fetch_rows,
            commands::database_admin::database_create_database,
            commands::database_admin::database_drop_database,
            commands::database_admin::database_create_table,
            commands::database_admin::database_preview_table,
            commands::database_admin::database_apply_table,
            commands::database_admin::database_table_action,
            commands::database_admin::database_show_create,
            commands::database_admin::database_mutate_row,
            commands::database_admin::database_apply_table_changes,
            commands::database_admin::database_import_csv,
            commands::database_admin::database_import_sql,
            commands::database_admin::database_export_sql,
            commands::database_admin::database_test_connection,
            commands::database_admin::database_ping,
            commands::database_admin::database_connection_info,
            commands::chat_with_ai,
            commands::ai::ai_get_config,
            commands::ai::ai_get_configs,
            commands::ai::ai_save_config,
            commands::ai::ai_delete_config,
            commands::ai::ai_test_config,
            commands::ai::ai_list_models,
            commands::ai::ai_chat,
            commands::ai::ai_chat_stream,
            commands::ai::ai_audit_tool,
            commands::ai::ai_list_tool_audit,
            commands::ai::ai_clear_tool_audit,
            // SFTP commands
            commands::open_sftp,
            commands::open_sftp_for_shell,
            commands::list_sftp_dir,
            commands::sftp_download,
            commands::sftp_upload,
            commands::sftp_download_directory,
            commands::sftp_upload_directory,
            commands::sftp_cancel_transfer,
            commands::list_sftp_transfers,
            commands::clear_sftp_transfer_history,
            commands::configure_sftp_transfer_queue,
            commands::get_sftp_transfer_queue,
            commands::sftp_retry_transfer,
            commands::sftp_set_permissions,
            commands::sftp_set_owner,
            commands::sftp_read_text_file,
            commands::sftp_write_text_file,
            commands::sftp_create_file,
            commands::sftp_create_dir,
            commands::sftp_delete_file,
            commands::sftp_delete_dir,
            commands::sftp_rename,
            commands::sftp_open_externally,
            commands::close_sftp,
            commands::close_sftp_independent,
            // Folder commands
            commands::get_folders,
            commands::save_folder,
            commands::delete_folder,
            commands::rename_folder,
            commands::get_ssh_keys,
            commands::save_ssh_key,
            commands::delete_ssh_key,
            commands::open_settings_window,
            commands::quit_app,
            commands::export_sessions,
            commands::import_sessions,
            commands::import_xshell_sessions,
            commands::detect_xshell_sessions_dir,
            commands::move_connection_to_folder,
            commands::update_asset_order,
            commands::read_clipboard_text,
            commands::write_clipboard_text,
            // Test connection
            commands::test_connection,
            commands::test_ssh_route,
            // Docker commands
            commands::docker_connect,
            commands::docker_list_containers,
            commands::docker_create_container,
            commands::docker_start_container,
            commands::docker_stop_container,
            commands::docker_restart_container,
            commands::docker_kill_container,
            commands::docker_remove_container,
            commands::docker_logs,
            commands::docker_stats,
            commands::docker_list_images,
            commands::docker_pull_image,
            commands::docker_remove_image,
            commands::docker_list_volumes,
            commands::docker_create_volume,
            commands::docker_remove_volume,
            commands::docker_list_networks,
            commands::docker_create_network,
            commands::docker_remove_network,
            commands::docker_ping,
            commands::docker_info,
            commands::docker_disconnect,
            // Dashboard commands
            commands::dashboard::dashboard_collect,
            commands::dashboard::dashboard_cancel,
            // API client commands (HTTP requests are sent from Rust, not the WebView)
            commands::api_client::api_send_request,
            commands::api_client::api_save_collection,
            commands::api_client::api_list_collections,
            commands::api_client::api_delete_collection,
            commands::api_client::api_save_request,
            commands::api_client::api_list_requests,
            commands::api_client::api_delete_request,
            commands::api_client::api_save_environment,
            commands::api_client::api_list_environments,
            commands::api_client::api_delete_environment,
            commands::api_client::api_activate_environment,
            commands::api_client::api_list_history,
            commands::api_client::api_clear_history,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
