let token=sessionStorage.getItem("nexcode-token")||"",history=[],busy=false,pendingImages=[];let voiceModeActive=false,voiceRecognition=null,voiceSpeaking=false,voiceTurnPending=false,voiceRestartTimer=null;const $=x=>document.getElementById(x);async function api(p,m="GET",d){let r=await fetch("/api"+p,{method:m,headers:{"content-type":"application/json",authorization:"Bearer "+token},body:d?JSON.stringify(d):undefined}),j=await r.json();if(!r.ok)throw Error(j.error||"HTTP "+r.status);return j}
$("connect").onclick=async()=>{try{let r=await fetch("/api/pair",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({code:$("code").value})}),j=await r.json();if(!r.ok)throw Error(j.error);token=j.token;sessionStorage.setItem("nexcode-token",token);boot()}catch(e){$("err").textContent=e.message}};
async function boot(){try{let s=await api("/status");$("pair").classList.add("hide");$("app").classList.remove("hide");$("workspace").textContent=s.workspace;$("model").value=s.model;$("auto").checked=s.autonomy;let c=await api("/config");if(window.initCreative)await window.initCreative(c);$("base").value=c.baseUrl;$("key").value=c.apiKey;$("provider").value=c.provider||"openai-compatible";await loadModels();await loadLocalAssets();await loadBookmarks();await loadKnowledge();await loadMcp()}catch(e){$("pair").classList.remove("hide");$("app").classList.add("hide");console.error(e)}}if(token)boot();
document.querySelectorAll("[data-tab]").forEach(b=>b.onclick=()=>{document.querySelectorAll("[data-tab]").forEach(x=>x.classList.remove("sel"));b.classList.add("sel");document.querySelectorAll(".tab").forEach(x=>x.classList.add("hide"));$(b.dataset.tab).classList.remove("hide");if(b.dataset.tab==="memory")loadMemory();if(b.dataset.tab==="skills")loadSkills();if(b.dataset.tab==="knowledge")loadKnowledge();if(b.dataset.tab==="mcp")loadMcp();if(b.dataset.tab==="settings"){loadModels();loadLocalAssets()}});
const teamCatalog={"programming":[["architect","Arquiteto de Software","Arquitetura, requisitos, módulos e decisões técnicas."],["frontend","Especialista Front-end","UI, UX, acessibilidade, responsividade e componentes."],["backend","Especialista Back-end","APIs, serviços, banco de dados e integrações."],["fullstack","Engenheiro Full-stack","Integração ponta a ponta e contratos entre camadas."],["qa","QA e Testes","Testes, reprodução de bugs e prevenção de regressões."],["devops","DevOps e Infraestrutura","Docker, CI/CD, deploy e observabilidade."]],"cybersecurity":[["lead","Líder de Segurança","Escopo autorizado, riscos e coordenação."],["appsec","Application Security","Autenticação, autorização, sessões e APIs."],["pentest","Pentest Web Autorizado","Testes não destrutivos dentro do escopo autorizado."],["cloud","Cloud e Infra Security","Containers, nuvem, rede e gestão de secrets."],["codeaudit","Auditoria de Código","Padrões inseguros, dependências e falhas de lógica."],["blue","Blue Team e Resposta","Hardening, logs, detecção e resposta a incidentes."]]};
function renderAgentTeams(){for(const [team,items] of Object.entries(teamCatalog)){const host=$(team+"-members");if(!host)continue;host.innerHTML="";for(const item of items){const row=document.createElement("div");row.className="agent-member";const name=document.createElement("b");name.textContent=item[1];const desc=document.createElement("small");desc.textContent=item[2];row.append(name,desc);host.append(row)}}}
renderAgentTeams();
function selectedAgentTeams(){return ["programming","cybersecurity"].filter(team=>$("team-"+team)?.checked)}

function msg(role,t){let d=document.createElement("div");d.className="msg "+role;d.textContent=t;$("messages").append(d);$("messages").scrollTop=$("messages").scrollHeight;return d}
function showImagePreviews(container,files){if(!files.length)return;const wrap=document.createElement("div");wrap.className="message-images";for(const file of files){const img=document.createElement("img");img.alt=file.name;img.src=URL.createObjectURL(file);wrap.append(img)}container.append(wrap)}
function terminalEvent(data){const panel=$("terminal-output");panel.classList.remove("hide");if(data.kind==="command"){const h=document.createElement("div");h.className="term-command";h.textContent="$ "+data.command+"\n"+data.cwd;panel.append(h)}else if(data.kind==="stdout"||data.kind==="stderr"){const o=document.createElement("pre");o.className=data.kind==="stderr"?"term-stderr":"term-stdout";o.textContent=data.text;panel.append(o)}else if(data.kind==="exit"){const x=document.createElement("div");x.className="term-exit";x.textContent="Processo finalizado — código "+data.code;panel.append(x)}panel.scrollTop=panel.scrollHeight}
function readImage(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve({name:file.name,mime:file.type,data:String(reader.result).split(",")[1]});reader.onerror=()=>reject(Error("Não foi possível ler "+file.name));reader.readAsDataURL(file)})}
async function send(t){if((!t.trim()&&!pendingImages.length)||busy)return;busy=true;$("send").disabled=true;$("attach").disabled=true;$("chat").classList.add("has-messages");$("welcome").classList.add("hide");const files=[...pendingImages];const user=msg("user",t||"Analise estas imagens de referência.");showImagePreviews(user,files);$("prompt").value="";$("terminal-output").innerHTML="";$("terminal-output").classList.add("hide");$("generated-files").innerHTML="";$("generated-files").classList.add("hide");$("image-preview").innerHTML="";pendingImages=[];const answer=msg("assistant","");answer.classList.add("streaming");let started=Date.now(),statusText="Conectando ao modelo…";$("activity").textContent=statusText;const timer=setInterval(()=>{const seconds=Math.floor((Date.now()-started)/1000);$("activity").textContent=statusText+" · "+seconds+"s"},1000);if(voiceModeActive){voiceTurnPending=true;if(voiceRecognition){try{voiceRecognition.stop()}catch{}}}try{const attachments=await Promise.all(files.map(readImage));const r=await fetch("/api/chat",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+token},body:JSON.stringify({message:t,history,attachments,teams:selectedAgentTeams()})});if(!r.ok)throw Error((await r.text())||"HTTP "+r.status);const reader=r.body.getReader(),decoder=new TextDecoder();let buffer="",final="",streamed="";while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});let blocks=buffer.split(/\r?\n\r?\n/);buffer=blocks.pop();for(const block of blocks){const event=block.match(/^event: (.+)$/m)?.[1],raw=block.match(/^data: (.+)$/m)?.[1];if(!event||!raw)continue;const data=JSON.parse(raw);if(event==="terminal")terminalEvent(data);if(event==="tool_result"&&data.result?.created)showGeneratedFile(data.result.created,data.result.format||"Arquivo");if(event==="status"){statusText=data.message||"Executando…";$("activity").textContent=statusText;}if(event==="team_agent"){$("team-status").textContent=data.name+ (data.state==="running"?" · trabalhando…":data.state==="success"?" · concluído":" · falhou: "+(data.error||"erro"))}if(event==="delta"){streamed+=data.text||"";answer.textContent=streamed;$("messages").scrollTop=$("messages").scrollHeight}if(event==="assistant"){final=data.answer||"";answer.textContent=final}if(event==="error")throw Error(data.message)}}if(!final&&!streamed)answer.textContent="A execução terminou sem resposta textual.";history.push({role:"user",content:t||"Analise estas imagens de referência."},{role:"assistant",content:final||streamed||answer.textContent})}catch(e){answer.textContent="Erro: "+e.message}finally{clearInterval(timer);answer.classList.remove("streaming");busy=false;$("send").disabled=false;$("attach").disabled=false;$("activity").textContent="Pronto";$("messages").scrollTop=$("messages").scrollHeight;addMessageActions(answer,t);if(voiceModeActive){voiceTurnPending=false;if(answer.textContent&&!answer.textContent.startsWith("Erro:"))speakVoiceResponse(answer.textContent);else startVoiceRecognition()}}}

