use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::hash_map::RandomState,
    fs,
    hash::{BuildHasher, Hasher},
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

use crate::{
    plugins::Plugins,
    storage,
    updates::{self, atomic, normal_file},
};

const PLUGIN_ID: &str = "janus-ai";
const PLUGIN_KIND: &str = "agent.geospatial";
const PERMISSION_PROFILES: [&str; 3] = ["read_only", "export_safe", "write_guarded"];
const BUNDLED_DESCRIPTOR: &[u8] = include_bytes!("../../plugins/janus-ai/plugin.json");

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Descriptor {
    pub schema: u32,
    pub id: String,
    pub kind: String,
    pub name: String,
    pub description: String,
    pub permissions: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PluginState {
    installed: bool,
    enabled: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct JanusAiConfig {
    pub permission_profile: String,
    pub python_path: String,
    pub qgis_path: String,
    pub timeout_seconds: u32,
    pub auto_start_sidecar: bool,
}

impl Default for JanusAiConfig {
    fn default() -> Self {
        Self {
            permission_profile: "read_only".into(),
            python_path: String::new(),
            qgis_path: String::new(),
            timeout_seconds: 60,
            auto_start_sidecar: false,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PythonEnvironmentInfo {
    pub python_detected: bool,
    pub python_path: String,
    pub python_version: String,
    pub python_compatible: bool,
    pub python_warning: String,
    pub python312_detected: bool,
    pub python312_path: String,
    pub uv_available: bool,
    pub venv_ready: bool,
    pub venv_path: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStatusInfo {
    pub running: bool,
    pub pid: Option<u32>,
    pub port: Option<u16>,
    pub python_version: String,
    pub geoagent_available: bool,
    pub service_version: String,
    pub status_message: String,
    pub last_error: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JanusAiStatus {
    pub installed: bool,
    pub enabled: bool,
    pub descriptor: Option<Descriptor>,
    pub config: JanusAiConfig,
    pub environment: PythonEnvironmentInfo,
    pub sidecar: SidecarStatusInfo,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarHealthResponse {
    pub ok: bool,
    pub service: String,
    pub version: String,
    pub python_version: String,
    pub geoagent_available: bool,
    pub mode: String,
    pub tools: Vec<serde_json::Value>,
    pub diagnostics: Option<serde_json::Value>,
}

struct RunningSidecar {
    child: Child,
    port: u16,
    token: String,
    python_version: String,
    geoagent_available: bool,
    service_version: String,
}

#[derive(Default)]
struct RuntimeInner {
    process: Option<RunningSidecar>,
    last_error: String,
}

#[derive(Default)]
pub struct JanusAiRuntime(Mutex<RuntimeInner>);

static TOKEN_COUNTER: AtomicU64 = AtomicU64::new(1);

fn generate_session_token() -> String {
    let mut hasher = Sha256::new();
    let seq = TOKEN_COUNTER.fetch_add(1, Ordering::Relaxed);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    hasher.update(seq.to_le_bytes());
    hasher.update(now.to_le_bytes());
    hasher.update(std::process::id().to_le_bytes());
    for _ in 0..8 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(seq);
        hasher.update(h.finish().to_le_bytes());
    }
    hex::encode(hasher.finalize())
}

fn validate_descriptor(bytes: &[u8]) -> Result<Descriptor, String> {
    if bytes.len() > 40_000 {
        return Err("Descritor JanusAI excede 40 KB".into());
    }
    let d: Descriptor =
        serde_json::from_slice(bytes).map_err(|_| "Descritor do plugin JanusAI inválido")?;
    if d.schema != 1
        || d.id != PLUGIN_ID
        || d.kind != PLUGIN_KIND
        || d.name != "JanusAI"
        || d.description.trim().is_empty()
        || d.description.chars().count() > 300
        || d.permissions != ["agent.geospatial", "service.local"]
    {
        return Err("Plugin JanusAI incompatível com este host".into());
    }
    Ok(d)
}

fn sanitize_config(mut cfg: JanusAiConfig) -> Result<JanusAiConfig, String> {
    if !PERMISSION_PROFILES.contains(&cfg.permission_profile.as_str()) {
        return Err("Perfil de permissão inválido".into());
    }
    if cfg.python_path.len() > 500 || cfg.python_path.contains('\0') {
        return Err("Caminho do Python inválido".into());
    }
    if cfg.qgis_path.len() > 500 || cfg.qgis_path.contains('\0') {
        return Err("Caminho do QGIS inválido".into());
    }
    cfg.python_path = cfg.python_path.trim().to_string();
    cfg.qgis_path = cfg.qgis_path.trim().to_string();
    cfg.timeout_seconds = cfg.timeout_seconds.clamp(10, 300);
    Ok(cfg)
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

fn plugin_dir() -> Result<PathBuf, String> {
    storage::janus_ai_dir()
}

fn venv_dir(dir: &Path) -> PathBuf {
    dir.join("venv")
}

fn venv_python(dir: &Path) -> PathBuf {
    let base = venv_dir(dir);
    #[cfg(windows)]
    {
        base.join("Scripts").join("python.exe")
    }
    #[cfg(not(windows))]
    {
        base.join("bin").join("python")
    }
}

fn probe_python_version(bin: &Path, extra_args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(bin);
    cmd.args(extra_args)
        .args(["-c", "import sys; print(f'{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}')"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);
    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if is_python_311_or_newer(&version) {
        Some(version)
    } else {
        None
    }
}

fn is_python_311_or_newer(version: &str) -> bool {
    let mut parts = version.split('.');
    let major = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
    major > 3 || (major == 3 && minor >= 11)
}

fn python_compatibility(version: &str) -> (bool, String) {
    let mut parts = version.split('.');
    let major = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
    if major == 3 && (11..=13).contains(&minor) {
        (true, String::new())
    } else if major == 3 && minor >= 14 {
        (
            false,
            format!(
                "Python {version} está acima da faixa recomendada (3.11–3.13). Bibliotecas nativas (GeoAgent, Shapely/GEOS, GeoPandas, PyOGRIO) podem falhar; recomendamos configurar Python 3.12."
            ),
        )
    } else if !version.is_empty() {
        (
            false,
            format!("Python {version} não é compatível. Utilize Python 3.11–3.13 (recomendado: 3.12)."),
        )
    } else {
        (false, String::new())
    }
}

fn detect_python_312() -> Option<String> {
    let candidates: &[(&str, &[&str])] = if cfg!(windows) {
        &[("py", &["-3.12"]), ("python3.12", &[])]
    } else {
        &[("python3.12", &[])]
    };
    for (bin, args) in candidates {
        if let Some(ver) = probe_python_version(Path::new(bin), args) {
            if ver.starts_with("3.12.") {
                let mut cmd = Command::new(bin);
                cmd.args(*args)
                    .args(["-c", "import sys; print(sys.executable)"])
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::null());
                apply_no_window(&mut cmd);
                if let Ok(out) = cmd.output() {
                    if out.status.success() {
                        let exe = String::from_utf8_lossy(&out.stdout).trim().to_string();
                        if !exe.is_empty() {
                            return Some(exe);
                        }
                    }
                }
                return Some((*bin).to_string());
            }
        }
    }
    None
}

fn command_exists(program: &str) -> bool {
    let mut cmd = Command::new(program);
    cmd.arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);
    cmd.status().map(|s| s.success()).unwrap_or(false)
}

fn detect_environment(dir: &Path, cfg: &JanusAiConfig) -> PythonEnvironmentInfo {
    let v_dir = venv_dir(dir);
    let v_py = venv_python(dir);
    let venv_ver = if v_py.exists() {
        probe_python_version(&v_py, &[])
    } else {
        None
    };
    let venv_ready = venv_ver.is_some();
    let uv_available = command_exists("uv");
    let py312 = detect_python_312();
    let python312_detected = py312.is_some();
    let python312_path = py312.unwrap_or_default();

    let build_info = |detected: bool, path: String, version: String, v_ready: bool| {
        let (compat, warn) = python_compatibility(&version);
        PythonEnvironmentInfo {
            python_detected: detected,
            python_path: path,
            python_version: version,
            python_compatible: compat,
            python_warning: warn,
            python312_detected,
            python312_path: python312_path.clone(),
            uv_available,
            venv_ready: v_ready,
            venv_path: v_dir.to_string_lossy().into_owned(),
        }
    };

    if !cfg.python_path.is_empty() {
        let custom = PathBuf::from(&cfg.python_path);
        if let Some(ver) = probe_python_version(&custom, &[]) {
            return build_info(true, cfg.python_path.clone(), ver, venv_ready);
        }
    }

    if let Some(ver) = venv_ver {
        return build_info(true, v_py.to_string_lossy().into_owned(), ver, true);
    }

    // Prefer Python 3.12 first if installed on the system, then generic Python 3.11+
    if python312_detected {
        if let Some(ver) = probe_python_version(Path::new(&python312_path), &[]) {
            return build_info(true, python312_path.clone(), ver, venv_ready);
        }
    }

    let candidates: &[(&str, &[&str])] = if cfg!(windows) {
        &[("python", &[]), ("python3", &[]), ("py", &["-3"])]
    } else {
        &[("python3", &[]), ("python", &[])]
    };

    for (bin, args) in candidates {
        if let Some(ver) = probe_python_version(Path::new(bin), args) {
            return build_info(true, (*bin).to_string(), ver, venv_ready);
        }
    }

    build_info(false, String::new(), String::new(), venv_ready)
}

const BUNDLED_SERVICE_FILES: &[(&str, &[u8])] = &[
    ("__init__.py", include_bytes!("../../python/janus_ai_service/__init__.py")),
    ("__main__.py", include_bytes!("../../python/janus_ai_service/__main__.py")),
    ("audit.py", include_bytes!("../../python/janus_ai_service/audit.py")),
    ("catalog.py", include_bytes!("../../python/janus_ai_service/catalog.py")),
    ("diagnostics.py", include_bytes!("../../python/janus_ai_service/diagnostics.py")),
    ("orchestrator.py", include_bytes!("../../python/janus_ai_service/orchestrator.py")),
    ("qgis_client.py", include_bytes!("../../python/janus_ai_service/qgis_client.py")),
    ("server.py", include_bytes!("../../python/janus_ai_service/server.py")),
    ("tools.py", include_bytes!("../../python/janus_ai_service/tools.py")),
    ("requirements.txt", include_bytes!("../../python/janus_ai_service/requirements.txt")),
];

fn materialize_bundled_service(dir: &Path) -> Result<PathBuf, String> {
    let service_root = dir.join("service");
    let pkg_dir = service_root.join("janus_ai_service");
    normal_file(&service_root)?;
    normal_file(&pkg_dir)?;
    fs::create_dir_all(&pkg_dir)
        .map_err(|_| "Não foi possível extrair o serviço Python embutido do JanusAI.")?;
    for (name, bytes) in BUNDLED_SERVICE_FILES {
        atomic(&pkg_dir.join(name), bytes)?;
    }
    service_root
        .canonicalize()
        .map_err(|e| format!("Não foi possível resolver o serviço Python embutido: {e}"))
}

fn resolve_python_service_root() -> Result<PathBuf, String> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("python"));
            candidates.push(dir.join("resources").join("python"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("python"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join("python"));
        }
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("python"));

    for candidate in candidates {
        if candidate.join("janus_ai_service").join("__main__.py").exists() {
            return candidate
                .canonicalize()
                .map_err(|e| format!("Não foi possível localizar o serviço Python: {e}"));
        }
    }
    // Portable Janus.exe fallback: materialize bundled Python service inside dados/plugins/janus-ai/service
    let dir = plugin_dir()?;
    materialize_bundled_service(&dir)
}

fn read_state(dir: &Path) -> Result<(bool, bool, Option<Descriptor>), String> {
    let desc_path = dir.join("plugin.json");
    let state_path = dir.join("state.json");
    normal_file(&desc_path)?;
    normal_file(&state_path)?;
    if !desc_path.exists() {
        return Ok((false, false, None));
    }
    let bytes = fs::read(&desc_path).map_err(|e| e.to_string())?;
    let descriptor = validate_descriptor(&bytes)?;
    let st: PluginState = fs::read(&state_path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(PluginState {
            installed: true,
            enabled: false,
        });
    Ok((true, st.enabled, Some(descriptor)))
}

fn read_config(dir: &Path) -> JanusAiConfig {
    let path = dir.join("config.json");
    if normal_file(&path).is_err() || !path.exists() {
        return JanusAiConfig::default();
    }
    fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice::<JanusAiConfig>(&b).ok())
        .and_then(|c| sanitize_config(c).ok())
        .unwrap_or_default()
}

fn refresh_and_describe_sidecar(runtime: &JanusAiRuntime) -> SidecarStatusInfo {
    let Ok(mut guard) = runtime.0.lock() else {
        return SidecarStatusInfo {
            status_message: "Estado do serviço temporariamente indisponível.".into(),
            ..Default::default()
        };
    };
    if let Some(proc_info) = guard.process.as_mut() {
        match proc_info.child.try_wait() {
            Ok(None) => {
                return SidecarStatusInfo {
                    running: true,
                    pid: Some(proc_info.child.id()),
                    port: Some(proc_info.port),
                    python_version: proc_info.python_version.clone(),
                    geoagent_available: proc_info.geoagent_available,
                    service_version: proc_info.service_version.clone(),
                    status_message: format!("Serviço Python ativo na porta local {}", proc_info.port),
                    last_error: String::new(),
                };
            }
            Ok(Some(code)) => {
                guard.last_error = format!("Serviço Python encerrado inesperadamente ({code}).");
                guard.process = None;
            }
            Err(err) => {
                guard.last_error = format!("Erro ao verificar processo Python: {err}");
                guard.process = None;
            }
        }
    }
    SidecarStatusInfo {
        running: false,
        status_message: if guard.last_error.is_empty() {
            "Serviço Python parado.".into()
        } else {
            guard.last_error.clone()
        },
        last_error: guard.last_error.clone(),
        ..Default::default()
    }
}

fn stop_sidecar_inner(runtime: &JanusAiRuntime) {
    let taken = {
        let Ok(mut guard) = runtime.0.lock() else {
            return;
        };
        guard.process.take()
    };
    let Some(mut proc_info) = taken else {
        return;
    };
    if let Ok(client) = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
    {
        let _ = client
            .post(format!("http://127.0.0.1:{}/shutdown", proc_info.port))
            .header("X-Janus-Token", &proc_info.token)
            .send();
    }
    for _ in 0..10 {
        if matches!(proc_info.child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    let _ = proc_info.child.kill();
    let _ = proc_info.child.wait();
}

pub fn shutdown_on_close(app: &tauri::AppHandle) {
    if updates::is_probe() {
        return;
    }
    if let Some(runtime) = app.try_state::<JanusAiRuntime>() {
        stop_sidecar_inner(&runtime);
    }
}

fn build_status(runtime: &JanusAiRuntime) -> Result<JanusAiStatus, String> {
    if updates::is_probe() {
        return Ok(JanusAiStatus {
            installed: false,
            enabled: false,
            descriptor: None,
            config: JanusAiConfig::default(),
            environment: PythonEnvironmentInfo::default(),
            sidecar: SidecarStatusInfo::default(),
            message: "Inativo no modo de verificação.".into(),
        });
    }
    let dir = plugin_dir()?;
    let (installed, enabled, descriptor) = read_state(&dir)?;
    let config = read_config(&dir);
    let environment = detect_environment(&dir, &config);
    let sidecar = refresh_and_describe_sidecar(runtime);
    let message = if !installed {
        "Disponível para instalar".into()
    } else if enabled {
        if sidecar.running {
            format!("Ativo · serviço local na porta {}", sidecar.port.unwrap_or(0))
        } else {
            "Ativo · pronto para iniciar o serviço Python".into()
        }
    } else {
        "Instalado · desativado (chat clássico em uso)".into()
    };
    Ok(JanusAiStatus {
        installed,
        enabled,
        descriptor,
        config,
        environment,
        sidecar,
        message,
    })
}

#[tauri::command]
pub fn janus_ai_status(runtime: tauri::State<JanusAiRuntime>) -> Result<JanusAiStatus, String> {
    build_status(&runtime)
}

#[tauri::command]
pub fn janus_ai_install(
    plugins: tauri::State<Plugins>,
    runtime: tauri::State<JanusAiRuntime>,
) -> Result<JanusAiStatus, String> {
    if updates::is_probe() {
        return Err("Operação indisponível durante verificação de atualização.".into());
    }
    let _guard = plugins.0.try_lock().map_err(|_| "Aguarde a operação terminar")?;
    validate_descriptor(BUNDLED_DESCRIPTOR)?;
    let dir = plugin_dir()?;
    atomic(&dir.join("plugin.json"), BUNDLED_DESCRIPTOR)?;
    let state_bytes = serde_json::to_vec(&PluginState {
        installed: true,
        enabled: true,
    })
    .map_err(|e| e.to_string())?;
    atomic(&dir.join("state.json"), &state_bytes)?;
    if !dir.join("config.json").exists() {
        let cfg_bytes =
            serde_json::to_vec_pretty(&JanusAiConfig::default()).map_err(|e| e.to_string())?;
        atomic(&dir.join("config.json"), &cfg_bytes)?;
    }
    build_status(&runtime)
}

#[tauri::command]
pub fn janus_ai_toggle(
    plugins: tauri::State<Plugins>,
    runtime: tauri::State<JanusAiRuntime>,
    enabled: bool,
) -> Result<JanusAiStatus, String> {
    if updates::is_probe() {
        return Err("Operação indisponível durante verificação de atualização.".into());
    }
    let _guard = plugins.0.try_lock().map_err(|_| "Aguarde a operação terminar")?;
    let dir = plugin_dir()?;
    let (installed, _, _) = read_state(&dir)?;
    if !installed {
        return Err("Instale o plugin JanusAI antes de ativar.".into());
    }
    if !enabled {
        stop_sidecar_inner(&runtime);
    }
    let state_bytes = serde_json::to_vec(&PluginState {
        installed: true,
        enabled,
    })
    .map_err(|e| e.to_string())?;
    atomic(&dir.join("state.json"), &state_bytes)?;
    build_status(&runtime)
}

#[tauri::command]
pub fn janus_ai_remove(
    plugins: tauri::State<Plugins>,
    runtime: tauri::State<JanusAiRuntime>,
) -> Result<JanusAiStatus, String> {
    if updates::is_probe() {
        return Err("Operação indisponível durante verificação de atualização.".into());
    }
    let _guard = plugins.0.try_lock().map_err(|_| "Aguarde a operação terminar")?;
    stop_sidecar_inner(&runtime);
    let dir = plugin_dir()?;
    normal_file(&dir)?;
    if dir.exists() {
        fs::remove_dir_all(&dir)
            .map_err(|_| "Não foi possível remover os arquivos do plugin JanusAI")?;
    }
    build_status(&runtime)
}

#[tauri::command]
pub fn janus_ai_save_config(
    plugins: tauri::State<Plugins>,
    runtime: tauri::State<JanusAiRuntime>,
    config: JanusAiConfig,
) -> Result<JanusAiStatus, String> {
    if updates::is_probe() {
        return Err("Operação indisponível durante verificação de atualização.".into());
    }
    let _guard = plugins.0.try_lock().map_err(|_| "Aguarde a operação terminar")?;
    let clean = sanitize_config(config)?;
    let dir = plugin_dir()?;
    let bytes = serde_json::to_vec_pretty(&clean).map_err(|e| e.to_string())?;
    atomic(&dir.join("config.json"), &bytes)?;
    build_status(&runtime)
}

#[tauri::command]
pub async fn janus_ai_setup_venv(app: tauri::AppHandle) -> Result<JanusAiStatus, String> {
    if updates::is_probe() {
        return Err("Operação indisponível durante verificação de atualização.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dir = plugin_dir()?;
        let cfg = read_config(&dir);
        let env_info = detect_environment(&dir, &cfg);
        let v_dir = venv_dir(&dir);

        if env_info.uv_available {
            let mut cmd = Command::new("uv");
            cmd.arg("venv").arg(&v_dir);
            if !cfg.python_path.is_empty() {
                cmd.arg("--python").arg(&cfg.python_path);
            }
            apply_no_window(&mut cmd);
            let output = cmd
                .output()
                .map_err(|e| format!("Falha ao executar uv venv: {e}"))?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(format!("uv venv falhou: {}", stderr.trim()));
            }
        } else {
            if !env_info.python_detected {
                return Err("Nenhum Python 3.11+ foi encontrado. Instale Python 3.11+ ou informe o caminho nas configurações do JanusAI.".into());
            }
            let mut cmd = Command::new(&env_info.python_path);
            if env_info.python_path == "py" {
                cmd.arg("-3");
            }
            cmd.args(["-m", "venv"]).arg(&v_dir);
            apply_no_window(&mut cmd);
            let output = cmd
                .output()
                .map_err(|e| format!("Falha ao criar ambiente virtual Python: {e}"))?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(format!("python -m venv falhou: {}", stderr.trim()));
            }
        }

        let runtime = app.state::<JanusAiRuntime>();
        build_status(&runtime)
    })
    .await
    .map_err(|_| "Falha ao configurar ambiente virtual Python".to_string())?
}

#[derive(Deserialize)]
struct ReadyHandshake {
    status: String,
    port: u16,
    python_version: String,
    geoagent_available: bool,
    service_version: String,
}

#[tauri::command]
pub async fn janus_ai_start_service(app: tauri::AppHandle) -> Result<JanusAiStatus, String> {
    if updates::is_probe() {
        return Err("Serviço indisponível durante verificação de atualização.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dir = plugin_dir()?;
        let (installed, enabled, _) = read_state(&dir)?;
        if !installed || !enabled {
            return Err("Ative o plugin JanusAI antes de iniciar o serviço Python.".into());
        }

        let runtime = app.state::<JanusAiRuntime>();
        if refresh_and_describe_sidecar(&runtime).running {
            return build_status(&runtime);
        }

        let cfg = read_config(&dir);
        let env_info = detect_environment(&dir, &cfg);
        if !env_info.python_detected {
            return Err("Python 3.11+ não encontrado. Configure o caminho do Python ou crie o ambiente virtual do JanusAI.".into());
        }
        let service_root = resolve_python_service_root()?;
        let token = generate_session_token();

        let mut cmd = Command::new(&env_info.python_path);
        if env_info.python_path == "py" {
            cmd.arg("-3");
        }
        cmd.args(["-u", "-m", "janus_ai_service", "--host", "127.0.0.1", "--port", "0"])
            .env("PYTHONPATH", &service_root)
            .env("JANUS_AI_SESSION_TOKEN", &token)
            .env("JANUS_AI_DATA_DIR", &dir)
            .env("JANUS_AI_PERMISSION_PROFILE", &cfg.permission_profile)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        apply_no_window(&mut cmd);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Não foi possível iniciar o processo Python do JanusAI: {e}"))?;

        let stdout = child
            .stdout
            .take()
            .ok_or("Não foi possível ler o canal de inicialização do serviço Python")?;

        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            let res = reader.read_line(&mut line).map(|_| line);
            let _ = tx.send(res);
        });

        let handshake_line = match rx.recv_timeout(Duration::from_secs(15)) {
            Ok(Ok(line)) if !line.trim().is_empty() => line,
            Ok(Ok(_)) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("O serviço Python encerrou sem retornar o handshake de porta.".into());
            }
            Ok(Err(e)) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Falha ao ler handshake do serviço Python: {e}"));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Tempo esgotado aguardando o serviço Python inicializar (15s).".into());
            }
        };

        let ready: ReadyHandshake = serde_json::from_str(handshake_line.trim()).map_err(|_| {
            let _ = child.kill();
            let _ = child.wait();
            "Resposta de inicialização do serviço Python inválida.".to_string()
        })?;
        if ready.status != "ready" || ready.port == 0 {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Serviço Python reportou estado inválido no boot.".into());
        }

        if let Ok(mut guard) = runtime.0.lock() {
            guard.last_error.clear();
            guard.process = Some(RunningSidecar {
                child,
                port: ready.port,
                token,
                python_version: ready.python_version,
                geoagent_available: ready.geoagent_available,
                service_version: ready.service_version,
            });
        }
        build_status(&runtime)
    })
    .await
    .map_err(|_| "Falha ao iniciar serviço Python do JanusAI".to_string())?
}

