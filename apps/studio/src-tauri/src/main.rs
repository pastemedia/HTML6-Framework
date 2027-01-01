#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::path::PathBuf;
use std::process::Command;

#[derive(Serialize)]
struct CliBridgeResult {
    ok: bool,
    exit_code: i32,
    stdout: String,
    stderr: String,
}

fn resolve_html6_cli() -> (String, Vec<String>) {
    // Prefer local workspace CLI entrypoint when running inside the monorepo
    let local_cli = PathBuf::from("../../../packages/cli/dist/index.js");
    if local_cli.exists() {
        return (
            "node".to_string(),
            vec![local_cli.to_string_lossy().to_string()],
        );
    }
    ("html6".to_string(), vec![])
}

fn run_html6_args(args: &[String]) -> Result<CliBridgeResult, String> {
    let (bin, mut base_args) = resolve_html6_cli();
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
) -> Result<CliBridgeResult, String> {
    if !matches!(format.as_str(), "mp4" | "webm" | "png") {
        return Err(format!("Unsupported export format: {}", format));
    }
    let mut args = vec![
        "render".to_string(),
        film_path,
        "--format".to_string(),
        format,
        "--output".to_string(),
        output_path,
        "--json".to_string(),
    ];
    if tiled.unwrap_or(false) {
        args.push("--tiled".to_string());
    }
    run_html6_args(&args)
}

#[tauri::command]
fn pack_aiv(
    film_path: String,
    output_path: String,
    with_preview: Option<bool>,
) -> Result<CliBridgeResult, String> {
    let mut args = vec![
        "pack".to_string(),
        film_path,
        "--output".to_string(),
        output_path,
        "--json".to_string(),
    ];
    if with_preview.unwrap_or(false) {
        args.push("--with-preview".to_string());
    }
    run_html6_args(&args)
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![doctor, export_film, pack_aiv])
        .run(tauri::generate_context!())
        .expect("error while running Omega HTML6 Studio");
}
