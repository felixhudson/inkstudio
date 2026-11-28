use std::path::{Path, PathBuf};
use tokio::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const MAX_TIMELAPSE_FRAME_BYTES: usize = 8 * 1024 * 1024; // 8 MB ceiling per keyframe
const MAX_TIMELAPSE_EXPORT_FRAMES: usize = 100_000;
const MAX_TIMELAPSE_BATCH_FRAMES: usize = 2048;
const MAX_TIMELAPSE_BATCH_BYTES: usize = 64 * 1024 * 1024; // 64 MB ceiling per batch IPC
const MIN_BATCH_RECORD_BYTES: usize = 4 + 1 + 4; // frame_index(u32) + ext_code(u8) + data_len(u32)

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FrameBatchEntry {
    pub frame_index: u32,
    pub ext: &'static str,
    pub data: Vec<u8>,
}

fn ext_to_code(ext: &str) -> Result<u8, String> {
    match sanitize_ext(ext)? {
        "webp" => Ok(0),
        "jpg" => Ok(1),
        "png" => Ok(2),
        _ => Err("Unsupported timelapse frame extension".to_string()),
    }
}

fn code_to_ext(code: u8) -> Result<&'static str, String> {
    match code {
        0 => Ok("webp"),
        1 => Ok("jpg"),
        2 => Ok("png"),
        _ => Err(format!("Unknown timelapse extension code: {}", code)),
    }
}

/// Packs a batch of timelapse frames into a compact binary wire frame:
/// `[count: u32 LE] ([frame_index: u32 LE][ext_code: u8][data_len: u32 LE][data])*`
#[allow(dead_code)]
pub fn pack_frame_batch(entries: &[FrameBatchEntry]) -> Result<Vec<u8>, String> {
    if entries.len() > MAX_TIMELAPSE_BATCH_FRAMES {
        return Err("Timelapse frame batch count exceeds safety ceiling".to_string());
    }
    let mut total: usize = 4;
    for entry in entries {
        if entry.data.len() > MAX_TIMELAPSE_FRAME_BYTES {
            return Err("Timelapse frame exceeds 8 MB safety limit".to_string());
        }
        let _ = ext_to_code(entry.ext)?;
        total = total
            .checked_add(MIN_BATCH_RECORD_BYTES)
            .and_then(|n| n.checked_add(entry.data.len()))
            .ok_or_else(|| "Timelapse batch size overflow".to_string())?;
    }
    if total > MAX_TIMELAPSE_BATCH_BYTES {
        return Err("Timelapse frame batch exceeds 64 MB safety limit".to_string());
    }

    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(&(entries.len() as u32).to_le_bytes());
    for entry in entries {
        out.extend_from_slice(&entry.frame_index.to_le_bytes());
        out.push(ext_to_code(entry.ext)?);
        out.extend_from_slice(&(entry.data.len() as u32).to_le_bytes());
        out.extend_from_slice(&entry.data);
    }
    Ok(out)
}

/// Unpacks a binary timelapse frame batch written by the frontend during `.ink` restore.
pub fn unpack_frame_batch(bytes: &[u8]) -> Result<Vec<FrameBatchEntry>, String> {
    if bytes.len() < 4 {
        return Err("Truncated timelapse frame batch header".to_string());
    }
    if bytes.len() > MAX_TIMELAPSE_BATCH_BYTES {
        return Err("Timelapse frame batch exceeds 64 MB safety limit".to_string());
    }
    let count = u32::from_le_bytes(bytes[0..4].try_into().unwrap()) as usize;
    if count > MAX_TIMELAPSE_BATCH_FRAMES {
        return Err("Timelapse frame batch count exceeds safety ceiling".to_string());
    }
    if count > (bytes.len() - 4) / MIN_BATCH_RECORD_BYTES {
        return Err("Truncated timelapse frame batch payload".to_string());
    }

    let mut offset = 4usize;
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        let header_end = offset
            .checked_add(MIN_BATCH_RECORD_BYTES)
            .filter(|&e| e <= bytes.len())
            .ok_or_else(|| "Truncated timelapse batch entry header".to_string())?;
        let frame_index = u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap());
        let ext = code_to_ext(bytes[offset + 4])?;
        let data_len = u32::from_le_bytes(bytes[offset + 5..offset + 9].try_into().unwrap()) as usize;
        offset = header_end;

        if data_len == 0 || data_len > MAX_TIMELAPSE_FRAME_BYTES {
            return Err("Invalid timelapse frame size in batch".to_string());
        }
        let data_end = offset
            .checked_add(data_len)
            .filter(|&e| e <= bytes.len())
            .ok_or_else(|| "Truncated timelapse batch entry data".to_string())?;
        out.push(FrameBatchEntry {
            frame_index,
            ext,
            data: bytes[offset..data_end].to_vec(),
        });
        offset = data_end;
    }

    if offset != bytes.len() {
        return Err("Unexpected trailing bytes in timelapse frame batch".to_string());
    }
    Ok(out)
}

