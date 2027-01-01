use std::path::PathBuf;

pub fn resolve_html6_cli() -> (String, Vec<String>) {
    let local_cli = PathBuf::from("../../../packages/cli/dist/index.js");
    if local_cli.exists() {
        return (
            "node".to_string(),
            vec![local_cli.to_string_lossy().to_string()],
        );
    }
    ("html6".to_string(), vec![])
}

pub fn build_export_args(
    film_path: &str,
    output_path: &str,
    format: &str,
    tiled: bool,
    workers: Option<u32>,
) -> Result<Vec<String>, String> {
    if !matches!(format, "mp4" | "webm" | "png") {
        return Err(format!("Unsupported export format: {}", format));
    }
    if film_path.trim().is_empty() || output_path.trim().is_empty() {
        return Err("film_path and output_path must be non-empty".to_string());
    }
    let mut args = vec![
        "render".to_string(),
        film_path.to_string(),
        "--format".to_string(),
        format.to_string(),
        "--output".to_string(),
        output_path.to_string(),
        "--json".to_string(),
    ];
    if tiled {
        args.push("--tiled".to_string());
    }
    if let Some(w) = workers {
        let clamped = w.clamp(1, 8);
        args.push("--workers".to_string());
        args.push(clamped.to_string());
    }
    Ok(args)
}

pub fn build_pack_args(
    film_path: &str,
    output_path: &str,
    with_preview: bool,
) -> Result<Vec<String>, String> {
    if film_path.trim().is_empty() || output_path.trim().is_empty() {
        return Err("film_path and output_path must be non-empty".to_string());
    }
    let mut args = vec![
        "pack".to_string(),
        film_path.to_string(),
        "--output".to_string(),
        output_path.to_string(),
        "--json".to_string(),
    ];
    if with_preview {
        args.push("--with-preview".to_string());
    }
    Ok(args)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_valid_export_args_and_clamps_workers() {
        let args = build_export_args("film.html", "out.mp4", "mp4", true, Some(16)).unwrap();
        assert!(args.contains(&"--tiled".to_string()));
        assert!(args.contains(&"8".to_string()));
        assert!(args.contains(&"--json".to_string()));
    }

    #[test]
    fn rejects_unsupported_export_format() {
        let err = build_export_args("film.html", "out.avi", "avi", false, None).unwrap_err();
        assert!(err.contains("Unsupported export format"));
    }

    #[test]
    fn builds_pack_args_with_preview() {
        let args = build_pack_args("film.html", "film.aiv", true).unwrap();
        assert_eq!(args[0], "pack");
        assert!(args.contains(&"--with-preview".to_string()));
    }
}