#[tauri::command]
pub async fn janus_ai_stop_service(app: tauri::AppHandle) -> Result<JanusAiStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<JanusAiRuntime>();
        stop_sidecar_inner(&runtime);
        build_status(&runtime)
    })
    .await
    .map_err(|_| "Falha ao encerrar serviço Python".to_string())?
}

#[tauri::command]
pub async fn janus_ai_ping_service(app: tauri::AppHandle) -> Result<SidecarHealthResponse, String> {
    if updates::is_probe() {
        return Err("Serviço indisponível durante verificação de atualização.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<JanusAiRuntime>();
        let (port, token) = {
            let guard = runtime.0.lock().map_err(|_| "Serviço ocupado")?;
            let proc_info = guard
                .process
                .as_ref()
                .ok_or("Serviço Python do JanusAI não está em execução.")?;
            (proc_info.port, proc_info.token.clone())
        };
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Cliente HTTP local indisponível")?;

        let health: serde_json::Value = client
            .get(format!("http://127.0.0.1:{port}/health"))
            .header("X-Janus-Token", &token)
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|_| "Serviço Python não respondeu ao healthcheck local")?
            .json()
            .map_err(|_| "Resposta de healthcheck inválida")?;

        let tools_body: serde_json::Value = client
            .get(format!("http://127.0.0.1:{port}/tools"))
            .header("X-Janus-Token", &token)
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|_| "Não foi possível consultar o catálogo de ferramentas")?
            .json()
            .map_err(|_| "Catálogo de ferramentas inválido")?;

        Ok(SidecarHealthResponse {
            ok: health["ok"].as_bool().unwrap_or(false),
            service: health["service"].as_str().unwrap_or("janus-ai").into(),
            version: health["version"].as_str().unwrap_or("0.1.0").into(),
            python_version: health["python_version"].as_str().unwrap_or("").into(),
            geoagent_available: health["geoagent_available"].as_bool().unwrap_or(false),
            mode: health["mode"].as_str().unwrap_or("standalone").into(),
            tools: tools_body["tools"].as_array().cloned().unwrap_or_default(),
            diagnostics: health.get("diagnostics").cloned(),
        })
    })
    .await
    .map_err(|_| "Falha ao consultar serviço Python".to_string())?
}

