use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::storage;
use crate::updates::{atomic, normal_file};

const BRIDGE_METADATA: &[u8] = include_bytes!("../../qgis_plugin/janus_qgis_bridge/metadata.txt");
const BRIDGE_INIT: &[u8] = include_bytes!("../../qgis_plugin/janus_qgis_bridge/__init__.py");
const BRIDGE_PLUGIN: &[u8] = include_bytes!("../../qgis_plugin/janus_qgis_bridge/bridge_plugin.py");

const PLUGIN_FOLDER_NAME: &str = "janus_qgis_bridge";
const REQUIRED_METADATA_KEYS: &[&str] = &[
    "name",
    "qgisMinimumVersion",
    "description",
    "version",
    "author",
    "email",
];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QgisInstallation {
    pub label: String,
    pub install_path: String,
    pub bin_path: String,
    pub python_path: String,
    pub version: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QgisProfileInfo {
    pub name: String,
    pub profile_dir: String,
    pub plugins_dir: String,
    pub is_active: bool,
    pub plugin_installed: bool,
    pub plugin_enabled: Option<bool>,
    pub metadata_valid: bool,
    pub metadata_error: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QgisBridgeDiscovery {
    pub code: String,
    pub ok: bool,
    pub installed_path: String,
    pub required_files_ok: bool,
    pub metadata_ok: bool,
    pub structure_ok: bool,
    pub enabled_in_qgis: Option<bool>,
    pub restart_required: bool,
    pub already_up_to_date: bool,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QgisStatusInfo {
    pub installed: bool,
    pub qgis_running: bool,
    pub version: String,
    pub qgis_path: String,
    pub python_path: String,
    pub installations: Vec<QgisInstallation>,
    pub active_profile: String,
    pub profiles: Vec<QgisProfileInfo>,
    pub plugins_dir: String,
    pub bridge_installed: bool,
    pub bridge_enabled: Option<bool>,
    pub bridge_connected: bool,
    /// Explicit 6-state machine:
    /// "qgis_not_installed" | "qgis_closed" | "bridge_disabled" | "bridge_unavailable" | "connected" | "standalone"
    pub bridge_state: String,
    pub mode: String,
    pub project_title: String,
    pub project_path: String,
    pub layer_count: usize,
    pub discovery: QgisBridgeDiscovery,
    pub message: String,
}

#[derive(Deserialize)]
struct BridgeSessionFile {
    host: String,
    port: u16,
    token: String,
}

fn apply_no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

fn qgis_profiles_root() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let appdata = std::env::var_os("APPDATA")?;
        let base = PathBuf::from(appdata).join("QGIS");
        let qgis3 = base.join("QGIS3").join("profiles");
        let qgis4 = base.join("QGIS4").join("profiles");
        if qgis3.exists() {
            return Some(qgis3);
        }
        if qgis4.exists() {
            return Some(qgis4);
        }
        return Some(qgis3);
    }
    #[cfg(not(windows))]
    {
        let home = std::env::var_os("HOME")?;
        let base = PathBuf::from(home).join(".local").join("share").join("QGIS");
        let qgis3 = base.join("QGIS3").join("profiles");
        let qgis4 = base.join("QGIS4").join("profiles");
        if qgis3.exists() {
            return Some(qgis3);
        }
        if qgis4.exists() {
            return Some(qgis4);
        }
        Some(qgis3)
    }
}

pub fn parse_active_profile_from_ini(content: &str) -> Option<String> {
    let mut in_core = false;
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            in_core = line.eq_ignore_ascii_case("[core]");
            continue;
        }
        if in_core {
            if let Some((k, v)) = line.split_once('=') {
                if k.trim().eq_ignore_ascii_case("defaultProfile") {
                    let name = v.trim().trim_matches('"').to_string();
                    if !name.is_empty() {
                        return Some(name);
                    }
                }
            }
        }
    }
    None
}

