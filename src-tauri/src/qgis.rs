use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

use crate::updates::{self, atomic, normal_file};

const BRIDGE_METADATA: &[u8] = include_bytes!("../../qgis_plugin/janus_qgis_bridge/metadata.txt");
const BRIDGE_INIT: &[u8] = include_bytes!("../../qgis_plugin/janus_qgis_bridge/__init__.py");
const BRIDGE_PLUGIN: &[u8] =
    include_bytes!("../../qgis_plugin/janus_qgis_bridge/bridge_plugin.py");

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QgisStatusInfo {
    pub qgis_installed: bool,
    pub qgis_version: String,
    pub qgis_executable: String,
    pub qgis_python: String,
    pub bridge_installed: bool,
    pub bridge_connected: bool,
    pub bridge_port: Option<u16>,
    pub project_title: String,
    pub project_path: String,
    pub layer_count: usize,
    pub mode: String,
    pub message: String,
}

#[derive(Deserialize)]
struct BridgeSessionFile {
    port: u16,
    token: String,
    #[serde(default)]
    qgis_version: String,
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

fn home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("USERPROFILE").map(PathBuf::from)
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("HOME").map(PathBuf::from)
    }
}

pub fn qgis_plugins_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("APPDATA").map(|p| {
            PathBuf::from(p)
                .join("QGIS")
                .join("QGIS3")
                .join("profiles")
                .join("default")
                .join("python")
                .join("plugins")
        })
    }
    #[cfg(not(windows))]
    {
        home_dir().map(|h| {
            h.join(".local")
                .join("share")
                .join("QGIS")
                .join("QGIS3")
                .join("profiles")
                .join("default")
                .join("python")
                .join("plugins")
        })
    }
}

fn probe_qgis_cli_version(exe: &Path) -> Option<String> {
    let mut cmd = Command::new(exe);
    cmd.arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    text.lines()
        .next()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn detect_qgis_installation(custom_path: &str) -> (bool, String, String, String) {
    let mut candidates: Vec<(PathBuf, PathBuf)> = Vec::new();

    if !custom_path.trim().is_empty() {
        let base = PathBuf::from(custom_path.trim());
        #[cfg(windows)]
        {
            candidates.push((
                base.join("bin").join("qgis-bin.exe"),
                base.join("bin").join("python-qgis.bat"),
            ));
            candidates.push((
                base.join("bin").join("qgis-ltr-bin.exe"),
                base.join("bin").join("python-qgis-ltr.bat"),
            ));
        }
        #[cfg(not(windows))]
        {
            candidates.push((base.join("qgis"), PathBuf::from("python3")));
        }
    }

    #[cfg(windows)]
    {
        if let Some(pf) = std::env::var_os("ProgramFiles") {
            if let Ok(entries) = fs::read_dir(PathBuf::from(pf)) {
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if name.starts_with("QGIS") {
                        let root = entry.path();
                        candidates.push((
                            root.join("bin").join("qgis-bin.exe"),
                            root.join("bin").join("python-qgis.bat"),
                        ));
                        candidates.push((
                            root.join("bin").join("qgis-ltr-bin.exe"),
                            root.join("bin").join("python-qgis-ltr.bat"),
                        ));
                    }
                }
            }
        }
        candidates.push((
            PathBuf::from(r"C:\OSGeo4W\bin\qgis-bin.exe"),
            PathBuf::from(r"C:\OSGeo4W\bin\python-qgis.bat"),
        ));
    }

    #[cfg(not(windows))]
    {
        for p in ["/usr/bin/qgis", "/usr/local/bin/qgis"] {
            candidates.push((PathBuf::from(p), PathBuf::from("/usr/bin/python3")));
        }
    }

    for (exe, py) in candidates {
        if exe.exists() {
            let version = probe_qgis_cli_version(&exe).unwrap_or_else(|| "QGIS detectado".into());
            let py_str = if py.exists() {
                py.to_string_lossy().into_owned()
            } else {
                String::new()
            };
            return (true, version, exe.to_string_lossy().into_owned(), py_str);
        }
    }

    (false, String::new(), String::new(), String::new())
}