/// Unpacks a raw little-endian u32 array of frame indices.
pub fn unpack_frame_indices(bytes: &[u8]) -> Result<Vec<u32>, String> {
    if bytes.len() % 4 != 0 {
        return Err("Invalid frame_indices byte length (must be multiple of 4)".to_string());
    }
    let count = bytes.len() / 4;
    if count > MAX_TIMELAPSE_EXPORT_FRAMES {
        return Err("Timelapse export frame count exceeds safety ceiling".to_string());
    }
    let mut indices = Vec::with_capacity(count);
    for chunk in bytes.chunks_exact(4) {
        indices.push(u32::from_le_bytes(chunk.try_into().unwrap()));
    }
    Ok(indices)
}

fn sanitize_session_id(raw: &str) -> String {
    let s: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if s.is_empty() {
        "default".to_string()
    } else {
        s
    }
}

fn sanitize_ext(ext: &str) -> Result<&'static str, String> {
    match ext.to_ascii_lowercase().as_str() {
        "webp" => Ok("webp"),
        "jpg" | "jpeg" => Ok("jpg"),
        "png" => Ok("png"),
        _ => Err("Unsupported timelapse frame extension".to_string()),
    }
}

fn session_dir(session_id: &str) -> PathBuf {
    std::env::temp_dir()
        .join("inkstudio_timelapse")
        .join(sanitize_session_id(session_id))
}

/// Normalize Windows separators (`\` -> `/`) and escape single quotes (`'` -> `'\''`)
/// per FFmpeg concat demuxer single-quoted token syntax.
fn escape_ffmpeg_concat_path(path: &Path) -> String {
    path.to_string_lossy()
        .replace('\\', "/")
        .replace('\'', "'\\''")
}

pub async fn write_frame(
    session_id: &str,
    frame_index: u32,
    ext: &str,
    data: &[u8],
) -> Result<(), String> {
    if data.len() > MAX_TIMELAPSE_FRAME_BYTES {
        return Err("Timelapse frame exceeds 8 MB safety limit".to_string());
    }
    let safe_ext = sanitize_ext(ext)?;
    let dir = session_dir(session_id);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| e.to_string())?;
    let path = dir.join(format!("frame_{:06}.{}", frame_index, safe_ext));
    tokio::fs::write(path, data)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub async fn write_frames_batch(
    session_id: &str,
    entries: Vec<FrameBatchEntry>,
) -> Result<usize, String> {
    if entries.is_empty() {
        return Ok(0);
    }
    let dir = session_dir(session_id);
    let count = entries.len();
    tokio::task::spawn_blocking(move || -> Result<usize, String> {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        for entry in entries {
            let safe_ext = sanitize_ext(entry.ext)?;
            let path = dir.join(format!("frame_{:06}.{}", entry.frame_index, safe_ext));
            std::fs::write(path, &entry.data).map_err(|e| e.to_string())?;
        }
        Ok(count)
    })
    .await
    .map_err(|e| format!("Timelapse batch write worker failed: {}", e))?
}

pub async fn list_frames(session_id: &str) -> Result<Vec<(u32, String)>, String> {
    let dir = session_dir(session_id);
    tokio::task::spawn_blocking(move || -> Result<Vec<(u32, String)>, String> {
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut found: Vec<(u32, String)> = Vec::new();
        let entries = std::fs::read_dir(&dir).map_err(|e| e.to_string())?;
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let Some(num_str) = stem.strip_prefix("frame_") else {
                continue;
            };
            let Ok(idx) = num_str.parse::<u32>() else {
                continue;
            };
            let Some(ext_raw) = path.extension().and_then(|e| e.to_str()) else {
                continue;
            };
            if let Ok(safe_ext) = sanitize_ext(ext_raw) {
                found.push((idx, safe_ext.to_string()));
            }
        }
        found.sort_by_key(|(idx, _)| *idx);
        Ok(found)
    })
    .await
    .map_err(|e| format!("Timelapse list worker failed: {}", e))?
}

fn resolve_frame_path(dir: &Path, idx: u32, preferred_ext: &str) -> Option<PathBuf> {
    let primary = dir.join(format!("frame_{:06}.{}", idx, preferred_ext));
    if primary.exists() {
        return Some(primary);
    }
    for alt in ["webp", "jpg", "png"] {
        if alt == preferred_ext {
            continue;
        }
        let candidate = dir.join(format!("frame_{:06}.{}", idx, alt));
        if candidate.exists() {
            return Some(candidate);
        }
    }
    None
}

pub async fn read_frame(session_id: &str, frame_index: u32, ext: &str) -> Result<Vec<u8>, String> {
    let safe_ext = sanitize_ext(ext)?;
    let path = session_dir(session_id).join(format!("frame_{:06}.{}", frame_index, safe_ext));
    tokio::fs::read(path).await.map_err(|e| e.to_string())
}