pub fn parse_plugin_enabled_from_qgis_ini(content: &str, plugin_name: &str) -> Option<bool> {
    let mut in_python_plugins = false;
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            in_python_plugins = line.eq_ignore_ascii_case("[PythonPlugins]");
            continue;
        }
        if in_python_plugins {
            if let Some((k, v)) = line.split_once('=') {
                if k.trim().eq_ignore_ascii_case(plugin_name) {
                    let val = v.trim().to_ascii_lowercase();
                    return Some(val == "true" || val == "1");
                }
            }
        }
    }
    None
}

fn read_plugin_enabled_in_profile(profile_dir: &Path) -> Option<bool> {
    for ini_name in ["QGIS3.ini", "QGIS4.ini"] {
        let ini_path = profile_dir.join("QGIS").join(ini_name);
        if let Ok(content) = fs::read_to_string(&ini_path) {
            if let Some(enabled) = parse_plugin_enabled_from_qgis_ini(&content, PLUGIN_FOLDER_NAME) {
                return Some(enabled);
            }
        }
    }
    None
}

pub fn validate_metadata_txt(content: &str, qgis_version: Option<&str>) -> Result<(), (String, String)> {
    let mut in_general = false;
    let mut seen_general = false;
    let mut values: std::collections::HashMap<String, String> = std::collections::HashMap::new();

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            in_general = line.eq_ignore_ascii_case("[general]");
            if in_general {
                seen_general = true;
            }
            continue;
        }
        if in_general {
            if let Some((k, v)) = line.split_once('=') {
                values.insert(k.trim().to_string(), v.trim().to_string());
            }
        }
    }

    if !seen_general {
        return Err((
            "invalid_metadata".into(),
            "metadata.txt não contém a seção obrigatória [general].".into(),
        ));
    }

    for key in REQUIRED_METADATA_KEYS {
        let missing = values.get(*key).map(|s| s.is_empty()).unwrap_or(true);
        if missing {
            return Err((
                "invalid_metadata".into(),
                format!("metadata.txt está sem o campo obrigatório '{key}'."),
            ));
        }
    }

    if let Some(exp) = values.get("experimental") {
        if exp.eq_ignore_ascii_case("true") {
            return Err((
                "invalid_metadata".into(),
                "metadata.txt está marcado com experimental=True (o QGIS oculta complementos experimentais por padrão)."
                    .into(),
            ));
        }
    }

    if let (Some(ver_str), Some(min_str)) = (qgis_version, values.get("qgisMinimumVersion")) {
        if let (Some(installed_v), Some(min_v)) = (parse_version_tuple(ver_str), parse_version_tuple(min_str)) {
            if installed_v < min_v {
                return Err((
                    "incompatible_version".into(),
                    format!(
                        "Versão do QGIS ({ver_str}) é inferior à mínima exigida pelo complemento ({min_str})."
                    ),
                ));
            }
        }
    }

    Ok(())
}

fn parse_version_tuple(raw: &str) -> Option<(u32, u32)> {
    for token in raw.split(|c: char| !c.is_ascii_digit() && c != '.') {
        let mut parts = token.split('.');
        if let (Some(maj_s), Some(min_s)) = (parts.next(), parts.next()) {
            if let (Ok(major), Ok(minor)) = (maj_s.parse::<u32>(), min_s.parse::<u32>()) {
                if (2..=20).contains(&major) {
                    return Some((major, minor));
                }
            }
        }
    }
    None
}