/* Voice mode: native browser speech recognition + local browser speech synthesis.
   The speech provider can be replaced later without changing chat transport. */
function voiceStatus(message){
  const node=$("voice-status");
  if(node)node.textContent=message||"";
}
function updateVoiceButton(){
  const button=$("voice-toggle");
  if(!button)return;
  button.classList.toggle("active",voiceModeActive);
  button.setAttribute("aria-pressed",voiceModeActive?"true":"false");
  button.title=voiceModeActive?"Desativar modo de voz":"Ativar modo de voz";
  button.setAttribute("aria-label",button.title);
  button.textContent=voiceModeActive?"■":"🎙";
}
function stopVoiceRecognition(){
  if(voiceRestartTimer){clearTimeout(voiceRestartTimer);voiceRestartTimer=null}
  if(voiceRecognition){const current=voiceRecognition;voiceRecognition=null;try{current.abort()}catch{}}
}
function startVoiceRecognition(){
  if(!voiceModeActive||busy||voiceSpeaking||voiceTurnPending)return;
  const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!SpeechRecognition){
    voiceStatus("A resposta falada está ativa, mas este navegador não oferece reconhecimento de fala. No Firefox, a entrada por microfone depende do provedor de voz que será conectado depois; para testar a entrada nativa, use Chromium/Chrome.");
    return;
  }
  stopVoiceRecognition();
  const recognition=new SpeechRecognition();
  voiceRecognition=recognition;
  recognition.lang="pt-BR";
  recognition.continuous=true;
  recognition.interimResults=true;
  recognition.maxAlternatives=1;
  recognition.onstart=()=>voiceStatus("Ouvindo… fale normalmente. Toque no microfone para encerrar.");
  recognition.onresult=(event)=>{
    let finalText="",interimText="";
    for(let i=event.resultIndex;i<event.results.length;i++){
      const text=event.results[i][0]&&event.results[i][0].transcript||"";
      if(event.results[i].isFinal)finalText+=text+" ";
      else interimText+=text;
    }
    if(interimText)voiceStatus("Ouvindo: "+interimText);
    if(finalText.trim()){
      voiceTurnPending=true;
      voiceStatus("Entendi. Enviando sua mensagem…");
      try{recognition.stop()}catch{}
      send(finalText.trim());
    }
  };
  recognition.onerror=(event)=>{
    if(event.error==="not-allowed"||event.error==="service-not-allowed"){
      voiceModeActive=false;voiceTurnPending=false;updateVoiceButton();
      voiceStatus("Permissão de microfone negada. Libere o microfone nas permissões do navegador e tente novamente.");
    }else if(event.error!=="aborted"&&event.error!=="no-speech"){
      voiceStatus("O reconhecimento de voz encontrou um problema: "+event.error+".");
    }
  };
  recognition.onend=()=>{
    if(voiceRecognition===recognition)voiceRecognition=null;
    if(voiceModeActive&&!voiceTurnPending&&!voiceSpeaking&&!busy){
      voiceRestartTimer=setTimeout(startVoiceRecognition,450);
    }
  };
  try{recognition.start()}catch(error){
    voiceRecognition=null;
    voiceStatus("Não foi possível iniciar o microfone: "+error.message);
  }
}
function speakVoiceResponse(text){
  if(!voiceModeActive)return;
  if(!("speechSynthesis" in window)||!("SpeechSynthesisUtterance" in window)){
    voiceStatus("A síntese de voz não está disponível neste navegador.");
    return;
  }
  const clean=String(text||"").trim();
  if(!clean){startVoiceRecognition();return}
  stopVoiceRecognition();
  window.speechSynthesis.cancel();
  const utterance=new SpeechSynthesisUtterance(clean);
  utterance.lang="pt-BR";
  utterance.rate=1;
  utterance.pitch=1.04;
  utterance.volume=1;
  const voices=window.speechSynthesis.getVoices();
  const portuguese=voices.filter(v=>/^pt(-|_)?br/i.test(v.lang)||/portugu[eê]s.*brasil/i.test(v.name));
  const feminine=portuguese.find(v=>/(female|femin|luciana|maria|camila|francisca|helena|vitoria|vitória)/i.test(v.name));
  if(feminine||portuguese[0])utterance.voice=feminine||portuguese[0];
  utterance.onstart=()=>{voiceSpeaking=true;voiceStatus("Nexo está falando…")};
  utterance.onend=()=>{voiceSpeaking=false;if(voiceModeActive){voiceStatus("Resposta concluída. Ouvindo novamente…");startVoiceRecognition()}};
  utterance.onerror=()=>{voiceSpeaking=false;if(voiceModeActive){voiceStatus("Não foi possível reproduzir a resposta neste dispositivo.");startVoiceRecognition()}};
  window.speechSynthesis.speak(utterance);
}
function toggleVoiceMode(){
  if(voiceModeActive){
    voiceModeActive=false;voiceTurnPending=false;voiceSpeaking=false;
    stopVoiceRecognition();
    if("speechSynthesis" in window)window.speechSynthesis.cancel();
    document.body.classList.remove("voice-mode-active");
    updateVoiceButton();
    voiceStatus("Modo de voz desativado.");
    return;
  }
  voiceModeActive=true;
  document.body.classList.add("voice-mode-active");
  updateVoiceButton();
  if(!("speechSynthesis" in window)){
    voiceStatus("Este navegador não oferece reprodução de voz. O modo de voz não pode ser iniciado.");
    voiceModeActive=false;updateVoiceButton();return;
  }
  const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!SpeechRecognition){
    voiceStatus("Modo de voz ativado para respostas faladas. A entrada por microfone não é suportada pelo navegador atual; o adaptador para o seu modelo de voz será ligado depois.");
    return;
  }
  startVoiceRecognition();
}
$("voice-toggle").addEventListener("click",toggleVoiceMode);
window.addEventListener("beforeunload",()=>{
  stopVoiceRecognition();
  if("speechSynthesis" in window)window.speechSynthesis.cancel();
});

