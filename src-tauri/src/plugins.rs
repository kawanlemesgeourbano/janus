use ed25519_dalek::{Signature,VerifyingKey};
use serde::{Deserialize,Serialize};
use std::{fs,io::Read,path::PathBuf,sync::Mutex,time::Duration};
use tauri::Manager;
use crate::updates::{atomic,normal_file};
const ID:&str="menu-circular";
const URL:&str="https://raw.githubusercontent.com/kawanlemesgeourbano/janus/main/plugins/menu-circular/menu-circular.janus-plugin.json";
#[derive(Default)]pub struct Plugins(pub Mutex<()>);
#[derive(Clone,Serialize,Deserialize)]#[serde(deny_unknown_fields)]pub struct Palette{paper:String,hub:String,ink:String,accent:String}
#[derive(Clone,Serialize,Deserialize)]#[serde(deny_unknown_fields)]pub struct Slot{action:String,label:String,detail:String,icon:String}
#[derive(Clone,Serialize,Deserialize)]#[serde(deny_unknown_fields)]pub struct Layout{schema:u32,id:String,kind:String,name:String,description:String,permissions:Vec<String>,palette:Palette,slots:Vec<Slot>}
#[derive(Deserialize)]#[serde(deny_unknown_fields)]struct Envelope{payload:String,signature:String}
#[derive(Serialize)]pub struct Status{installed:bool,enabled:bool,layout:Option<Layout>,message:String}
#[derive(Default,Serialize,Deserialize)]struct State{enabled:bool}
fn validate(layout:Layout)->Result<Layout,String>{
    let text=|s:&str,max|!s.trim().is_empty()&&s.chars().count()<=max;
    let color=|s:&str|s.len()==7&&s.starts_with('#')&&s[1..].bytes().all(|c|c.is_ascii_hexdigit());
    let actions=["divergences","parameters","plugins","agent","settings"];
    if layout.schema!=1||layout.id!=ID||layout.kind!="layout.radial"||layout.permissions!=["interface.layout"]||!text(&layout.name,64)||!text(&layout.description,300)
        || [&layout.palette.paper,&layout.palette.hub,&layout.palette.ink,&layout.palette.accent].iter().any(|s|!color(s))
        || layout.slots.len()!=5||actions.iter().any(|action|layout.slots.iter().filter(|s|s.action==*action).count()!=1)
        || layout.slots.iter().any(|s|!text(&s.label,40)||!text(&s.detail,64)||!["warning","parameters","plugins","agent","settings"].contains(&s.icon.as_str())){return Err("Plugin incompatível com esta interface".into());}
    Ok(layout)
}
fn verify_with_key(bytes:&[u8],key:&[u8;32])->Result<Layout,String>{
    if bytes.len()>40000{return Err("Pacote de plugin muito grande".into());}
    let envelope:Envelope=serde_json::from_slice(bytes).map_err(|_|"Pacote de plugin inválido")?;
    if envelope.payload.len()>32768||envelope.signature.len()!=128{return Err("Pacote de plugin inválido".into());}
    let payload=hex::decode(envelope.payload).map_err(|_|"Pacote inválido")?;
    let signature=Signature::from_slice(&hex::decode(envelope.signature).map_err(|_|"Assinatura inválida")?).map_err(|_|"Assinatura inválida")?;
    VerifyingKey::from_bytes(key).map_err(|_|"Chave inválida")?.verify_strict(&payload,&signature).map_err(|_|"Assinatura do plugin inválida")?;
    validate(serde_json::from_slice(&payload).map_err(|_|"Descrição do plugin inválida")?)
}
fn verify(bytes:&[u8])->Result<Layout,String>{let key=hex::decode(include_str!("../updater-public-key.hex").trim()).map_err(|_|"Chave inválida")?.try_into().map_err(|_|"Chave inválida")?;verify_with_key(bytes,&key)}
#[derive(Serialize,Deserialize)]#[serde(deny_unknown_fields)]struct LocalPackage{local:bool,layout:Layout}
fn read_package(bytes:&[u8])->Result<Layout,String>{
 if bytes.len()>40000{return Err("Pacote muito grande".into());}
 if let Ok(package)=serde_json::from_slice::<LocalPackage>(bytes){if package.local{return validate(package.layout);}}
 verify(bytes)
}
#[tauri::command]pub fn plugin_import(plugins:tauri::State<Plugins>,content:String)->Result<Status,String>{
 let _guard=plugins.0.try_lock().map_err(|_|"Aguarde a operação terminar")?;
 if content.len()>40000{return Err("Pacote muito grande".into());}
 let package=prepare_local(&content)?;
 let dir=directory()?;atomic(&dir.join("menu-circular.json"),&package)?;atomic(&dir.join("state.json"),br#"{"enabled":true}"#)?;read_status()
}
fn prepare_local(content:&str)->Result<Vec<u8>,String>{
 if content.len()>40000{return Err("Pacote muito grande".into());}
 let bytes=content.as_bytes();
 let result=if let Ok(layout)=verify(bytes){serde_json::to_vec(&LocalPackage{local:true,layout})}
 else{let layout=validate(serde_json::from_str(bytes_to_text(bytes)?).map_err(|_|"Use um JSON de layout compatível com o Janus")?)?;serde_json::to_vec(&LocalPackage{local:true,layout})}.map_err(|e|e.to_string())?;
 Ok(result)
}
fn bytes_to_text(bytes:&[u8])->Result<&str,String>{std::str::from_utf8(bytes).map_err(|_|"Use um arquivo JSON UTF-8".into())}
pub(crate) fn directory()->Result<PathBuf,String>{crate::storage::plugins_dir()}
#[derive(Clone,Serialize,Deserialize)]pub struct StoredModule{pub id:String,pub enabled:bool,pub manifest:serde_json::Value}
fn valid_module_id(id:&str)->bool{!id.is_empty()&&id.len()<=48&&id.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b==b'-'||b==b'_')}
#[tauri::command]pub fn plugin_modules_list()->Result<Vec<StoredModule>,String>{
    let dir=crate::storage::modules_dir()?;let mut items=Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e|e.to_string())?.flatten(){
        let path=entry.path();if normal_file(&path).is_err()||path.extension().and_then(|s|s.to_str())!=Some("json"){continue;}
        if fs::metadata(&path).map(|m|m.len()).unwrap_or(99999)>40000{continue;}
        if let Ok(bytes)=fs::read(&path){if let Ok(item)=serde_json::from_slice::<StoredModule>(&bytes){if valid_module_id(&item.id){items.push(item);}}}
    }
    items.sort_by(|a,b|a.id.cmp(&b.id));Ok(items)
}
#[tauri::command]pub fn plugin_module_save(plugins:tauri::State<Plugins>,id:String,enabled:bool,manifest:serde_json::Value)->Result<Vec<StoredModule>,String>{
    let _guard=plugins.0.try_lock().map_err(|_|"Aguarde a operação terminar")?;
    if !valid_module_id(&id){return Err("Identificador de plugin inválido".into());}
    let bytes=serde_json::to_vec(&StoredModule{id:id.clone(),enabled,manifest}).map_err(|e|e.to_string())?;
    if bytes.len()>40000{return Err("Módulo de plugin excede 40 KB".into());}
    atomic(&crate::storage::modules_dir()?.join(format!("{id}.json")),&bytes)?;plugin_modules_list()
}
#[tauri::command]pub fn plugin_module_toggle(plugins:tauri::State<Plugins>,id:String,enabled:bool)->Result<Vec<StoredModule>,String>{
    let _guard=plugins.0.try_lock().map_err(|_|"Aguarde a operação terminar")?;
    if !valid_module_id(&id){return Err("Identificador de plugin inválido".into());}
    let path=crate::storage::modules_dir()?.join(format!("{id}.json"));normal_file(&path)?;
    let mut item:StoredModule=serde_json::from_slice(&fs::read(&path).map_err(|_|"Plugin não encontrado")?).map_err(|_|"Plugin inválido")?;
    item.enabled=enabled;atomic(&path,&serde_json::to_vec(&item).map_err(|e|e.to_string())?)?;plugin_modules_list()
}
#[tauri::command]pub fn plugin_module_remove(plugins:tauri::State<Plugins>,id:String)->Result<Vec<StoredModule>,String>{
    let _guard=plugins.0.try_lock().map_err(|_|"Aguarde a operação terminar")?;
    if !valid_module_id(&id){return Err("Identificador de plugin inválido".into());}
    let path=crate::storage::modules_dir()?.join(format!("{id}.json"));normal_file(&path)?;
    if path.exists(){fs::remove_file(&path).map_err(|_|"Não foi possível remover o plugin")?;}plugin_modules_list()
}
fn read_status()->Result<Status,String>{
    let dir=directory()?;let file=dir.join("menu-circular.json");normal_file(&file)?;normal_file(&dir.join("state.json"))?;
    let enabled=fs::read(dir.join("state.json")).ok().and_then(|b|serde_json::from_slice::<State>(&b).ok()).unwrap_or_default().enabled;
    if !file.exists(){return Ok(Status{installed:false,enabled:false,layout:None,message:"Disponível para baixar".into()});}
    let result=(||{if fs::metadata(&file).map_err(|e|e.to_string())?.len()>40000{return Err("Pacote muito grande".into());}read_package(&fs::read(file).map_err(|e|e.to_string())?)})();
    match result{Ok(layout)=>Ok(Status{installed:true,enabled,layout:Some(layout),message:if enabled{"Ativo"}else{"Instalado · desativado"}.into()}),Err(error)=>Ok(Status{installed:true,enabled:false,layout:None,message:error})}
}
#[tauri::command]pub fn plugin_status()->Result<Status,String>{read_status()}
#[tauri::command]pub async fn plugin_install(app:tauri::AppHandle)->Result<Status,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let plugins=app.state::<Plugins>();let _guard=plugins.0.try_lock().map_err(|_|"Aguarde a operação terminar")?;
        let client=reqwest::blocking::Client::builder().https_only(true).user_agent("Janus-plugins").connect_timeout(Duration::from_secs(12)).timeout(Duration::from_secs(60)).redirect(reqwest::redirect::Policy::limited(5)).build().map_err(|_|"Rede indisponível")?;
        let response=client.get(URL).send().and_then(|r|r.error_for_status()).map_err(|_|"Não foi possível baixar o plugin do GitHub")?;
        let mut bytes=Vec::new();response.take(40001).read_to_end(&mut bytes).map_err(|_|"Download interrompido")?;verify(&bytes)?;
        let dir=directory()?;atomic(&dir.join("menu-circular.json"),&bytes)?;atomic(&dir.join("state.json"),br#"{"enabled":false}"#)?;read_status()
    }).await.map_err(|_|"Não foi possível instalar o plugin".to_string())?
}
#[tauri::command]pub fn plugin_toggle(plugins:tauri::State<Plugins>,enabled:bool)->Result<Status,String>{
    let _guard=plugins.0.try_lock().map_err(|_|"Aguarde a operação terminar")?;let status=read_status()?;
    if enabled&&(!status.installed||status.layout.is_none()){return Err("Baixe um plugin válido antes de ativar".into());}
    atomic(&directory()?.join("state.json"),&serde_json::to_vec(&State{enabled}).map_err(|e|e.to_string())?)?;read_status()
}
#[tauri::command]pub fn plugin_remove(plugins:tauri::State<Plugins>)->Result<Status,String>{
    let _guard=plugins.0.try_lock().map_err(|_|"Aguarde a operação terminar")?;let dir=directory()?;let file=dir.join("menu-circular.json");normal_file(&file)?;
    atomic(&dir.join("state.json"),br#"{"enabled":false}"#)?;if file.exists(){fs::remove_file(file).map_err(|_|"Não foi possível remover o plugin")?;}read_status()
}
#[cfg(test)]mod tests{
    use super::*;use ed25519_dalek::{SigningKey,Signer};
    #[test]fn manual_layout_is_validated_without_weakening_download_signatures(){
        let source=include_str!("../../plugins/menu-circular/plugin.json");
        assert!(verify(source.as_bytes()).is_err());
        let stored=prepare_local(source).unwrap();assert!(read_package(&stored).is_ok());
        let mut invalid:serde_json::Value=serde_json::from_str(source).unwrap();invalid["permissions"]=serde_json::json!(["files.write"]);
        assert!(prepare_local(&invalid.to_string()).is_err());assert!(prepare_local(&"x".repeat(40001)).is_err());
    }
    #[test]fn layout_requires_signature_and_only_interface_permission(){
        let key=SigningKey::from_bytes(&[8;32]);let payload=include_bytes!("../../plugins/menu-circular/plugin.json");
        let wrap=|data:&[u8]|serde_json::to_vec(&serde_json::json!({"payload":hex::encode(data),"signature":hex::encode(key.sign(data).to_bytes())})).unwrap();
        assert!(verify_with_key(&wrap(payload),&key.verifying_key().to_bytes()).is_ok());assert!(verify(&wrap(payload)).is_err());
        let mut unsafe_layout:serde_json::Value=serde_json::from_slice(payload).unwrap();unsafe_layout["permissions"]=serde_json::json!(["project.write"]);
        assert!(verify_with_key(&wrap(&serde_json::to_vec(&unsafe_layout).unwrap()),&key.verifying_key().to_bytes()).is_err());
    }
}