pub fn verify_plugin_directory(plugin_dir: &Path, qgis_version: Option<&str>) -> (bool, bool, bool, String, String) {
    let init_path = plugin_dir.join("__init__.py");
    let meta_path = plugin_dir.join("metadata.txt");
    let bridge_path = plugin_dir.join("bridge_plugin.py");

    if !plugin_dir.exists() || !init_path.exists() || !meta_path.exists() || !bridge_path.exists() {
        return (
            false,
            false,
            false,
            "missing_files".into(),
            format!(
                "Arquivos obrigatórios ausentes em {} (esperado __init__.py, metadata.txt e bridge_plugin.py).",
                plugin_dir.display()
            ),
        );
    }

    let init_text = fs::read_to_string(&init_path).unwrap_or_default();
    if !init_text.contains("def classFactory") {
        return (
            true,
            false,
            false,
            "invalid_structure".into(),
            "__init__.py não define a função obrigatória classFactory(iface) exigida pelo QGIS.".into(),
        );
    }

    let meta_text = fs::read_to_string(&meta_path).unwrap_or_default();
    if let Err((code, msg)) = validate_metadata_txt(&meta_text, qgis_version) {
        return (true, true, false, code, msg);
    }

    (
        true,
        true,
        true,
        "ok".into(),
        "Arquivos, estrutura e metadata.txt verificados com sucesso.".into(),
    )
}

pub fn discover_profiles_in_root(profiles_root: &Path, qgis_version: Option<&str>) -> (String, Vec<QgisProfileInfo>) {
    let active_from_ini = fs::read_to_string(profiles_root.join("profiles.ini"))
        .ok()
        .and_then(|txt| parse_active_profile_from_ini(&txt));

    let mut names: Vec<String> = Vec::new();
    if let Ok(entries) = fs::read_dir(profiles_root) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                if let Some(name) = entry.file_name().to_str() {
                    if !name.starts_with('.') {
                        names.push(name.to_string());
                    }
                }
            }
        }
    }
    names.sort();

    let active_name = active_from_ini
        .filter(|n| !n.is_empty())
        .or_else(|| {
            if names.iter().any(|n| n == "default") {
                Some("default".into())
            } else {
                names.first().cloned()
            }
        })
        .unwrap_or_else(|| "default".into());

    if !names.iter().any(|n| n == &active_name) {
        names.insert(0, active_name.clone());
    }

    let profiles = names
        .into_iter()
        .map(|name| {
            let profile_dir = profiles_root.join(&name);
            let plugins_dir = profile_dir.join("python").join("plugins");
            let plugin_dir = plugins_dir.join(PLUGIN_FOLDER_NAME);
            let (req_ok, struct_ok, meta_ok, _code, msg) = verify_plugin_directory(&plugin_dir, qgis_version);
            let enabled = read_plugin_enabled_in_profile(&profile_dir);
            QgisProfileInfo {
                is_active: name == active_name,
                name,
                profile_dir: profile_dir.to_string_lossy().into_owned(),
                plugins_dir: plugins_dir.to_string_lossy().into_owned(),
                plugin_installed: req_ok && struct_ok,
                plugin_enabled: enabled,
                metadata_valid: meta_ok,
                metadata_error: if meta_ok || !req_ok { String::new() } else { msg },
            }
        })
        .collect();

    (active_name, profiles)
}

fn probe_cli_version(bin: &Path) -> Option<String> {
    let mut cmd = Command::new(bin);
    cmd.arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_no_window(&mut cmd);
    let out = cmd.output().ok()?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let first = combined
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && parse_version_tuple(line).is_some())?;
    Some(first.to_string())
}

fn version_from_dir_name(path: &Path) -> Option<String> {
    let name = path.file_name()?.to_string_lossy();
    parse_version_tuple(&name).map(|(maj, min)| format!("{maj}.{min}"))
}

fn find_qgis_python(root: &Path) -> String {
    let candidates = [
        root.join("apps").join("Python312").join("python.exe"),
        root.join("apps").join("Python311").join("python.exe"),
        root.join("apps").join("Python313").join("python.exe"),
        root.join("apps").join("Python39").join("python.exe"),
        root.join("bin").join("python-qgis.bat"),
        root.join("bin").join("python-qgis-ltr.bat"),
        root.join("bin").join("python3"),
    ];
    for c in candidates {
        if c.exists() {
            return c.to_string_lossy().into_owned();
        }
    }
    String::new()
}