pub async fn clear_session(session_id: &str) -> Result<(), String> {
    let dir = session_dir(session_id);
    if dir.exists() {
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
    Ok(())
}

pub async fn check_ffmpeg() -> bool {
    let mut cmd = Command::new("ffmpeg");
    cmd.arg("-version");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.output()
        .await
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub async fn export_ffmpeg(
    session_id: &str,
    frame_indices: Vec<u32>,
    ext: &str,
    fps: u32,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, String> {
    if frame_indices.is_empty() {
        return Err("No frames to export".to_string());
    }
    let safe_ext = sanitize_ext(ext)?;
    let safe_fps = fps.clamp(1, 60);
    let safe_w = width.clamp(64, 3840) & !1;
    let safe_h = height.clamp(64, 3840) & !1;
    let dir = session_dir(session_id);
    let list_path = dir.join("concat_list.txt");
    let out_path = dir.join("timelapse_out.mp4");

    let mut manifest = String::new();
    let frame_dur = 1.0 / (safe_fps as f64);
    for idx in &frame_indices {
        if let Some(fpath) = resolve_frame_path(&dir, *idx, safe_ext) {
            let escaped = escape_ffmpeg_concat_path(&fpath);
            manifest.push_str(&format!("file '{}'\nduration {:.6}\n", escaped, frame_dur));
        }
    }
    if manifest.is_empty() {
        return Err("No readable frames found on scratch disk".to_string());
    }

    tokio::fs::write(&list_path, manifest)
        .await
        .map_err(|e| e.to_string())?;

    let vf = format!(
        "scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2:color=white",
        safe_w, safe_h, safe_w, safe_h
    );

    let mut cmd = Command::new("ffmpeg");
    cmd.args([
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        list_path.to_string_lossy().as_ref(),
        "-vf",
        &vf,
        "-r",
        &safe_fps.to_string(),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        out_path.to_string_lossy().as_ref(),
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("Failed to launch ffmpeg: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("FFmpeg failed: {}", stderr));
    }

    let bytes = tokio::fs::read(&out_path)
        .await
        .map_err(|e| e.to_string())?;
    let _ = tokio::fs::remove_file(&list_path).await;
    let _ = tokio::fs::remove_file(&out_path).await;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_escape_ffmpeg_concat_path_windows_and_quotes() {
        let p = Path::new(r"C:\Users\O'Brien\AppData\Local\Temp\inkstudio_timelapse\s1\frame_000001.png");
        assert_eq!(
            escape_ffmpeg_concat_path(p),
            "C:/Users/O'\\''Brien/AppData/Local/Temp/inkstudio_timelapse/s1/frame_000001.png"
        );
    }

    #[test]
    fn test_unpack_frame_indices() {
        let mut raw = Vec::new();
        for idx in [0u32, 1, 42, 99999] {
            raw.extend_from_slice(&idx.to_le_bytes());
        }
        assert_eq!(unpack_frame_indices(&raw).unwrap(), vec![0, 1, 42, 99999]);
        assert!(unpack_frame_indices(&[1, 2, 3]).is_err());
    }

    #[test]
    fn test_frame_batch_pack_unpack_and_malformed_rejection() {
        let entries = vec![
            FrameBatchEntry {
                frame_index: 0,
                ext: "webp",
                data: vec![0x52, 0x49, 0x46, 0x46, 1, 2, 3],
            },
            FrameBatchEntry {
                frame_index: 5,
                ext: "jpg",
                data: vec![0xff, 0xd8, 0xff, 0xe0, 9, 8],
            },
        ];
        let packed = pack_frame_batch(&entries).expect("pack failed");
        let unpacked = unpack_frame_batch(&packed).expect("unpack failed");
        assert_eq!(unpacked, entries);

        // Truncated header & trailing bytes rejected
        assert!(unpack_frame_batch(&[1, 2]).is_err());
        assert!(unpack_frame_batch(&packed[..packed.len() - 1]).is_err());
        let mut with_trailing = packed.clone();
        with_trailing.push(0x99);
        assert!(unpack_frame_batch(&with_trailing).is_err());
    }

    #[tokio::test]
    async fn test_write_frames_batch_list_and_mixed_ext_resolution() {
        let sid = format!(
            "test_tl_batch_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let entries = vec![
            FrameBatchEntry {
                frame_index: 0,
                ext: "webp",
                data: b"webp-frame-0".to_vec(),
            },
            FrameBatchEntry {
                frame_index: 1,
                ext: "jpg",
                data: b"jpg-frame-1".to_vec(),
            },
        ];
        let written = write_frames_batch(&sid, entries).await.expect("batch write");
        assert_eq!(written, 2);

        let listed = list_frames(&sid).await.expect("list frames");
        assert_eq!(
            listed,
            vec![(0u32, "webp".to_string()), (1u32, "jpg".to_string())]
        );

        assert_eq!(read_frame(&sid, 0, "webp").await.unwrap(), b"webp-frame-0");
        assert_eq!(read_frame(&sid, 1, "jpg").await.unwrap(), b"jpg-frame-1");

        // Mixed-extension fallback resolves jpg frame even when preferred ext is webp
        let dir = session_dir(&sid);
        let resolved = resolve_frame_path(&dir, 1, "webp").expect("resolve mixed ext");
        assert!(resolved.to_string_lossy().ends_with("frame_000001.jpg"));

        clear_session(&sid).await.expect("clear");
        assert!(list_frames(&sid).await.unwrap().is_empty());
    }
}