#[tauri::command]
pub async fn janus_ai_install_deps(app: tauri::AppHandle) -> Result<JanusAiStatus, String> {
    if updates::is_probe() {
        return Err("Operação indisponível durante verificação de atualização.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dir = plugin_dir()?;
        let v_py = venv_python(&dir);
        if !v_py.exists() {
            return Err("Crie primeiro o ambiente virtual isolado (venv) antes de instalar as dependências GeoAgent.".into());
        }
        let req_path = resolve_python_service_root()?
            .join("janus_ai_service")
            .join("requirements.txt");
        if !req_path.exists() {
            return Err("Arquivo requirements.txt do serviço JanusAI não encontrado.".into());
        }

        let mut cmd = if command_exists("uv") {
            let mut c = Command::new("uv");
            c.args(["pip", "install", "--python"])
                .arg(&v_py)
                .arg("-r")
                .arg(&req_path);
            c
        } else {
            let mut c = Command::new(&v_py);
            c.args(["-m", "pip", "install", "--disable-pip-version-check", "-r"])
                .arg(&req_path);
            c
        };
        apply_no_window(&mut cmd);
        let output = cmd
            .output()
            .map_err(|e| format!("Falha ao executar instalação de dependências Python: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let excerpt: String = stderr.trim().chars().take(400).collect();
            return Err(format!("Falha ao instalar dependências GeoAgent: {excerpt}"));
        }

        let runtime = app.state::<JanusAiRuntime>();
        build_status(&runtime)
    })
    .await
    .map_err(|_| "Falha ao instalar dependências do JanusAI".to_string())?
}

#[tauri::command]
pub async fn janus_ai_chat(
    app: tauri::AppHandle,
    question: String,
    history: Vec<serde_json::Value>,
    project_context: Option<serde_json::Value>,
    legacy_model: String,
) -> Result<serde_json::Value, String> {
    if updates::is_probe() {
        return Err("Serviço indisponível durante verificação de atualização.".into());
    }
    if question.trim().is_empty() || question.len() > 40_000 {
        return Err("Solicitação vazia ou acima do limite de 40.000 caracteres.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dir = plugin_dir()?;
        let (installed, enabled, _) = read_state(&dir)?;
        if !installed || !enabled {
            return Err("Ative o plugin JanusAI para utilizar a central geoespacial.".into());
        }
        let cfg = read_config(&dir);
        // Load LLM credential strictly inside trusted Rust host; never expose to WebView.
        let (agent_cfg, api_key) = crate::ai::load_connection_for_host(&legacy_model)?;

        let runtime = app.state::<JanusAiRuntime>();
        let (port, token) = {
            let guard = runtime.0.lock().map_err(|_| "Serviço ocupado")?;
            let proc_info = guard
                .process
                .as_ref()
                .ok_or("Inicie o serviço Python do JanusAI antes de enviar uma tarefa ao agente.")?;
            (proc_info.port, proc_info.token.clone())
        };

        let body = serde_json::json!({
            "question": question,
            "history": history,
            "project_context": project_context,
            "permission_profile": cfg.permission_profile,
            "timeout_seconds": cfg.timeout_seconds,
            "provider": agent_cfg.provider,
            "base_url": agent_cfg.base_url,
            "model": agent_cfg.model,
            "temperature": agent_cfg.temperature,
            "max_tokens": agent_cfg.max_tokens,
            "api_key": api_key,
        });

        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(u64::from(cfg.timeout_seconds) + 20))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Cliente HTTP local indisponível")?;

        let response = client
            .post(format!("http://127.0.0.1:{port}/agent/chat"))
            .header("X-Janus-Token", &token)
            .json(&body)
            .send()
            .map_err(|_| "Falha de comunicação com o serviço Python do JanusAI.")?;

        let status = response.status();
        let value: serde_json::Value = response
            .json()
            .map_err(|_| "Resposta inválida do serviço Python do JanusAI.")?;
        if !status.is_success() {
            return Err(value["error"]
                .as_str()
                .unwrap_or("O serviço Python recusou a solicitação.")
                .to_string());
        }
        Ok(value)
    })
    .await
    .map_err(|_| "Falha na comunicação com o agente JanusAI".to_string())?
}