fn inspect_installation_root(root: &Path) -> Option<QgisInstallation> {
    let bin_candidates = [
        root.join("bin").join("qgis-bin.exe"),
        root.join("bin").join("qgis-ltr-bin.exe"),
        root.join("bin").join("qgis-bin.bat"),
        root.join("bin").join("qgis.bat"),
        root.join("qgis-bin.exe"),
    ];
    let bin = bin_candidates.into_iter().find(|p| p.exists())?;
    // Prefer qgis_process.exe --version on Windows because qgis-bin.exe is a GUI subsystem binary
    let process_cli = root.join("bin").join("qgis_process.exe");
    let version = if process_cli.exists() {
        probe_cli_version(&process_cli)
    } else {
        None
    }
    .or_else(|| version_from_dir_name(root))
    .or_else(|| probe_cli_version(&bin))
    .unwrap_or_else(|| "QGIS detectado".into());

    let label = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| root.to_string_lossy().into_owned());

    Some(QgisInstallation {
        label,
        install_path: root.to_string_lossy().into_owned(),
        bin_path: bin.to_string_lossy().into_owned(),
        python_path: find_qgis_python(root),
        version,
    })
}

pub fn detect_qgis_installations(custom_path: &str) -> Vec<QgisInstallation> {
    let mut found: Vec<QgisInstallation> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    let mut push_unique = |inst: QgisInstallation| {
        let key = inst.bin_path.to_ascii_lowercase();
        if seen.insert(key) {
            found.push(inst);
        }
    };

    if !custom_path.trim().is_empty() {
        let p = PathBuf::from(custom_path.trim());
        if p.is_file() {
            let root = p.parent().and_then(|b| b.parent()).unwrap_or(&p);
            let version = probe_cli_version(&p)
                .or_else(|| version_from_dir_name(root))
                .unwrap_or_else(|| "QGIS personalizado".into());
            push_unique(QgisInstallation {
                label: "Personalizado".into(),
                install_path: root.to_string_lossy().into_owned(),
                bin_path: p.to_string_lossy().into_owned(),
                python_path: find_qgis_python(root),
                version,
            });
        } else if p.is_dir() {
            if let Some(inst) = inspect_installation_root(&p) {
                push_unique(inst);
            }
        }
    }

    #[cfg(windows)]
    {
        let mut scan_roots: Vec<PathBuf> = Vec::new();
        for env_key in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Ok(pf) = std::env::var(env_key) {
                scan_roots.push(PathBuf::from(pf));
            }
        }
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            scan_roots.push(PathBuf::from(local_app).join("Programs"));
        }

        for base in scan_roots {
            if let Ok(entries) = fs::read_dir(&base) {
                let mut dirs: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| {
                        p.is_dir()
                            && p.file_name()
                                .and_then(|n| n.to_str())
                                .map(|n| n.to_ascii_lowercase().starts_with("qgis"))
                                .unwrap_or(false)
                    })
                    .collect();
                dirs.sort();
                dirs.reverse();
                for dir in dirs {
                    if let Some(inst) = inspect_installation_root(&dir) {
                        push_unique(inst);
                    }
                }
            }
        }

        for osgeo in ["C:\\OSGeo4W", "C:\\OSGeo4W64"] {
            let root = PathBuf::from(osgeo);
            if root.exists() {
                if let Some(inst) = inspect_installation_root(&root) {
                    push_unique(inst);
                }
            }
        }
    }

    #[cfg(not(windows))]
    {
        for bin in ["/usr/bin/qgis", "/usr/local/bin/qgis", "/snap/bin/qgis"] {
            let p = Path::new(bin);
            if p.exists() {
                let ver = probe_cli_version(p).unwrap_or_else(|| "QGIS".into());
                push_unique(QgisInstallation {
                    label: "QGIS Sistema".into(),
                    install_path: "/usr".into(),
                    bin_path: bin.into(),
                    python_path: "/usr/bin/python3".into(),
                    version: ver,
                });
            }
        }
    }

    found
}

