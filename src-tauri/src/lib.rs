// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

pub mod ai;
pub mod commands;
mod generations;
pub mod models;
pub mod pipeline;
pub mod storage;

use crate::ai::LlmClient;
use crate::commands::AppState;
use crate::storage::AppStorage;
use tauri::Manager;
use tokio::sync::Mutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(generations::Generations::default())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("shizinovel"));
            let storage = AppStorage::new(data_dir).map_err(std::io::Error::other)?;
            let persisted = storage.load_state().map_err(std::io::Error::other)?;
            let app_state = AppState {
                state: Mutex::new(persisted),
                storage,
                ai_client: LlmClient::new(),
            };
            app.manage(app_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_persisted_state,
            commands::load_book,
            commands::save_profile,
            commands::save_settings,
            commands::list_models,
            commands::parse_vertex_key,
            commands::import_plain_text_book,
            commands::import_book_zip,
            commands::export_book_zip_cmd,
            commands::export_full_backup_zip_cmd,
            commands::import_full_backup_zip_cmd,
            commands::remove_book,
            commands::cmd_stop_generation,
            commands::cmd_search_books,
            commands::cmd_start_book,
            commands::cmd_polish_custom,
            commands::cmd_start_custom,
            commands::cmd_continue_book,
            commands::cmd_feedback,
            commands::cmd_save_design,
            commands::set_comments_enabled,
            commands::cmd_comment,
            commands::cmd_generate_chapter_comments,
            commands::save_book_edits,
            commands::cmd_translate_or_polish,
            commands::cmd_generate_book_cover,
            commands::cmd_synthesize_chapter_tts,
            commands::cmd_read_logs,
            commands::cmd_clear_logs,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