for(const id of ["team-programming","team-cybersecurity"])$(id).onchange=()=>{$("team-status").textContent="Equipes selecionadas: "+(selectedAgentTeams().join(" + ")||"nenhuma")};
$("send").onclick=()=>send($("prompt").value);$("prompt").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send($("prompt").value)}};document.querySelectorAll("[data-prompt]").forEach(b=>b.onclick=()=>send(b.dataset.prompt));
$("attach").onclick=()=>$("images").click();$("images").onchange=()=>{for(const file of [...$("images").files]){if(!file.type.startsWith("image/"))continue;if(file.size>8*1024*1024){$("upload-status").textContent=file.name+" excede 8 MB.";continue}if(pendingImages.length>=6)break;if(!pendingImages.some(x=>x.name===file.name&&x.size===file.size))pendingImages.push(file)}$("images").value="";renderPending()};
function renderPending(){$("image-preview").innerHTML="";for(const file of pendingImages){const img=document.createElement("img");img.src=URL.createObjectURL(file);img.alt=file.name;const item=document.createElement("div");item.className="preview-item";item.append(img);const remove=document.createElement("button");remove.type="button";remove.textContent="×";remove.title="Remover imagem";remove.onclick=()=>{pendingImages=pendingImages.filter(x=>x!==file);renderPending()};item.append(remove);$("image-preview").append(item)}$("upload-status").textContent=pendingImages.length?pendingImages.length+" imagem(ns) pronta(s) para usar como referência.":"Selecione até 6 imagens (8 MB cada)."}
async function downloadGeneratedFile(path){const response=await fetch("/api/download?path="+encodeURIComponent(path),{headers:{authorization:"Bearer "+token}});if(!response.ok)throw Error("Download indisponível: "+response.status);const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=path.split(/[\\/]/).pop();document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
function showGeneratedFile(path,format){const list=$("generated-files");list.classList.remove("hide");const row=document.createElement("div");row.className="generated-file";const label=document.createElement("span");label.textContent=format+" · "+path;const button=document.createElement("button");button.type="button";button.textContent="Baixar";button.onclick=()=>downloadGeneratedFile(path).catch(e=>{$("activity").textContent=e.message});row.append(label,button);list.append(row)}
$("new").onclick=()=>{history=[];pendingImages=[];$("messages").innerHTML="";$("terminal-output").innerHTML="";$("terminal-output").classList.add("hide");$("generated-files").innerHTML="";$("generated-files").classList.add("hide");$("image-preview").innerHTML="";$("upload-status").textContent="";$("activity").textContent="Nova conversa iniciada";$("chat").classList.remove("has-messages");$("welcome").classList.remove("hide");$("prompt").focus()};
$("save").onclick=async()=>{try{await api("/config","POST",{provider:$("provider").value,baseUrl:$("base").value,model:$("model").value,apiKey:$("key").value,autonomy:$("auto").checked});$("saved").textContent="Salvo localmente."}catch(e){$("saved").textContent=e.message}};
function formatBytes(value){if(!Number.isFinite(Number(value))||Number(value)<0)return"Tamanho desconhecido";let n=Number(value),unit=0;const units=["B","KB","MB","GB","TB"];while(n>=1024&&unit<units.length-1){n/=1024;unit++}return n.toFixed(unit?1:0)+" "+units[unit]}
async function loadModels(){try{const d=await api("/models");$("model-list").innerHTML="";d.models.forEach(m=>{const row=document.createElement("div");row.className="card model-row";const title=document.createElement("strong");title.textContent=m.name+" — "+m.model;const detail=document.createElement("small");detail.textContent=m.baseUrl+(d.activeModelId===m.id?" · ATIVO":"");const activate=document.createElement("button");activate.textContent=d.activeModelId===m.id?"Ativo":"Usar";activate.disabled=d.activeModelId===m.id;activate.onclick=async()=>{await api("/models/activate","POST",{id:m.id});await loadModels()};const remove=document.createElement("button");remove.textContent="Remover perfil";remove.onclick=async()=>{await api("/models/"+encodeURIComponent(m.id),"DELETE");await loadModels()};row.append(title,detail,activate);if(m.id!=="__default__")row.append(remove);$("model-list").append(row)});await loadChatModels()}catch(e){console.error(e)}}
async function loadChatModels(){
 try{
  const [d,local]=await Promise.all([api("/models"),api("/local/models")]),select=$("chat-model-select");
  if(!select)return;
  select.innerHTML="";
  const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent="Selecione um modelo…";placeholder.disabled=true;select.append(placeholder);
  const groups={api:document.createElement("optgroup"),local:document.createElement("optgroup"),files:document.createElement("optgroup")};
  groups.api.label="APIs e provedores";groups.local.label="Modelos locais conectados";groups.files.label="Arquivos GGUF instalados";
  for(const m of d.models){
   const option=document.createElement("option");option.value="profile:"+m.id;option.textContent=(m.name||m.model)+" — "+m.model+(m.kind==="local"?" · Local":"");
   (m.kind==="local"?groups.local:groups.api).append(option);
  }
  const registered=new Set(d.models.filter(m=>m.fileName).map(m=>m.fileName));
  for(const file of local.files){
   if(registered.has(file.name))continue;
   const option=document.createElement("option");option.value="file:"+file.name;option.textContent=file.name+" · "+formatBytes(file.size);groups.files.append(option);
  }
  for(const key of ["api","local","files"])if(groups[key].children.length)select.append(groups[key]);
  const active=d.models.find(m=>m.id===d.activeModelId);
  if(active)select.value="profile:"+active.id;
  else select.value="";
  if(select.options.length===1)placeholder.textContent="Nenhum modelo — configure em Configurações";
  const chosen=select.selectedOptions[0]?.textContent||"Sem modelo";
  $("model-picker-toggle").textContent="IA · "+chosen.replace(/\s*·.*/,"").slice(0,24);
  $("chat-model-status").textContent=active?.baseUrl||(d.activeModelId==="__default__"?"API principal ativa": "Escolha um perfil ou arquivo GGUF instalado.");
 }catch(e){$("chat-model-status").textContent=e.message}
}
async function loadLocalAssets(){try{const d=await api("/local/models");$("local-assets").innerHTML="";if(!d.files.length){const empty=document.createElement("small");empty.textContent="Nenhum arquivo GGUF instalado ainda."; $("local-assets").append(empty)}for(const file of d.files){const row=document.createElement("div");row.className="card model-row";const info=document.createElement("div"),title=document.createElement("strong"),detail=document.createElement("small");title.textContent=file.name;detail.textContent=formatBytes(file.size)+(file.running?" · RUNTIME ATIVO":"")+(file.active?" · MODELO EM USO":"");info.append(title,detail);const start=document.createElement("button");start.textContent=file.active?"Em uso":"Carregar e usar";start.disabled=!!file.active;start.onclick=async()=>{start.disabled=true;start.textContent="Carregando…";$("local-model-status").textContent="Iniciando llama.cpp e carregando os pesos do modelo. Isso pode demorar conforme o tamanho do arquivo.";try{const result=await api("/local/models/start","POST",{name:file.name});$("local-model-status").textContent="Modelo carregado e ativado: "+result.baseUrl;await loadModels();await loadLocalAssets();await loadChatModels()}catch(e){$("local-model-status").textContent=e.message;start.disabled=false;start.textContent="Tentar novamente"}};const remove=document.createElement("button");remove.textContent="Excluir arquivo";remove.onclick=async()=>{if(!confirm("Excluir "+file.name+" do armazenamento local do NexCode?"))return;try{await api("/local/models/"+encodeURIComponent(file.name),"DELETE");await loadLocalAssets();await loadModels()}catch(e){$("local-model-status").textContent=e.message}};row.append(info,start,remove);$("local-assets").append(row)}}catch(e){$("local-model-status").textContent=e.message}}
$("model-picker-toggle").onclick=()=>{const panel=$("model-picker-panel"),open=panel.classList.toggle("hide")===false;$("model-picker-toggle").setAttribute("aria-expanded",String(open));if(open)loadChatModels()};
$("chat-model-select").onchange=async()=>{const value=$("chat-model-select").value;if(!value)return;const select=$("chat-model-select");select.disabled=true;$("chat-model-status").textContent="Trocando modelo ativo…";try{if(value.startsWith("file:")){const name=value.slice(5);const result=await api("/local/models/start","POST",{name});$("chat-model-status").textContent="Modelo local carregado: "+result.profile.name}else{const id=value.slice(8);await api("/models/activate","POST",{id});$("chat-model-status").textContent="Modelo alterado para "+(select.selectedOptions[0]?.textContent||id)}await loadChatModels();$("model-picker-panel").classList.add("hide");$("model-picker-toggle").setAttribute("aria-expanded","false")}catch(e){$("chat-model-status").textContent=e.message;await loadChatModels()}finally{select.disabled=false}};
document.addEventListener("click",e=>{const panel=$("model-picker-panel"),toggle=$("model-picker-toggle");if(panel&&!panel.contains(e.target)&&!toggle.contains(e.target)){panel.classList.add("hide");toggle.setAttribute("aria-expanded","false")}});
$("toggle-local-model").onclick=()=>$("local-model-form").classList.toggle("hide");
$("add-local-model").onclick=async()=>{try{await api("/models","POST",{name:$("local-name").value,baseUrl:$("local-url").value,model:$("local-id").value,apiKey:$("local-key").value,kind:"local",activate:true});$("local-model-status").textContent="Servidor local adicionado e ativado.";$("local-model-form").classList.add("hide");loadModels()}catch(e){$("local-model-status").textContent=e.message}};
$("upload-local-model").onclick=async()=>{const file=$("local-file").files?.[0];if(!file){$("local-model-status").textContent="Escolha um arquivo GGUF primeiro.";return}if(!file.name.toLowerCase().endsWith(".gguf")){$("local-model-status").textContent="O runtime integrado aceita arquivos .gguf.";return}const button=$("upload-local-model");button.disabled=true;button.textContent="Enviando…";$("local-model-status").textContent="Enviando "+file.name+" ("+formatBytes(file.size)+") para o agente local…";try{const result=await new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open("POST","/api/local/models/upload?name="+encodeURIComponent(file.name));xhr.setRequestHeader("authorization","Bearer "+token);xhr.setRequestHeader("content-type","application/octet-stream");xhr.upload.onprogress=e=>{if(e.lengthComputable)$("local-model-status").textContent="Enviando "+file.name+" · "+formatBytes(e.loaded)+" / "+formatBytes(e.total)+" ("+Math.round(e.loaded/e.total*100)+"%)"};xhr.onerror=()=>reject(Error("Falha de rede durante o envio do modelo."));xhr.onload=()=>{let data={};try{data=JSON.parse(xhr.responseText||"{}")}catch{}if(xhr.status<200||xhr.status>=300)reject(Error(data.error||"Upload HTTP "+xhr.status));else resolve(data)};xhr.send(file)});$("local-model-status").textContent="Modelo instalado: "+result.name+" ("+formatBytes(result.size)+"). Clique em Carregar e usar para iniciar a inferência.";$("local-file").value="";await loadLocalAssets();await loadChatModels()}catch(e){$("local-model-status").textContent=e.message}finally{button.disabled=false;button.textContent="Enviar modelo"}};
$("hf-search").onclick=async()=>{const button=$("hf-search");button.disabled=true;$("hf-file").disabled=true;$("hf-file").innerHTML='<option value="">Buscando arquivos...</option>';$("hf-download").disabled=true;$("local-model-status").textContent="Consultando os arquivos do repositório Hugging Face…";try{const d=await api("/local/hf/files","POST",{repo:$("hf-repo").value,token:$("hf-token").value,revision:$("hf-revision").value});$("hf-file").innerHTML="";if(!d.files.length){$("hf-file").innerHTML='<option value="">Nenhum arquivo GGUF encontrado</option>'}else{for(const file of d.files){const option=document.createElement("option");option.value=file.name;option.textContent=file.name+" · "+formatBytes(file.size);$("hf-file").append(option)}$("hf-file").disabled=false;$("hf-download").disabled=false}$("local-model-status").textContent=d.files.length+" arquivo(s) GGUF encontrado(s) em "+d.repo+"."}catch(e){$("hf-file").innerHTML='<option value="">Não foi possível listar os arquivos</option>';$("local-model-status").textContent=e.message}finally{button.disabled=false}};
$("hf-download").onclick=async()=>{const file=$("hf-file").value;if(!file){$("local-model-status").textContent="Selecione um arquivo GGUF.";return}const button=$("hf-download");button.disabled=true;button.textContent="Baixando…";$("local-model-status").textContent="Iniciando download do Hugging Face. Mantenha o NexCode aberto.";try{const response=await fetch("/api/local/hf/download",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+token},body:JSON.stringify({repo:$("hf-repo").value,revision:$("hf-revision").value,file,token:$("hf-token").value})});if(!response.ok)throw Error((await response.text())||"Falha no download");const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="",complete=null;while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const blocks=buffer.split(/\r?\n\r?\n/);buffer=blocks.pop();for(const block of blocks){const event=block.match(/^event: (.+)$/m)?.[1],raw=block.match(/^data: (.+)$/m)?.[1];if(!event||!raw)continue;const data=JSON.parse(raw);if(event==="progress")$("local-model-status").textContent="Baixando "+file+" · "+formatBytes(data.received)+(data.total?" / "+formatBytes(data.total)+" ("+data.percent+"%)":"");if(event==="complete")complete=data;if(event==="error")throw Error(data.message)}}if(!complete)throw Error("O download terminou sem confirmação do servidor.");$("local-model-status").textContent="Modelo baixado e instalado: "+complete.name+" ("+formatBytes(complete.size)+"). Agora carregue o modelo para iniciar a inferência.";await loadLocalAssets();await loadChatModels()}catch(e){$("local-model-status").textContent=e.message}finally{button.disabled=false;button.textContent="Baixar e instalar modelo"}};
async function loadMemory(){
 const m=await api("/memory"),g=$("graph"),list=$("memlist"),stats=m.stats||{};
 $("memory-autocapture").checked=m.settings?.autoCapture!==false;
 $("memory-autolearn").checked=m.settings?.autoLearn!==false;
 $("memory-stats").textContent=(stats.total??m.nodes.filter(n=>n.kind!=="category").length)+" memórias · "+(stats.preferences||0)+" preferências · "+(stats.learnings||0)+" aprendizados · "+(stats.episodes||0)+" interações";
 const leafNodes=m.nodes.filter(n=>n.kind!=="category");
 const children=new Map();
 for(const node of leafNodes){const key=node.parentId||("root-"+(node.category||"episodes"));if(!children.has(key))children.set(key,[]);children.get(key).push(node)}
 g.innerHTML="";
 const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg");
 svg.setAttribute("viewBox","0 0 1100 300");svg.setAttribute("role","img");svg.setAttribute("aria-label","Diagrama hierárquico da árvore de memória do NexCode");svg.style.width="100%";svg.style.height="100%";svg.style.display="block";
 const draw=(tag,attrs,text)=>{const item=document.createElementNS(ns,tag);for(const [key,value] of Object.entries(attrs))item.setAttribute(key,String(value));if(text!==undefined)item.textContent=text;svg.append(item);return item};
 const roots=m.nodes.filter(n=>n.kind==="category"),xs=[110,330,550,770,990],rootY=28,categoryY=132,branchY=103;
 draw("rect",{x:425,y:rootY,width:250,height:52,rx:14,fill:"#263714",stroke:"#c5f45b","stroke-width":2});
 draw("text",{x:550,y:rootY+31,"text-anchor":"middle",fill:"#efffc7","font-size":17,"font-weight":"700"}, "NEXCODE · MEMÓRIA");
 draw("path",{d:"M550 80V"+branchY+"M"+xs[0]+" "+branchY+"H"+xs[4],stroke:"#74923b","stroke-width":2,fill:"none"});
 roots.forEach((root,index)=>{
  const x=xs[index],items=children.get(root.id)||[];
  draw("path",{d:"M"+x+" "+branchY+"V"+categoryY,stroke:"#74923b","stroke-width":2});
  draw("rect",{x:x-94,y:categoryY,width:188,height:58,rx:12,fill:"#142319",stroke:"#c5f45b"});
  draw("text",{x,y:categoryY+24,"text-anchor":"middle",fill:"#c5f45b","font-size":12,"font-weight":"700"},root.label.length>23?root.label.slice(0,22)+"…":root.label);
  draw("text",{x,y:categoryY+43,"text-anchor":"middle",fill:"#dce5cf","font-size":11},items.length+" registro(s)");
  if(items.length){
   draw("path",{d:"M"+x+" "+(categoryY+58)+"V226",stroke:"#74923b","stroke-width":1.5});
   const shown=items.slice(0,5),spacing=22,start=x-((shown.length-1)*spacing)/2;
   shown.forEach((node,i)=>{const cx=start+i*spacing;draw("circle",{cx,cy:236,r:7,fill:node.pinned?"#efffc7":"#c5f45b",stroke:"#526f2d","stroke-width":1});});
   if(items.length>5)draw("text",{x,y:270,"text-anchor":"middle",fill:"#dce5cf","font-size":10},"+"+(items.length-5)+" outros");
  }
 });
 g.append(svg);
 list.innerHTML="";
 const ordered=(items=[])=>items.sort((a,b)=>(Number(b.pinned)-Number(a.pinned))||Date.parse(b.updatedAt||b.createdAt||0)-Date.parse(a.updatedAt||a.createdAt||0));
 function appendNode(node,parent,depth){
  const card=document.createElement("article");card.className="card memory-entry";card.style.marginLeft=Math.min(depth*14,56)+"px";
  const header=document.createElement("div");header.className="memory-entry-header";
  const title=document.createElement("strong");title.textContent=(node.pinned?"★ ":"")+node.label;
  const badge=document.createElement("small");badge.className="memory-kind";badge.textContent=node.kind==="episode"?"Histórico":node.kind==="preference"?"Preferência":node.kind==="lesson"?"Aprendizado":node.kind==="project"?"Projeto":"Memória";
  header.append(title,badge);
  const detail=document.createElement("p");detail.textContent=node.detail||"";
  const meta=document.createElement("small");meta.className="memory-meta";meta.textContent="Confiança "+Math.round((Number(node.confidence)||0)*100)+"% · "+new Date(node.updatedAt||node.createdAt||Date.now()).toLocaleString("pt-BR");
  const actions=document.createElement("div");actions.className="memory-actions";
  const pin=document.createElement("button");pin.type="button";pin.className="secondary";pin.textContent=node.pinned?"Desafixar":"Fixar";
  pin.onclick=async()=>{try{await api("/memory/"+encodeURIComponent(node.id),"PATCH",{pinned:!node.pinned});await loadMemory()}catch(e){$("memory-status").textContent=e.message}};
  const remove=document.createElement("button");remove.type="button";remove.className="secondary";remove.textContent="Excluir";
  remove.onclick=async()=>{if(!confirm("Excluir esta memória e seus registros descendentes?"))return;try{await api("/memory/"+encodeURIComponent(node.id),"DELETE");await loadMemory()}catch(e){$("memory-status").textContent=e.message}};
  actions.append(pin,remove);card.append(header,detail,meta,actions);parent.append(card);
  ordered(children.get(node.id)||[]).forEach(child=>appendNode(child,parent,depth+1));
 }
 for(const root of m.nodes.filter(n=>n.kind==="category")){
  const group=document.createElement("section");group.className="memory-group";
  const heading=document.createElement("h2");heading.textContent=root.label+" · "+(children.get(root.id)||[]).length;
  group.append(heading);
  ordered(children.get(root.id)||[]).forEach(node=>appendNode(node,group,0));
  if(!(children.get(root.id)||[]).length){const empty=document.createElement("p");empty.className="memory-empty";empty.textContent="Nenhum registro nesta categoria.";group.append(empty)}
  list.append(group);
 }
}
$("memory-add-form").onsubmit=async event=>{event.preventDefault();const button=$("memory-add-form").querySelector("button[type=submit]");button.disabled=true;try{const category=$("memory-category").value,kind=category==="preferences"?"preference":category==="projects"?"project":category==="learnings"?"lesson":"fact";await api("/memory","POST",{label:$("memory-label").value,detail:$("memory-detail").value,category,kind,source:"user"});$("memory-label").value="";$("memory-detail").value="";$("memory-status").textContent="Memória salva nesta instalação.";await loadMemory()}catch(e){$("memory-status").textContent=e.message}finally{button.disabled=false}};
$("memory-save-settings").onclick=async()=>{try{const result=await api("/memory/settings","POST",{autoCapture:$("memory-autocapture").checked,autoLearn:$("memory-autolearn").checked});$("memory-status").textContent="Configurações de memória salvas.";if(result.stats)await loadMemory()}catch(e){$("memory-status").textContent=e.message}};
$("memory-clear").onclick=async()=>{if(!confirm("Apagar todas as memórias, histórico e aprendizados desta instalação? Esta ação não pode ser desfeita."))return;try{await api("/memory/clear","POST",{});$("memory-status").textContent="Memória limpa. As categorias da árvore foram preservadas.";await loadMemory()}catch(e){$("memory-status").textContent=e.message}};
async function loadSkills(){let a=await api("/skills");$("skilllist").innerHTML="";a.forEach(s=>{let d=document.createElement("div");d.className="card";d.textContent=s.name;let b=document.createElement("button");b.textContent="Remover";b.onclick=async()=>{await api("/skills/"+encodeURIComponent(s.name),"DELETE");loadSkills()};d.append(b);$("skilllist").append(d)})}
$("install").onclick=async()=>{try{await api("/skills","POST",{url:$("skillurl").value});loadSkills()}catch(e){alert(e.message)}};
async function loadMcp(){try{const a=await api("/mcp");$("mcplist").innerHTML="";a.forEach(s=>{let d=document.createElement("div");d.className="card model-row";let title=document.createElement("strong");title.textContent=s.name;let detail=document.createElement("small");detail.textContent=s.url+" · "+s.status+" · "+s.tools+" ferramentas";let connect=document.createElement("button");connect.textContent=s.status==="connected"?"Conectado":"Conectar";connect.disabled=s.status==="connected";connect.onclick=async()=>{const authTab=window.open("about:blank","_blank");try{const result=await api("/mcp/"+encodeURIComponent(s.name)+"/connect","POST",{});if(result.authorizationUrl&&authTab)authTab.location=result.authorizationUrl;else if(authTab)authTab.close();$("mcp-status").textContent=result.message||"Conectando…";setTimeout(loadMcp,2500)}catch(e){if(authTab)authTab.close();$("mcp-status").textContent=e.message}};let del=document.createElement("button");del.textContent="Remover";del.onclick=async()=>{await api("/mcp/"+encodeURIComponent(s.name),"DELETE");loadMcp()};d.append(title,detail,connect,del);$("mcplist").append(d)})}catch(e){$("mcp-status").textContent=e.message}}
$("addmcp").onclick=async()=>{const authTab=window.open("about:blank","_blank");try{const result=await api("/mcp","POST",{name:$("mname").value,url:$("murl").value});if(result.authorizationUrl&&authTab)authTab.location=result.authorizationUrl;else if(authTab)authTab.close();$("mcp-status").textContent=result.message||"Servidor registrado.";loadMcp()}catch(e){if(authTab)authTab.close();$("mcp-status").textContent=e.message}};