fn is_qgis_process_running() -> bool {
    #[cfg(windows)]
    {
        for image in ["qgis-bin.exe", "qgis-ltr-bin.exe"] {
            let mut cmd = Command::new("tasklist");
            cmd.args(["/FI", &format!("IMAGENAME eq {image}"), "/NH"])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null());
            apply_no_window(&mut cmd);
            if let Ok(out) = cmd.output() {
                let text = String::from_utf8_lossy(&out.stdout).to_ascii_lowercase();
                if text.contains(image) {
                    return true;
                }
            }
        }
        false
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new("pgrep");
        cmd.args(["-x", "qgis"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        cmd.status().map(|s| s.success()).unwrap_or(false)
    }
}

fn read_bridge_session() -> Option<BridgeSessionFile> {
    let dir = storage::janus_ai_dir().ok()?;
    let path = dir.join("qgis_bridge_session.json");
    let raw = fs::read_to_string(path).ok()?;
    let session: BridgeSessionFile = serde_json::from_str(&raw).ok()?;
    if (session.host == "127.0.0.1" || session.host == "localhost")
        && session.port > 0
        && session.token.len() >= 16
    {
        Some(session)
    } else {
        None
    }
}

fn probe_live_bridge() -> Option<(String, String, usize)> {
    let session = read_bridge_session()?;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_millis(800))
        .build()
        .ok()?;
    let url = format!("http://{}:{}/health", session.host, session.port);
    let resp = client
        .get(&url)
        .header("X-Janus-Qgis-Token", &session.token)
        .send()
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: serde_json::Value = resp.json().ok()?;
    if !body.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
        return None;
    }
    let title = body
        .get("project_title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let path = body
        .get("project_path")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let layers = body.get("layer_count").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
    Some((title, path, layers))
}

pub fn install_bridge_plugin_into_profile(
    profiles_root: &Path,
    profile_name: &str,
    qgis_version: Option<&str>,
) -> Result<QgisBridgeDiscovery, String> {
    if profile_name.trim().is_empty()
        || profile_name.contains("..")
        || profile_name.contains('/')
        || profile_name.contains('\\')
    {
        return Err("Nome de perfil QGIS inválido.".into());
    }

    let plugins_dir = profiles_root.join(profile_name).join("python").join("plugins");
    let target = plugins_dir.join(PLUGIN_FOLDER_NAME);
    normal_file(&plugins_dir)?;
    normal_file(&target)?;
    fs::create_dir_all(&target).map_err(|e| {
        format!(
            "Não foi possível criar o diretório de complementos do QGIS em {}: {e}",
            target.display()
        )
    })?;

    let files: &[(&str, &[u8])] = &[
        ("metadata.txt", BRIDGE_METADATA),
        ("__init__.py", BRIDGE_INIT),
        ("bridge_plugin.py", BRIDGE_PLUGIN),
    ];

    let mut already_up_to_date = true;
    for (fname, expected_bytes) in files {
        let dest = target.join(fname);
        let matches = fs::read(&dest).map(|b| b == *expected_bytes).unwrap_or(false);
        if !matches {
            already_up_to_date = false;
            atomic(&dest, expected_bytes)?;
        }
    }

    let (req_ok, struct_ok, meta_ok, _code, verify_msg) = verify_plugin_directory(&target, qgis_version);
    if !(req_ok && struct_ok && meta_ok) {
        return Err(format!(
            "Falha na verificação pós-instalação em {}: {verify_msg}",
            target.display()
        ));
    }

    let enabled = read_plugin_enabled_in_profile(&profiles_root.join(profile_name));
    let message = if already_up_to_date {
        format!(
            "Janus QGIS Bridge já estava instalado e atualizado no perfil '{profile_name}' ({}).",
            target.display()
        )
    } else {
        format!(
            "Janus QGIS Bridge instalado e verificado no perfil '{profile_name}' ({}). Reinicie o QGIS se ele estiver aberto e ative 'Janus QGIS Bridge' em Complementos > Gerenciar e Instalar Complementos.",
            target.display()
        )
    };

    Ok(QgisBridgeDiscovery {
        code: if enabled == Some(true) {
            "ok_enabled".into()
        } else {
            "installed_disabled".into()
        },
        ok: true,
        installed_path: target.to_string_lossy().into_owned(),
        required_files_ok: req_ok,
        metadata_ok: meta_ok,
        structure_ok: struct_ok,
        enabled_in_qgis: enabled,
        restart_required: !already_up_to_date || enabled != Some(true),
        already_up_to_date,
        message,
    })
}