#[tauri::command]
pub async fn janus_ai_confirm_action(
    app: tauri::AppHandle,
    confirmation_id: String,
    approved: bool,
) -> Result<bool, String> {
    if updates::is_probe() {
        return Err("Operação indisponível durante verificação de atualização.".into());
    }
    if confirmation_id.trim().is_empty() || confirmation_id.len() > 64 {
        return Err("Identificador de confirmação inválido.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<JanusAiRuntime>();
        let (port, token) = {
            let guard = runtime.0.lock().map_err(|_| "Serviço ocupado")?;
            let proc_info = guard
                .process
                .as_ref()
                .ok_or("Serviço Python do JanusAI não está em execução.")?;
            (proc_info.port, proc_info.token.clone())
        };
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Cliente HTTP local indisponível")?;

        let resp = client
            .post(format!("http://127.0.0.1:{port}/agent/confirm"))
            .header("X-Janus-Token", &token)
            .json(&serde_json::json!({
                "confirmation_id": confirmation_id,
                "approved": approved,
            }))
            .send()
            .map_err(|_| "Não foi possível enviar a decisão ao serviço Python.")?;
        if !resp.status().is_success() {
            return Err("Confirmação expirada ou não encontrada.".into());
        }
        Ok(approved)
    })
    .await
    .map_err(|_| "Falha ao confirmar ação no JanusAI".to_string())?
}