// Collapsible saved-sites dock; its launcher remains visible when collapsed.
(()=>{
  const rail=$("bookmark-rail"),toggle=$("bookmark-rail-toggle");
  if(!rail||!toggle)return;
  const setOpen=open=>{
    rail.classList.toggle("is-open",open);
    toggle.setAttribute("aria-expanded",String(open));
    toggle.setAttribute("aria-label",open?"Recolher sites favoritos":"Mostrar sites favoritos");
    toggle.title=open?"Recolher sites favoritos":"Mostrar sites favoritos";
    toggle.textContent=open?"×":"★";
  };
  toggle.addEventListener("click",()=>setOpen(!rail.classList.contains("is-open")));
  document.addEventListener("keydown",event=>{if(event.key==="Escape"&&rail.classList.contains("is-open")){setOpen(false);toggle.focus()}});
  setOpen(false);
})();

// Persistent website bookmarks: floating icon dock on the right edge.
async function loadBookmarks(){
  try{
    const items=await api("/bookmarks");
    const host=$("bookmark-items");host.innerHTML="";
    for(const item of items){
      const wrap=document.createElement("div");wrap.className="bookmark-item";
      const open=document.createElement("button");open.type="button";open.className="bookmark-orb";open.title=item.name+" — "+item.url;open.setAttribute("aria-label","Abrir "+item.name);
      const img=document.createElement("img");img.alt="";img.loading="lazy";img.src="https://www.google.com/s2/favicons?domain_url="+encodeURIComponent(item.url)+"&sz=64";
      img.onerror=()=>{img.remove();const letter=document.createElement("span");letter.textContent=(item.name||"?").trim().slice(0,1).toUpperCase();open.append(letter)};
      open.append(img);open.onclick=()=>window.open(item.url,"_blank","noopener,noreferrer");
      const remove=document.createElement("button");remove.type="button";remove.className="bookmark-remove";remove.textContent="×";remove.title="Remover "+item.name;remove.setAttribute("aria-label","Remover "+item.name);
      remove.onclick=async e=>{e.stopPropagation();if(!confirm("Remover o favorito "+item.name+"?"))return;try{await api("/bookmarks/"+encodeURIComponent(item.id),"DELETE");loadBookmarks()}catch(err){alert(err.message)}};
      wrap.append(open,remove);host.append(wrap);
    }
  }catch(e){console.error("Bookmarks:",e)}
}
$("bookmark-add").onclick=()=>{$("bookmark-modal").classList.remove("hide");$("bookmark-status").textContent="";$("bookmark-name").focus()};
$("bookmark-close").onclick=()=> $("bookmark-modal").classList.add("hide");
$("bookmark-modal").addEventListener("click",e=>{if(e.target===$("bookmark-modal"))$("bookmark-modal").classList.add("hide")});
$("bookmark-form").onsubmit=async e=>{
  e.preventDefault();const status=$("bookmark-status");status.textContent="Salvando…";
  try{await api("/bookmarks","POST",{name:$("bookmark-name").value,url:$("bookmark-url").value});$("bookmark-form").reset();$("bookmark-modal").classList.add("hide");await loadBookmarks()}
  catch(err){status.textContent=err.message}
};