pub fn install_bridge_plugin(custom_qgis_path: &str, profile_name: Option<&str>) -> Result<QgisStatusInfo, String> {
    let profiles_root = qgis_profiles_root()
        .ok_or_else(|| "Não foi possível localizar o diretório de perfis do QGIS no sistema.".to_string())?;
    let installations = detect_qgis_installations(custom_qgis_path);
    let qgis_ver = installations.first().map(|i| i.version.as_str());
    let (active_profile, _) = discover_profiles_in_root(&profiles_root, qgis_ver);
    let target_profile = profile_name
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&active_profile);

    let discovery = install_bridge_plugin_into_profile(&profiles_root, target_profile, qgis_ver)?;
    let mut status = inspect_qgis_status(custom_qgis_path, Some(target_profile));
    status.discovery = discovery;
    status.message = status.discovery.message.clone();
    Ok(status)
}

pub fn inspect_qgis_status(custom_qgis_path: &str, requested_profile: Option<&str>) -> QgisStatusInfo {
    let installations = detect_qgis_installations(custom_qgis_path);
    let primary = installations.first().cloned();
    let installed = primary.is_some();
    let qgis_version = primary.as_ref().map(|i| i.version.clone()).unwrap_or_default();
    let qgis_path = primary.as_ref().map(|i| i.bin_path.clone()).unwrap_or_default();
    let python_path = primary.as_ref().map(|i| i.python_path.clone()).unwrap_or_default();

    let (active_profile, profiles) = if let Some(root) = qgis_profiles_root() {
        discover_profiles_in_root(&root, if qgis_version.is_empty() { None } else { Some(qgis_version.as_str()) })
    } else {
        ("default".into(), Vec::new())
    };

    let selected_profile_name = requested_profile
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&active_profile)
        .to_string();

    let selected_profile = profiles
        .iter()
        .find(|p| p.name == selected_profile_name)
        .or_else(|| profiles.iter().find(|p| p.is_active))
        .or_else(|| profiles.first());

    let plugins_dir = selected_profile
        .map(|p| p.plugins_dir.clone())
        .unwrap_or_default();

    let plugin_dir = PathBuf::from(&plugins_dir).join(PLUGIN_FOLDER_NAME);
    let (req_ok, struct_ok, meta_ok, verify_code, verify_msg) = if !plugins_dir.is_empty() {
        verify_plugin_directory(&plugin_dir, if qgis_version.is_empty() { None } else { Some(qgis_version.as_str()) })
    } else {
        (false, false, false, "not_installed".into(), "Diretório de perfis do QGIS não encontrado.".into())
    };

    let bridge_installed = req_ok && struct_ok && meta_ok;
    let bridge_enabled = selected_profile.and_then(|p| p.plugin_enabled);
    let installed_in_other_profile = !bridge_installed
        && profiles
            .iter()
            .any(|p| p.name != selected_profile_name && p.plugin_installed);

    let qgis_running = installed && is_qgis_process_running();
    let live = probe_live_bridge();
    let bridge_connected = live.is_some();
    let (project_title, project_path, layer_count) = live.unwrap_or_default();

    let (discovery_code, discovery_msg) = if bridge_connected {
        (
            "ok_enabled".into(),
            format!("Complemento ativo e respondendo no perfil '{selected_profile_name}'."),
        )
    } else if bridge_installed && bridge_enabled == Some(true) {
        (
            "ok_enabled".into(),
            format!("Complemento verificado e habilitado em QGIS3.ini no perfil '{selected_profile_name}'."),
        )
    } else if bridge_installed {
        (
            "installed_disabled".into(),
            format!(
                "Arquivos e metadata.txt verificados em {}, mas o complemento ainda não está ativado em QGIS3.ini. Reinicie o QGIS e ative 'Janus QGIS Bridge' em Complementos.",
                plugin_dir.display()
            ),
        )
    } else if installed_in_other_profile {
        let other = profiles
            .iter()
            .find(|p| p.name != selected_profile_name && p.plugin_installed)
            .map(|p| p.name.as_str())
            .unwrap_or("outro");
        (
            "installed_wrong_profile".into(),
            format!(
                "Complemento encontrado no perfil '{other}', mas o perfil selecionado/ativo é '{selected_profile_name}'."
            ),
        )
    } else if req_ok && (!struct_ok || !meta_ok) {
        (verify_code, verify_msg)
    } else {
        (
            "not_installed".into(),
            format!("Complemento não instalado no perfil '{selected_profile_name}'."),
        )
    };

    let discovery = QgisBridgeDiscovery {
        code: discovery_code,
        ok: bridge_installed,
        installed_path: if req_ok {
            plugin_dir.to_string_lossy().into_owned()
        } else {
            String::new()
        },
        required_files_ok: req_ok,
        metadata_ok: meta_ok,
        structure_ok: struct_ok,
        enabled_in_qgis: bridge_enabled,
        restart_required: bridge_installed && !bridge_connected && bridge_enabled != Some(true),
        already_up_to_date: false,
        message: discovery_msg.clone(),
    };

    // 6 explicit operational states
    let (bridge_state, mode, message) = if bridge_connected {
        (
            "connected".to_string(),
            "qgis_bridge".to_string(),
            format!(
                "Conectado ao QGIS ({}) — {} camada(s) no projeto '{}'.",
                qgis_version,
                layer_count,
                if project_title.is_empty() {
                    "Sem título"
                } else {
                    &project_title
                }
            ),
        )
    } else if !installed {
        (
            "qgis_not_installed".to_string(),
            "standalone".to_string(),
            "QGIS não detectado. Modo independente em funcionamento (GeoJSON/GPKG/SHP locais).".to_string(),
        )
    } else if !qgis_running {
        (
            "qgis_closed".to_string(),
            "standalone".to_string(),
            format!(
                "QGIS {} detectado, mas fechado. Operando em modo independente; abra o QGIS para usar a ponte.",
                qgis_version
            ),
        )
    } else if !bridge_installed || bridge_enabled != Some(true) {
        (
            "bridge_disabled".to_string(),
            "standalone".to_string(),
            format!(
                "QGIS aberto, mas o complemento 'Janus QGIS Bridge' está {} no perfil '{}'.",
                if bridge_installed { "desativado" } else { "não instalado" },
                selected_profile_name
            ),
        )
    } else {
        (
            "bridge_unavailable".to_string(),
            "standalone".to_string(),
            format!(
                "Complemento ativo no perfil '{}', mas o serviço local da ponte não respondeu. Reinicie o QGIS ou verifique o painel de logs do QGIS.",
                selected_profile_name
            ),
        )
    };

    QgisStatusInfo {
        installed,
        qgis_running,
        version: qgis_version,
        qgis_path,
        python_path,
        installations,
        active_profile: selected_profile_name,
        profiles,
        plugins_dir,
        bridge_installed,
        bridge_enabled,
        bridge_connected,
        bridge_state,
        mode,
        project_title,
        project_path,
        layer_count,
        discovery,
        message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(tag: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("janus_qgis_test_{tag}_{stamp}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn bundled_metadata_txt_is_valid_and_not_experimental() {
        let text = std::str::from_utf8(BRIDGE_METADATA).expect("valid utf8 metadata");
        assert!(validate_metadata_txt(text, Some("3.34.1")).is_ok());
        assert!(validate_metadata_txt(text, Some("3.22.0")).is_ok());
        // Older QGIS version must be rejected as incompatible
        let err = validate_metadata_txt(text, Some("3.16.0")).unwrap_err();
        assert_eq!(err.0, "incompatible_version");
    }

    #[test]
    fn metadata_rejects_experimental_and_missing_fields() {
        let exp = "[general]\nname=Test\nqgisMinimumVersion=3.22\ndescription=d\nversion=0.1\nauthor=a\nemail=e\nexperimental=True\n";
        assert_eq!(validate_metadata_txt(exp, None).unwrap_err().0, "invalid_metadata");

        let missing = "[general]\nname=Test\nversion=0.1\n";
        assert_eq!(validate_metadata_txt(missing, None).unwrap_err().0, "invalid_metadata");
    }

    #[test]
    fn parses_profiles_ini_and_qgis3_ini() {
        let profiles_ini = "[core]\ndefaultProfile=trabalho_cadastro\n";
        assert_eq!(
            parse_active_profile_from_ini(profiles_ini).as_deref(),
            Some("trabalho_cadastro")
        );

        let qgis_ini = "[General]\nfoo=bar\n[PythonPlugins]\njanus_qgis_bridge=true\nother=false\n";
        assert_eq!(
            parse_plugin_enabled_from_qgis_ini(qgis_ini, "janus_qgis_bridge"),
            Some(true)
        );
        assert_eq!(
            parse_plugin_enabled_from_qgis_ini(qgis_ini, "other"),
            Some(false)
        );
        assert_eq!(
            parse_plugin_enabled_from_qgis_ini(qgis_ini, "absent"),
            None
        );
    }

    #[test]
    fn installs_verifies_and_is_idempotent_in_alternate_profile() {
        let root = make_temp_dir("install_idem");
        fs::create_dir_all(root.join("default")).unwrap();
        fs::create_dir_all(root.join("geourbano").join("QGIS")).unwrap();
        fs::write(root.join("profiles.ini"), "[core]\ndefaultProfile=geourbano\n").unwrap();

        let (active, profiles) = discover_profiles_in_root(&root, Some("3.36.0"));
        assert_eq!(active, "geourbano");
        assert_eq!(profiles.len(), 2);
        assert!(profiles.iter().any(|p| p.name == "geourbano" && p.is_active && !p.plugin_installed));

        let first = install_bridge_plugin_into_profile(&root, "geourbano", Some("3.36.0")).unwrap();
        assert!(first.ok);
        assert!(first.required_files_ok);
        assert!(first.metadata_ok);
        assert!(first.structure_ok);
        assert!(!first.already_up_to_date);
        assert_eq!(first.code, "installed_disabled");

        // Second call must be idempotent
        let second = install_bridge_plugin_into_profile(&root, "geourbano", Some("3.36.0")).unwrap();
        assert!(second.ok);
        assert!(second.already_up_to_date);

        // Enable in QGIS3.ini and re-discover
        fs::write(
            root.join("geourbano").join("QGIS").join("QGIS3.ini"),
            "[PythonPlugins]\njanus_qgis_bridge=true\n",
        )
        .unwrap();
        let (_, updated) = discover_profiles_in_root(&root, Some("3.36.0"));
        let geo = updated.iter().find(|p| p.name == "geourbano").unwrap();
        assert!(geo.plugin_installed);
        assert_eq!(geo.plugin_enabled, Some(true));
        assert!(geo.metadata_valid);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn detects_multiple_qgis_installations_from_custom_path() {
        let root = make_temp_dir("multi_qgis");
        let q1 = root.join("QGIS 3.36.2");
        fs::create_dir_all(q1.join("bin")).unwrap();
        fs::write(q1.join("bin").join("qgis-bin.exe"), b"").unwrap();
        let found = detect_qgis_installations(&q1.to_string_lossy());
        assert!(!found.is_empty());
        assert_eq!(found[0].version, "3.36");
        let _ = fs::remove_dir_all(&root);
    }
}