#[tauri::command]
pub async fn janus_ai_qgis_status(
    profile_name: Option<String>,
) -> Result<crate::qgis::QgisStatusInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let custom_qgis = plugin_dir()
            .map(|d| read_config(&d).qgis_path)
            .unwrap_or_default();
        Ok(crate::qgis::inspect_qgis_status(
            &custom_qgis,
            profile_name.as_deref(),
        ))
    })
    .await
    .map_err(|_| "Falha ao consultar status do QGIS".to_string())?
}

#[tauri::command]
pub async fn janus_ai_install_qgis_bridge(
    profile_name: Option<String>,
) -> Result<crate::qgis::QgisStatusInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let custom_qgis = plugin_dir()
            .map(|d| read_config(&d).qgis_path)
            .unwrap_or_default();
        crate::qgis::install_bridge_plugin(&custom_qgis, profile_name.as_deref())
    })
    .await
    .map_err(|_| "Falha ao instalar ponte QGIS".to_string())?
}

#[tauri::command]
pub async fn janus_ai_execute_tool(
    app: tauri::AppHandle,
    tool_name: String,
    args: serde_json::Value,
    confirmed: bool,
) -> Result<serde_json::Value, String> {
    if updates::is_probe() {
        return Err("Serviço indisponível durante verificação de atualização.".into());
    }
    if tool_name.trim().is_empty() || tool_name.len() > 80 {
        return Err("Nome de ferramenta inválido.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dir = plugin_dir()?;
        let (installed, enabled, _) = read_state(&dir)?;
        if !installed || !enabled {
            return Err("Ative o plugin JanusAI para executar ferramentas geoespaciais.".into());
        }
        let cfg = read_config(&dir);
        let runtime = app.state::<JanusAiRuntime>();
        let (port, token) = {
            let guard = runtime.0.lock().map_err(|_| "Serviço ocupado")?;
            let proc_info = guard
                .process
                .as_ref()
                .ok_or("Inicie o serviço Python do JanusAI antes de executar ferramentas.")?;
            (proc_info.port, proc_info.token.clone())
        };

        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(u64::from(cfg.timeout_seconds) + 10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Cliente HTTP local indisponível")?;

        let response = client
            .post(format!("http://127.0.0.1:{port}/tools/execute"))
            .header("X-Janus-Token", &token)
            .json(&serde_json::json!({
                "tool_name": tool_name,
                "args": args,
                "permission_profile": cfg.permission_profile,
                "confirmed": confirmed,
            }))
            .send()
            .map_err(|_| "Falha de comunicação com o serviço Python do JanusAI.")?;

        let status = response.status();
        let value: serde_json::Value = response
            .json()
            .map_err(|_| "Resposta inválida da ferramenta geoespacial.")?;
        if !status.is_success() {
            return Err(value["error"]
                .as_str()
                .unwrap_or("A ferramenta geoespacial recusou a execução.")
                .to_string());
        }
        Ok(value)
    })
    .await
    .map_err(|_| "Falha ao executar ferramenta geoespacial".to_string())?
}

#[tauri::command]
pub async fn janus_ai_preview_layer(
    app: tauri::AppHandle,
    source_path: Option<String>,
    layer_name: Option<String>,
) -> Result<serde_json::Value, String> {
    if updates::is_probe() {
        return Err("Serviço indisponível durante verificação de atualização.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<JanusAiRuntime>();
        let (port, token) = {
            let guard = runtime.0.lock().map_err(|_| "Serviço ocupado")?;
            let proc_info = guard
                .process
                .as_ref()
                .ok_or("Inicie o serviço Python do JanusAI para visualizar o mapa da camada.")?;
            (proc_info.port, proc_info.token.clone())
        };
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(20))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Cliente HTTP local indisponível")?;
        let response = client
            .post(format!("http://127.0.0.1:{port}/project/preview"))
            .header("X-Janus-Token", &token)
            .json(&serde_json::json!({
                "source_path": source_path,
                "layer_name": layer_name,
                "limit": 300,
            }))
            .send()
            .map_err(|_| "Falha ao obter prévia cartográfica do serviço Python.")?;
        let status = response.status();
        let value: serde_json::Value = response
            .json()
            .map_err(|_| "Prévia cartográfica inválida.")?;
        if !status.is_success() {
            return Err(value["error"]
                .as_str()
                .unwrap_or("Não foi possível carregar a prévia cartográfica.")
                .to_string());
        }
        Ok(value)
    })
    .await
    .map_err(|_| "Falha ao carregar prévia cartográfica".to_string())?
}