// PDF library: upload, HTTPS import, persistent retrieval and Skill export.
async function loadKnowledge(){
  try{
    const books=await api("/knowledge"),host=$("knowledge-list");host.innerHTML="";
    if(!books.length){host.textContent="Nenhum livro importado. Adicione um PDF acima para criar sua memória de conhecimento.";return}
    for(const book of books){
      const card=document.createElement("div");card.className="card knowledge-card";
      const title=document.createElement("strong");title.textContent=book.title;
      const meta=document.createElement("small");meta.textContent=book.fileName+" · "+book.pages+" páginas · "+book.chunks+" trechos indexados";
      const skill=document.createElement("button");skill.type="button";skill.textContent="Transformar em Skill";skill.onclick=async()=>{try{const result=await api("/knowledge/"+encodeURIComponent(book.id)+"/skill","POST",{});$("knowledge-status").textContent="Skill criada: "+result.name;loadSkills()}catch(err){$("knowledge-status").textContent=err.message}};
      const remove=document.createElement("button");remove.type="button";remove.textContent="Excluir";remove.onclick=async()=>{if(!confirm("Excluir "+book.title+" da biblioteca?"))return;try{await api("/knowledge/"+encodeURIComponent(book.id),"DELETE");loadKnowledge()}catch(err){$("knowledge-status").textContent=err.message}};
      card.append(title,meta,skill,remove);host.append(card);
    }
  }catch(e){$("knowledge-status").textContent=e.message}
}
async function uploadPdfInChunks(file){
 const status=$("knowledge-status"),upload=await api("/knowledge/uploads","POST",{fileName:file.name,size:file.size}),chunk=8*1024*1024;let offset=0;
 while(offset<file.size){const end=Math.min(offset+chunk,file.size),response=await fetch("/api/knowledge/uploads/"+upload.id,{method:"PUT",headers:{authorization:"Bearer "+token,"content-type":"application/octet-stream"},body:file.slice(offset,end)});if(!response.ok){const e=await response.json().catch(()=>({}));throw Error(e.error||"Falha ao enviar parte do PDF. ID: "+upload.id)}offset=end;status.textContent="Enviando "+file.name+" · "+Math.round(offset/file.size*100)+"%"}
 const queued=await api("/knowledge/uploads/"+upload.id+"/complete","POST",{});let job;do{await new Promise(r=>setTimeout(r,1500));job=await api("/knowledge/jobs/"+queued.jobId);status.textContent=job.status==="processing"?"Extraindo texto e indexando em segundo plano…":"Status: "+job.status}while(job.status==="queued"||job.status==="processing");if(job.status!=="completed")throw Error(job.error||"Falha na indexação.");return job.result;
}
$("knowledge-upload").onclick=async()=>{const file=$("knowledge-file").files[0],status=$("knowledge-status"),button=$("knowledge-upload");if(!file){status.textContent="Selecione um PDF.";return}button.disabled=true;try{const r=await uploadPdfInChunks(file);status.textContent="Importado: "+r.title+" · "+r.pages+" páginas · "+r.chunks+" trechos."; $("knowledge-file").value="";await loadKnowledge()}catch(e){status.textContent=e.message}finally{button.disabled=false}};
$("knowledge-url-add").onclick=async()=>{
  const status=$("knowledge-status");status.textContent="Baixando PDF…";$("knowledge-url-add").disabled=true;
  try{const result=await api("/knowledge/url","POST",{url:$("knowledge-url").value});status.textContent="Importado: "+result.title+" · "+result.pages+" páginas · "+result.chunks+" trechos."; $("knowledge-url").value="";await loadKnowledge()}
  catch(e){status.textContent=e.message}
  finally{$("knowledge-url-add").disabled=false}
};