fn check_bridge_health() -> Option<(u16, String, String, String, usize)> {
    let session_path = home_dir()?.join(".janus_qgis_bridge.json");
    if normal_file(&session_path).is_err() || !session_path.exists() {
        return None;
    }
    let bytes = fs::read(&session_path).ok()?;
    let session: BridgeSessionFile = serde_json::from_slice(&bytes).ok()?;
    if session.port == 0 || session.token.len() < 16 {
        return None;
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(2))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;
    let resp: serde_json::Value = client
        .get(format!("http://127.0.0.1:{}/health", session.port))
        .header("X-Janus-Bridge-Token", &session.token)
        .send()
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .ok()?;
    if !resp["ok"].as_bool().unwrap_or(false) {
        return None;
    }
    Some((
        session.port,
        resp["qgis_version"]
            .as_str()
            .unwrap_or(&session.qgis_version)
            .to_string(),
        resp["project_title"].as_str().unwrap_or("").to_string(),
        resp["project_path"].as_str().unwrap_or("").to_string(),
        resp["layer_count"].as_u64().unwrap_or(0) as usize,
    ))
}

pub fn inspect_qgis_status(custom_path: &str) -> QgisStatusInfo {
    if updates::is_probe() {
        return QgisStatusInfo {
            mode: "standalone".into(),
            message: "Inativo no modo de verificação.".into(),
            ..Default::default()
        };
    }

    let (installed, mut version, exe, py) = detect_qgis_installation(custom_path);
    let bridge_installed = qgis_plugins_dir()
        .map(|d| d.join("janus_qgis_bridge").join("bridge_plugin.py").exists())
        .unwrap_or(false);

    if let Some((port, live_ver, title, path, layers)) = check_bridge_health() {
        if !live_ver.is_empty() {
            version = live_ver;
        }
        return QgisStatusInfo {
            qgis_installed: true,
            qgis_version: version,
            qgis_executable: exe,
            qgis_python: py,
            bridge_installed: true,
            bridge_connected: true,
            bridge_port: Some(port),
            project_title: title,
            project_path: path,
            layer_count: layers,
            mode: "qgis_bridge".into(),
            message: format!("Conectado ao QGIS ({layers} camada(s) no projeto)."),
        };
    }

    let message = if installed {
        if bridge_installed {
            "QGIS instalado (fechado ou ponte inativa) · operando em modo independente.".into()
        } else {
            "QGIS detectado · instale o adaptador janus_qgis_bridge para conectar projetos abertos.".into()
        }
    } else {
        "QGIS não encontrado · operando em modo independente (GeoJSON/GPKG/CSV).".into()
    };

    QgisStatusInfo {
        qgis_installed: installed,
        qgis_version: version,
        qgis_executable: exe,
        qgis_python: py,
        bridge_installed,
        bridge_connected: false,
        bridge_port: None,
        project_title: String::new(),
        project_path: String::new(),
        layer_count: 0,
        mode: "standalone".into(),
        message,
    }
}

pub fn install_bridge_plugin() -> Result<PathBuf, String> {
    if updates::is_probe() {
        return Err("Operação indisponível durante verificação de atualização.".into());
    }
    let plugins_dir =
        qgis_plugins_dir().ok_or("Não foi possível localizar a pasta de perfis do QGIS do usuário.")?;
    let target = plugins_dir.join("janus_qgis_bridge");
    normal_file(&target)?;
    fs::create_dir_all(&target)
        .map_err(|_| "Não foi possível criar a pasta do adaptador janus_qgis_bridge no perfil do QGIS.")?;
    atomic(&target.join("metadata.txt"), BRIDGE_METADATA)?;
    atomic(&target.join("__init__.py"), BRIDGE_INIT)?;
    atomic(&target.join("bridge_plugin.py"), BRIDGE_PLUGIN)?;
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_qgis_bridge_files_are_non_empty_and_read_only_safe() {
        assert!(!BRIDGE_METADATA.is_empty());
        assert!(!BRIDGE_INIT.is_empty());
        let src = std::str::from_utf8(BRIDGE_PLUGIN).unwrap();
        assert!(src.contains("127.0.0.1"));
        assert!(src.contains("X-Janus-Bridge-Token"));
        assert!(!src.contains("exec("));
        assert!(!src.contains("eval("));
    }

    #[test]
    fn inspect_qgis_status_falls_back_cleanly_to_standalone() {
        let status = inspect_qgis_status("");
        assert!(status.mode == "standalone" || status.mode == "qgis_bridge");
        assert!(!status.message.is_empty());
    }
}
