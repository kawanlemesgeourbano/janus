export const PLUGIN_ID='menu-circular';
export const PLUGIN_URL='https://raw.githubusercontent.com/kawanlemesgeourbano/janus/main/plugins/menu-circular/menu-circular.janus-plugin.json';
export const ACTIONS=['divergences','parameters','plugins','agent','settings'];
export const MODULE_KINDS=['interface.theme','workspace.panel'];

const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const keys=(v,allowed)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k));
const hexColor=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);

export function parsePlugin(value){
 if(!keys(value,['schema','id','kind','name','description','permissions','palette','slots']))throw Error('Descrição de plugin inválida.');
 if(!value||value.schema!==1||value.id!==PLUGIN_ID||value.kind!=='layout.radial'||!text(value.name,64)||!text(value.description,300)||JSON.stringify(value.permissions)!==JSON.stringify(['interface.layout']))throw Error('Plugin incompatível com esta interface.');
 if(!keys(value.palette,['paper','hub','ink','accent'])||['paper','hub','ink','accent'].some(key=>!hexColor(value.palette[key])))throw Error('Cores inválidas no plugin.');
 if(!Array.isArray(value.slots)||value.slots.length!==5||value.slots.some(s=>!keys(s,['action','label','detail','icon']))||new Set(value.slots.map(s=>s.action)).size!==5||value.slots.some(s=>!ACTIONS.includes(s.action)||!text(s.label,40)||!text(s.detail,64)||!['warning','parameters','plugins','agent','settings'].includes(s.icon)))throw Error('Menu de plugin inválido.');
 return value;
}

export async function verifyPlugin(envelope,publicHex){
 if(!envelope||typeof envelope.payload!=='string'||envelope.payload.length>32768||!/^(?:[a-f0-9]{2})+$/i.test(envelope.payload)||!/^[a-f0-9]{128}$/i.test(envelope.signature))throw Error('Pacote de plugin inválido.');
 const decode=hex=>Uint8Array.from(hex.match(/../g),byte=>parseInt(byte,16));
 const key=await crypto.subtle.importKey('raw',decode(publicHex.trim()),'Ed25519',false,['verify']);
 const payload=decode(envelope.payload);
 if(!await crypto.subtle.verify('Ed25519',key,decode(envelope.signature),payload))throw Error('Assinatura do plugin inválida.');
 return parsePlugin(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(payload)));
}

const VALID_MODULE_ID=/^[a-z0-9][a-z0-9-_]{1,47}$/;
const VALID_SECTORS=['producao','controle-qualidade','atendimento-externo','gerencia'];

/**
 * Validates a modular Janus extension manifest (`interface.theme` or `workspace.panel`).
 * Modular plugins are strictly declarative (zero arbitrary code execution).
 */
export function parseModulePlugin(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Manifesto de módulo inválido.');
 if(value.schema!==1||typeof value.id!=='string'||!VALID_MODULE_ID.test(value.id)||['menu-circular','fontes','janus-ai'].includes(value.id)){
  throw Error('Identificador de plugin inválido (use letras minúsculas, números ou hífen).');
 }
 if(!MODULE_KINDS.includes(value.kind))throw Error('Tipo de módulo não suportado. Use interface.theme ou workspace.panel.');
 if(!text(value.name,64)||!text(value.description,300))throw Error('Nome ou descrição do plugin inválidos.');
 if(value.version!==undefined&&!text(value.version,24))throw Error('Versão do plugin inválida.');
 if(value.sectors!==undefined){
  if(!Array.isArray(value.sectors)||value.sectors.some(s=>!VALID_SECTORS.includes(s)))throw Error('Setores permitidos inválidos no plugin.');
 }

 if(value.kind==='interface.theme'){
  if(!keys(value,['schema','id','kind','version','name','description','permissions','sectors','tokens']))throw Error('Campos não permitidos no plugin de tema.');
  if(JSON.stringify(value.permissions)!==JSON.stringify(['interface.theme']))throw Error('Permissões inválidas para plugin de tema.');
  const allowedTokens=['accent','accentHover','accentSoft','surfaceCard','surfaceHeader','inkPrimary','inkSecondary'];
  if(!keys(value.tokens,allowedTokens)||Object.keys(value.tokens).length===0)throw Error('Tokens de tema ausentes ou não permitidos.');
  for(const color of Object.values(value.tokens)){if(!hexColor(color))throw Error('Cores do tema devem estar em formato hexadecimal (#RRGGBB).');}
  return value;
 }

 // workspace.panel
 if(!keys(value,['schema','id','kind','version','name','description','permissions','sectors','tabLabel','items']))throw Error('Campos não permitidos no plugin de painel.');
 if(JSON.stringify(value.permissions)!==JSON.stringify(['workspace.panel']))throw Error('Permissões inválidas para plugin de painel.');
 if(!text(value.tabLabel,24))throw Error('Rótulo da aba inválido.');
 if(!Array.isArray(value.items)||value.items.length===0||value.items.length>100)throw Error('O painel precisa ter entre 1 e 100 itens.');
 for(const item of value.items){
  if(!keys(item,['title','text','action'])||!text(item.title,80)||!text(item.text,2000)||(item.action!==undefined&&!['copy','note'].includes(item.action))){
   throw Error('Item inválido no plugin de painel.');
  }
 }
 return value;
}