$("bookmark-refresh").onclick=async()=>{const b=$("bookmark-refresh");b.disabled=true;try{const r=await api("/bookmarks/refresh","POST",{});$("bookmark-status").textContent=r.results.filter(x=>x.ok).length+" favorito(s) atualizado(s).";await loadBookmarks()}catch(e){$("bookmark-status").textContent=e.message}finally{b.disabled=false}};

function addMessageActions(answer,prompt){
 const old=answer.nextElementSibling;if(old?.classList.contains("message-actions"))old.remove();
 const bar=document.createElement("div");bar.className="message-actions";
 const copy=document.createElement("button");copy.type="button";copy.textContent="⧉ Copiar";copy.onclick=async()=>{try{await navigator.clipboard.writeText(answer.textContent);copy.textContent="✓ Copiado";setTimeout(()=>copy.textContent="⧉ Copiar",1500)}catch{copy.textContent="Falha ao copiar"}};
 const retry=document.createElement("button");retry.type="button";retry.textContent="↻ Tentar novamente";retry.onclick=()=>{bar.remove();const index=history.findIndex(x=>x.role==="user"&&x.content===prompt);if(index>=0)history=history.slice(0,index);answer.remove();send(prompt)};
 bar.append(copy,retry);answer.after(bar);
}
let workflowId=null,workflowNodes=[],workflowEdges=[];
const workflowTypes={trigger:"Trigger",http:"HTTP Request",ai:"AI Agent",condition:"Condição",transform:"Transformação",delay:"Delay"};
function renderWorkflow(){
 const canvas=$("workflow-canvas");canvas.innerHTML="";
 if(!workflowNodes.length){canvas.innerHTML='<p class="empty">Adicione nós à automação para começar.</p>';return}
 const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.classList.add("workflow-edges");canvas.append(svg);
 workflowNodes.forEach((node,index)=>{
  if(!Number.isFinite(node.x))node.x=28+(index%3)*270;
  if(!Number.isFinite(node.y))node.y=28+Math.floor(index/3)*190;
  const card=document.createElement("div");card.className="workflow-node";card.style.left=node.x+"px";card.style.top=node.y+"px";
  const head=document.createElement("div");head.className="workflow-node-head";
  const title=document.createElement("strong");title.textContent=(index+1)+". "+node.name;
  const type=document.createElement("select");for(const [key,label] of Object.entries(workflowTypes)){const option=document.createElement("option");option.value=key;option.textContent=label;type.append(option)}type.value=node.kind;type.onchange=()=>{node.kind=type.value;node.name=workflowTypes[type.value];renderWorkflow()};
  const remove=document.createElement("button");remove.textContent="×";remove.title="Remover nó";remove.onclick=()=>{workflowNodes=workflowNodes.filter(x=>x.id!==node.id);workflowEdges=workflowEdges.filter(x=>x.source!==node.id&&x.target!==node.id);renderWorkflow()};
  head.append(title,type,remove);card.append(head);
  const config=document.createElement("textarea");config.rows=3;config.placeholder='Configuração JSON (ex.: {"url":"https://..."})';config.value=JSON.stringify(node.config||{});config.onchange=()=>{try{node.config=JSON.parse(config.value);config.style.borderColor="var(--line)"}catch{config.style.borderColor="#e66"}};card.append(config);
  const port=document.createElement("button");port.type="button";port.className="workflow-port";port.textContent=linkFrom===node.id?"Selecione destino":"Conectar";port.onclick=()=>{if(!linkFrom){linkFrom=node.id;port.textContent="Selecione destino";return}if(linkFrom!==node.id){workflowEdges=workflowEdges.filter(e=>!(e.source===linkFrom&&e.target===node.id));workflowEdges.push({id:crypto.randomUUID(),source:linkFrom,target:node.id});linkFrom=null;renderWorkflow()}};
  card.append(port);
  let drag=null;head.onpointerdown=e=>{if(e.target.tagName==="SELECT"||e.target.tagName==="BUTTON")return;drag={x:e.clientX,y:e.clientY,ox:node.x,oy:node.y};head.setPointerCapture(e.pointerId)};head.onpointermove=e=>{if(!drag)return;node.x=Math.max(0,drag.ox+e.clientX-drag.x);node.y=Math.max(0,drag.oy+e.clientY-drag.y);card.style.left=node.x+"px";card.style.top=node.y+"px";drawWorkflowEdges(svg)};head.onpointerup=()=>drag=null;
  canvas.append(card);
 });
 drawWorkflowEdges(svg);
}
function drawWorkflowEdges(svg){
 svg.innerHTML="";svg.setAttribute("width","100%");svg.setAttribute("height","100%");
 for(const edge of workflowEdges){const a=workflowNodes.find(n=>n.id===edge.source),b=workflowNodes.find(n=>n.id===edge.target);if(!a||!b)continue;const path=document.createElementNS("http://www.w3.org/2000/svg","path");const x1=a.x+230,y1=a.y+78,x2=b.x,y2=b.y+78;path.setAttribute("d","M"+x1+" "+y1+" C"+(x1+55)+" "+y1+","+(x2-55)+" "+y2+","+x2+" "+y2);path.setAttribute("stroke","#b9ed49");path.setAttribute("stroke-width","2");path.setAttribute("fill","none");svg.append(path)}
}
document.querySelectorAll("[data-node]").forEach(button=>button.addEventListener("click",()=>{const kind=button.dataset.node;const previous=workflowNodes.at(-1);const node={id:crypto.randomUUID(),kind,name:workflowTypes[kind],config:{},x:28+(workflowNodes.length%3)*270,y:28+Math.floor(workflowNodes.length/3)*190};workflowNodes.push(node);if(previous)workflowEdges.push({id:crypto.randomUUID(),source:previous.id,target:node.id});renderWorkflow()}));
$("workflow-new").onclick=()=>{workflowId=null;workflowNodes=[];workflowEdges=[];$("workflow-name").value="Minha automação";$("workflow-log").textContent="Novo fluxo iniciado.";renderWorkflow()};
async function saveWorkflow(){
 const body={id:workflowId||crypto.randomUUID(),name:$("workflow-name").value.trim()||"Minha automação",version:1,enabled:true,nodes:workflowNodes,edges:workflowEdges};
 const result=await api("/workflows","POST",body);workflowId=result.workflow.id;$("workflow-log").textContent="Fluxo salvo: "+workflowId;await loadWorkflows();return result.workflow;
}
$("workflow-save").onclick=()=>saveWorkflow().catch(e=>$("workflow-log").textContent="Erro ao salvar: "+e.message);
async function loadWorkflows(){try{const d=await api("/workflows"),list=$("workflow-list");list.innerHTML="";for(const flow of d.items||[]){const b=document.createElement("button");b.className="workflow-list-item";b.textContent=flow.name+" · "+(flow.nodes?.length||0)+" nós";b.onclick=()=>{workflowId=flow.id;$("workflow-name").value=flow.name;workflowNodes=flow.nodes||[];workflowEdges=flow.edges||[];renderWorkflow();$("workflow-log").textContent="Fluxo carregado: "+flow.id};list.append(b)}}catch(e){$("workflow-list").textContent="Não foi possível carregar os fluxos: "+e.message}}
$("workflow-run").onclick=async()=>{try{if(!workflowId)await saveWorkflow();const result=await api("/workflows/"+workflowId+"/run","POST",{input:{trigger:"manual",startedAt:new Date().toISOString()}});$("workflow-log").textContent=JSON.stringify(result,null,2)}catch(e){$("workflow-log").textContent="Falha na execução: "+e.message}};
$("automation-generate").onclick=async()=>{
 const prompt=$("automation-prompt").value.trim();if(!prompt)return;
 const button=$("automation-generate");button.disabled=true;$("automation-ai-status").textContent="A IA está planejando os nós…";
 try{
  const instruction="Crie um fluxo de automação para o pedido abaixo. Responda APENAS com JSON válido, sem markdown, no formato {\"name\":\"...\",\"nodes\":[{\"id\":\"n1\",\"kind\":\"trigger|http|ai|condition|transform|delay\",\"name\":\"...\",\"config\":{}}],\"edges\":[{\"id\":\"e1\",\"source\":\"n1\",\"target\":\"n2\"}]}. Não invente credenciais. Se faltar integração, use um nó HTTP com URL placeholder e explique isso no nome. Pedido: "+prompt;
  const response=await fetch("/api/chat",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+token},body:JSON.stringify({message:instruction,history:[]})});if(!response.ok)throw Error(await response.text());
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="",answer="";
  while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const blocks=buffer.split(/\r?\n\r?\n/);buffer=blocks.pop();for(const block of blocks){const event=block.match(/^event: (.+)$/m)?.[1],raw=block.match(/^data: (.+)$/m)?.[1];if(event==="assistant"&&raw)answer=JSON.parse(raw).answer||answer;if(event==="error"&&raw)throw Error(JSON.parse(raw).message)}}
  const start=answer.indexOf("{"),end=answer.lastIndexOf("}");if(start<0||end<=start)throw Error("A IA não retornou um JSON de fluxo válido. Tente reformular o pedido.");
  const draft=JSON.parse(answer.slice(start,end+1));if(!Array.isArray(draft.nodes)||!draft.nodes.length)throw Error("O rascunho não contém nós.");
  workflowId=null;$("workflow-name").value=draft.name||"Automação criada por IA";workflowNodes=draft.nodes.map((n,i)=>({id:String(n.id||"node-"+i),kind:workflowTypes[n.kind]?n.kind:"transform",name:String(n.name||workflowTypes[n.kind]||"Transformação"),config:n.config&&typeof n.config==="object"?n.config:{},x:28+(i%3)*270,y:28+Math.floor(i/3)*190}));workflowEdges=Array.isArray(draft.edges)?draft.edges:[];renderWorkflow();$("automation-ai-status").textContent="Rascunho criado. Revise as configurações e salve o fluxo.";
 }catch(e){$("automation-ai-status").textContent="Erro: "+e.message}finally{button.disabled=false}
};

