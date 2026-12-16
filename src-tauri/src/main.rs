// 絮语 Xuyu（Tauri 2）入口。所有主进程逻辑位于 lib.rs / commands / engine / store。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    xuyu_tauri_lib::run()
}
