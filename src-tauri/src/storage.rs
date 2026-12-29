use std::{fs, path::{Path, PathBuf}};
use crate::updates::normal_file;

const COMPANION_ENTRIES: [&str; 8] = [
    "CREDITS.md",
    "LICENSE-ASSETS.md",
    "LICENSE-COUCOU",
    "LICENSE-FONTS.txt",
    "THIRD-PARTY-NOTICES.txt",
    "LEIA-ME.txt",
    ".janus-update",
    "dados",
];

/// Resolves the non-admin per-user data directory (`%LOCALAPPDATA%\Janus\dados` on Windows).
/// Falls back to `<exe_dir>\dados` if user environment variables are unavailable.
pub fn user_data_root() -> Result<PathBuf, String> {
    if let Some(dir) = platform_user_base() {
        let root = dir.join("Janus").join("dados");
        normal_file(&root)?;
        fs::create_dir_all(&root).map_err(|_| "Não foi possível criar a pasta de dados do usuário")?;
        return Ok(root);
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let root = exe.parent().ok_or("Pasta do aplicativo indisponível")?.join("dados");
    normal_file(&root)?;
    fs::create_dir_all(&root).map_err(|_| "Não foi possível criar a pasta de dados")?;
    Ok(root)
}

fn platform_user_base() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        if let Some(local) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
            return Some(PathBuf::from(local));
        }
        if let Some(roaming) = std::env::var_os("APPDATA").filter(|v| !v.is_empty()) {
            return Some(PathBuf::from(roaming));
        }
        None
    }
    #[cfg(not(windows))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
            return Some(PathBuf::from(xdg));
        }
        std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .map(|h| PathBuf::from(h).join(".local").join("share"))
    }
}

pub fn settings_file() -> Result<PathBuf, String> {
    Ok(user_data_root()?.join("preferencias.json"))
}

pub fn plugins_dir() -> Result<PathBuf, String> {
    let dir = user_data_root()?.join("plugins");
    normal_file(&dir)?;
    fs::create_dir_all(&dir).map_err(|_| "Não foi possível salvar plugins na pasta do usuário")?;
    Ok(dir)
}

pub fn modules_dir() -> Result<PathBuf, String> {
    let dir = plugins_dir()?.join("modules");
    normal_file(&dir)?;
    fs::create_dir_all(&dir).map_err(|_| "Não foi possível preparar a pasta de módulos de plugins")?;
    Ok(dir)
}

pub fn janus_ai_dir() -> Result<PathBuf, String> {
    let dir = plugins_dir()?.join("janus-ai");
    normal_file(&dir)?;
    fs::create_dir_all(&dir).map_err(|_| "Não foi possível preparar a pasta do plugin JanusAI")?;
    Ok(dir)
}

/// Copies any legacy `<exe_dir>/dados` files into the user-level data folder without overwriting newer data.
pub fn migrate_legacy_data() {
    let Ok(exe) = std::env::current_exe() else { return; };
    let Some(exe_dir) = exe.parent() else { return; };
    let legacy = exe_dir.join("dados");
    let Ok(target) = user_data_root() else { return; };
    if legacy == target || !legacy.exists() || normal_file(&legacy).is_err() {
        return;
    }
    copy_missing_tree(&legacy, &target);
}

fn copy_missing_tree(src: &Path, dst: &Path) {
    let Ok(entries) = fs::read_dir(src) else { return; };
    let _ = fs::create_dir_all(dst);
    for entry in entries.flatten() {
        let from = entry.path();
        if normal_file(&from).is_err() {
            continue;
        }
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            copy_missing_tree(&from, &to);
        } else if !to.exists() {
            if fs::copy(&from, &to).is_ok() {
                unhide_path(&to);
            }
        }
    }
}

/// Marks a file or directory with the Windows HIDDEN attribute (no admin rights required).
#[cfg(windows)]
pub fn hide_path(path: &Path) {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::PCWSTR,
        Win32::Storage::FileSystem::{GetFileAttributesW, SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN, INVALID_FILE_ATTRIBUTES},
    };
    if !path.exists() {
        return;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    unsafe {
        let attrs = GetFileAttributesW(PCWSTR(wide.as_ptr()));
        if attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_HIDDEN.0) == 0 {
            let _ = SetFileAttributesW(PCWSTR(wide.as_ptr()), windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES(attrs | FILE_ATTRIBUTE_HIDDEN.0));
        }
    }
}

#[cfg(not(windows))]
pub fn hide_path(_path: &Path) {}

/// Clears Windows HIDDEN and READONLY flags before overwriting, copying over, or removing a file.
#[cfg(windows)]
pub fn unhide_path(path: &Path) {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::PCWSTR,
        Win32::Storage::FileSystem::{
            GetFileAttributesW, SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_NORMAL,
            FILE_ATTRIBUTE_READONLY, FILE_FLAGS_AND_ATTRIBUTES, INVALID_FILE_ATTRIBUTES,
        },
    };
    if !path.exists() {
        return;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    unsafe {
        let attrs = GetFileAttributesW(PCWSTR(wide.as_ptr()));
        let mask = FILE_ATTRIBUTE_HIDDEN.0 | FILE_ATTRIBUTE_READONLY.0;
        if attrs != INVALID_FILE_ATTRIBUTES && (attrs & mask) != 0 {
            let cleaned = attrs & !mask;
            let next = if cleaned == 0 {
                FILE_ATTRIBUTE_NORMAL
            } else {
                FILE_FLAGS_AND_ATTRIBUTES(cleaned)
            };
            let _ = SetFileAttributesW(PCWSTR(wide.as_ptr()), next);
        }
    }
}

#[cfg(not(windows))]
pub fn unhide_path(_path: &Path) {}

/// Hides all bundled companion files next to the executable so only `Janus.exe` stays visible.
pub fn hide_companion_files() {
    let Ok(exe) = std::env::current_exe() else { return; };
    let Some(exe_dir) = exe.parent() else { return; };
    for name in COMPANION_ENTRIES {
        let path = exe_dir.join(name);
        if path.exists() {
            hide_path(&path);
        }
    }
}