document.querySelector('[data-tab="automations"]')?.addEventListener('click',loadWorkflows);


// Retractable floating island for the agent teams. It overlays the chat instead of
// participating in document flow, keeping the central AI workspace unobstructed.
(()=>{
  const island=document.getElementById("agent-teams");
  const toggle=document.getElementById("agent-island-toggle");
  const bookmarks=document.getElementById("bookmark-rail");
  if(!island||!toggle)return;
  const placeBookmarks=()=>{
    if(!bookmarks)return;
    const expanded=island.dataset.expanded==="true";
    const islandBottom=expanded?island.getBoundingClientRect().bottom:146;
    const top=Math.max(154,Math.ceil(islandBottom+8));
    bookmarks.style.top=top+"px";
    bookmarks.style.transform="none";
    bookmarks.style.maxHeight="calc(100vh - "+(top+12)+"px)";
  };
  const setExpanded=(expanded)=>{
    island.classList.toggle("is-open",expanded);
    island.dataset.expanded=String(expanded);
    toggle.setAttribute("aria-expanded",String(expanded));
    toggle.setAttribute("aria-label",expanded?"Recolher equipe de agentes":"Mostrar equipe de agentes");
    toggle.title=expanded?"Recolher equipe de agentes":"Mostrar equipe de agentes";
    requestAnimationFrame(placeBookmarks);
  };
  toggle.addEventListener("click",()=>setExpanded(island.dataset.expanded!=="true"));
  window.addEventListener("resize",placeBookmarks);
  document.addEventListener("keydown",(event)=>{
    if(event.key==="Escape"&&island.dataset.expanded==="true"){
      setExpanded(false);toggle.focus();
    }
  });
  setExpanded(false);
})();
