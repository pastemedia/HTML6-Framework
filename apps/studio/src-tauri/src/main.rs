#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;

use serde::Serialize;
use std::process::Command;

#[derive(Serialize)]
struct CliBridgeResult {
    ok: bool,
    exit_code: i32,
    stdout: String,
    stderr: String,
}

fn run_html6_args(args: &[String]) -> Result<CliBridgeResult, String> {
    let (bin, mut base_args) = bridge::resolve_html6_cli();
    base_args.extend(args.iter().cloned());

    let output = Command::new(&bin)
        .args(&base_args)
        .output()
        .map_err(|e| format!("Failed to launch {}: {}", bin, e))?;

    Ok(CliBridgeResult {
        ok: output.status.success(),
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

#[tauri::command]
fn doctor() -> Result<CliBridgeResult, String> {
    run_html6_args(&["doctor".to_string(), "--json".to_string()])
}

#[tauri::command]
fn export_film(
    film_path: String,
    output_path: String,
    format: String,
    tiled: Option<bool>,
    workers: Option<u32>,
) -> Result<CliBridgeResult, String> {
    let args = bridge::build_export_args(
        &film_path,
        &output_path,
        &format,
        tiled.unwrap_or(false),
        workers,
    )?;
    run_html6_args(&args)
}

#[tauri::command]
fn pack_aiv(
    film_path: String,
    output_path: String,
    with_preview: Option<bool>,
) -> Result<CliBridgeResult, String> {
    let args = bridge::build_pack_args(&film_path, &output_path, with_preview.unwrap_or(false))?;
    run_html6_args(&args)
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![doctor, export_film, pack_aiv])
        .run(tauri::generate_context!())
        .expect("error while running Omega HTML6 Studio");
}