#[tauri::command]
pub async fn janus_ai_audit_history(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    if updates::is_probe() {
        return Ok(serde_json::json!({"ok": true, "entries": []}));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<JanusAiRuntime>();
        let (port, token) = {
            let guard = runtime.0.lock().map_err(|_| "Serviço ocupado")?;
            let proc_info = guard
                .process
                .as_ref()
                .ok_or("Serviço Python parado.")?;
            (proc_info.port, proc_info.token.clone())
        };
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Cliente HTTP local indisponível")?;
        let value: serde_json::Value = client
            .get(format!("http://127.0.0.1:{port}/audit/history"))
            .header("X-Janus-Token", &token)
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|_| "Não foi possível consultar o histórico auditável.")?
            .json()
            .map_err(|_| "Histórico auditável inválido.")?;
        Ok(value)
    })
    .await
    .map_err(|_| "Falha ao consultar histórico auditável".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_descriptor_is_valid_and_rejects_extra_permissions() {
        let d = validate_descriptor(BUNDLED_DESCRIPTOR).unwrap();
        assert_eq!(d.id, "janus-ai");
        assert_eq!(d.kind, "agent.geospatial");

        let mut bad: serde_json::Value = serde_json::from_slice(BUNDLED_DESCRIPTOR).unwrap();
        bad["permissions"] = serde_json::json!(["agent.geospatial", "shell.exec"]);
        assert!(validate_descriptor(&serde_json::to_vec(&bad).unwrap()).is_err());
    }

    #[test]
    fn config_sanitization_enforces_bounds_and_profiles() {
        let cfg = sanitize_config(JanusAiConfig {
            permission_profile: "read_only".into(),
            python_path: "  /usr/bin/python3  ".into(),
            qgis_path: "".into(),
            timeout_seconds: 999,
            auto_start_sidecar: false,
        })
        .unwrap();
        assert_eq!(cfg.python_path, "/usr/bin/python3");
        assert_eq!(cfg.timeout_seconds, 300);

        let invalid = JanusAiConfig {
            permission_profile: "admin_all".into(),
            ..Default::default()
        };
        assert!(sanitize_config(invalid).is_err());
    }

    #[test]
    fn python_version_check_requires_3_11_or_newer() {
        assert!(is_python_311_or_newer("3.11.0"));
        assert!(is_python_311_or_newer("3.12.16"));
        assert!(is_python_311_or_newer("4.0.0"));
        assert!(!is_python_311_or_newer("3.10.12"));
        assert!(!is_python_311_or_newer("3.9.18"));
    }

    #[test]
    fn session_tokens_are_unique_256bit_hex() {
        let t1 = generate_session_token();
        let t2 = generate_session_token();
        assert_eq!(t1.len(), 64);
        assert_eq!(t2.len(), 64);
        assert_ne!(t1, t2);
        assert!(t1.bytes().all(|b| b.is_ascii_hexdigit()));
    }
}
