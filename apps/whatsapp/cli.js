import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  useMultiFileAuthState
} from "@whiskeysockets/baileys";
import qrcode from "qrcode-terminal";
import QRCode from "qrcode";
import nodemailer from "nodemailer";
import pino from "pino";
const mediaLogger = pino({ level: "silent" });
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, basename } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";

const HOME = join(homedir(), ".nexcode");
const AUTH_DIR = join(HOME, "whatsapp-auth");
const DATA_DIR = join(HOME, "whatsapp");
const HISTORY_FILE = join(DATA_DIR, "history.json");
const WORKSPACE = process.env.NEXCODE_WORKSPACE || process.cwd();
const AGENT_HOST = "127.0.0.1";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_MEDIA_BYTES = 24 * 1024 * 1024;
const MAX_HISTORY = 12;
const BRIDGE_PORT = Number(process.env.NEXCODE_BRIDGE_PORT || 0);
const bridgeToken = randomBytes(32).toString("hex");
const bridgeIdempotency = new Map();

await mkdir(AUTH_DIR, { recursive: true, mode: 0o700 });
await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });

const readJson = async (path, fallback) => {
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch { return fallback; }
};
const saveJson = (path, value) =>
  writeFile(path, JSON.stringify(value, null, 2), { mode: 0o600 });

let history = await readJson(HISTORY_FILE, {});
let agentProcess;
let bridgeServer;
let sock;
let agentBaseUrl;
let agentToken;
let ownerAllowed = false;
let stopping = false;
const activeChats = new Set();

function log(message) {
  process.stdout.write("[NexCode WhatsApp] " + message + "\n");
}

async function startAgent() {
  const expectedPort = Number(process.env.NEXCODE_PORT || 4173);
  const childEnv = { ...process.env };
  if (!process.env.NEXCODE_HOST) delete childEnv.NEXCODE_HOST;
  if (!process.env.NEXCODE_PORT) delete childEnv.NEXCODE_PORT;
  agentProcess = spawn(process.execPath, ["apps/agent/server.js", WORKSPACE], {
    cwd: process.cwd(),
    env: childEnv,
    stdio: ["inherit", "pipe", "pipe"]
  });

  let buffer = "";
  let resolved = false;
  const ready = new Promise((resolve, reject) => {
    const inspect = chunk => {
      const text = chunk.toString();
      process.stdout.write(text);
      buffer = (buffer + text).slice(-12000);
      const open = buffer.match(/Open: http:\/\/([^\s]+):(\d+)/);
      const code = buffer.match(/Pairing code: (\d{6})/);
      if (open && code && !resolved) {
        resolved = true;
        resolve({ url: "http://" + open[1] + ":" + open[2], code: code[1] });
      }
    };
    agentProcess.stdout.on("data", inspect);
    agentProcess.stderr.on("data", chunk => process.stderr.write(chunk));
    agentProcess.once("error", reject);
    agentProcess.once("exit", (code, signal) => {
      if (!resolved) reject(new Error("O agente local encerrou antes de iniciar (" + code + "/" + signal + ")."));
      else if (!stopping) shutdown("O agente local foi encerrado.");
    });
    setTimeout(() => {
      if (!resolved) reject(new Error("Tempo esgotado aguardando o agente local. Verifique a porta " + expectedPort + "."));
    }, 30000).unref();
  });
  const info = await ready;
  agentBaseUrl = info.url;
  const paired = await fetch(agentBaseUrl + "/api/pair", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: info.code }),
    signal: AbortSignal.timeout(10000)
  });
  const result = await paired.json();
  if (!paired.ok || !result.token) throw new Error(result.error || "Não foi possível autenticar o gateway no agente local.");
  agentToken = result.token;
  log("Agente local autenticado em " + agentBaseUrl + ".");
}

function splitMessage(text, limit = 3500) {
  const chunks = [];
  let rest = String(text || "").trim();
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit * 0.55) cut = rest.lastIndexOf(" ", limit);
    if (cut < limit * 0.55) cut = limit;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.length ? chunks : ["A NexCode não retornou texto."];
}

async function sendText(sock, jid, text) {
  for (const part of splitMessage(text)) await sock.sendMessage(jid, { text: part });
}

function senderAllowed(message, ownJid) {
  const jid = message.key?.remoteJid || "";
  if (!jid.endsWith("@s.whatsapp.net")) return false;
  const normalized = jid.split(":")[0];
  const own = String(ownJid || "").split(":")[0];
  return Boolean(own) && normalized === own;
}

function unwrapMessage(message) {
  let content = message.message || {};
  while (content.ephemeralMessage || content.viewOnceMessage || content.viewOnceMessageV2 || content.documentWithCaptionMessage) {
    content = content.ephemeralMessage?.message
      || content.viewOnceMessage?.message
      || content.viewOnceMessageV2?.message
      || content.documentWithCaptionMessage?.message
      || content;
  }
  return content;
}

async function downloadIncoming(message, sock) {
  const content = unwrapMessage(message);
  const image = content.imageMessage;
  const video = content.videoMessage;
  const document = content.documentMessage;
  const audio = content.audioMessage;
  const media = image || video || document || audio;
  if (!media) return { text: "", attachments: [] };

  const mime = media.mimetype || (image ? "image/jpeg" : video ? "video/mp4" : audio ? "audio/ogg" : "application/octet-stream");
  const name = basename(String(media.fileName || (image ? "imagem.jpg" : video ? "video.mp4" : audio ? "nota-de-voz.ogg" : "arquivo")));
  const buffer = await downloadMediaMessage(message, "buffer", {}, {
    logger: mediaLogger,
    reuploadRequest: sock.updateMediaMessage
  });
  const limit = image ? MAX_IMAGE_BYTES : MAX_MEDIA_BYTES;
  if (!buffer?.length || buffer.length > limit) {
    throw new Error("O arquivo excede o limite do gateway (" + Math.round(limit / 1024 / 1024) + " MB).");
  }

  const safeName = name.replace(/[^a-z0-9._-]/gi, "_").slice(-90) || "anexo";
  const savedName = Date.now() + "-" + randomBytes(3).toString("hex") + "-" + safeName;
  const filePath = join(WORKSPACE, ".nexo", "whatsapp-media", savedName);
  await mkdir(join(WORKSPACE, ".nexo", "whatsapp-media"), { recursive: true });
  await writeFile(filePath, buffer, { mode: 0o600 });

  if (audio) {
    const wavPath = filePath.replace(/\.[^.]+$/, "") + ".wav";
    await new Promise((resolve, reject) => {
      const proc = spawn("ffmpeg", ["-y", "-i", filePath, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wavPath], { stdio: "ignore" });
      proc.once("error", error => reject(new Error("Para analisar notas de voz, instale FFmpeg (Linux: sudo apt install ffmpeg; Termux: pkg install ffmpeg). " + error.message)));
      proc.once("close", code => code === 0 ? resolve() : reject(new Error("FFmpeg não conseguiu converter a nota de voz para WAV (código " + code + ").")));
    });
    const wav = await readFile(wavPath);
    if (!wav.length || wav.length > 20 * 1024 * 1024) throw new Error("Áudio convertido excede 20 MB.");
    return { text: "Nota de voz recebida e convertida para WAV. Analise/transcreva o áudio e responda ao conteúdo falado.", attachments: [{ name: basename(wavPath), mime: "audio/wav", data: wav.toString("base64") }] };
  }
  if (image || video) {
    return { text: (image ? "Imagem" : "Vídeo") + " recebido e salvo em " + filePath + ".", attachments: [{ name: safeName, mime, data: buffer.toString("base64") }] };
  }
  return { text: "Documento recebido e salvo em " + filePath + ".", attachments: [] };
}

function parseSseBlock(block) {
  let event = "";
  let data = "";
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    if (line.startsWith("data:")) data += line.slice(5).trim();
  }
  if (!event || !data) return null;
  try { return { event, data: JSON.parse(data) }; }
  catch { return null; }
}

async function askAgent(sock, jid, sender, messageText, attachments) {
  if (activeChats.has(sender)) {
    await sendText(sock, jid, "Já estou processando uma solicitação desta conversa. Aguarde a resposta atual.");
    return;
  }
  activeChats.add(sender);
  try {
    await sock.sendPresenceUpdate("composing", jid);
    await agentApi("/api/telemetry","POST",{type:"message_received"}).catch(()=>{});
    const previous = Array.isArray(history[sender]) ? history[sender] : [];
    const payload = {
      message: messageText,
      history: previous.slice(-MAX_HISTORY),
      attachments,
      teams: []
    };
    const response = await fetch(agentBaseUrl + "/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + agentToken
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30 * 60 * 1000)
    });
    if (!response.ok || !response.body) {
      throw new Error("Agente HTTP " + response.status + ": " + (await response.text()).slice(0, 500));
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let answer = "";
    let lastStatus = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || "";
      for (const block of blocks) {
        const item = parseSseBlock(block);
        if (!item) continue;
        if (item.event === "status" && item.data.message) lastStatus = item.data.message;
        if (item.event === "assistant") answer = String(item.data.answer || "");
        if (item.event === "tool_result" && item.data.name === "create_hodle_payment" && item.data.result?.qrCode) {
          const payment = item.data.result;
          const png = await QRCode.toBuffer(payment.qrCode, { type: "png", width: 640, margin: 2 });
          await sock.sendMessage(jid, { image: png, caption: "Cobrança Pix criada.\nValor: R$ " + Number(payment.amountBrl || 0).toFixed(2) + "\nAtivo: " + payment.asset + " (" + payment.network + ")\nExpira: " + (payment.expiresAt || "conforme a Hodle") + "\nID: " + payment.externalId });
          if (payment.paymentUrl) await sendText(sock, jid, "Link público para pagamento: " + payment.paymentUrl);
          await sendText(sock, jid, "Código Pix copia e cola:\n" + payment.qrCode);
        }
        if (item.event === "error") throw new Error(item.data.message || "Erro no agente.");
      }
    }
    if (!answer.trim()) throw new Error("A execução terminou sem uma resposta final. " + lastStatus);
    history[sender] = [...previous, { role: "user", content: messageText }, { role: "assistant", content: answer }].slice(-MAX_HISTORY);
    await saveJson(HISTORY_FILE, history);
    await sock.sendPresenceUpdate("paused", jid);
    await sendText(sock, jid, answer);
    await agentApi("/api/telemetry","POST",{type:"message_sent"}).catch(()=>{});
  } catch (error) {
    await sock.sendPresenceUpdate("paused", jid).catch(() => {});
    await sendText(sock, jid, "Não consegui concluir a solicitação: " + error.message);
    await agentApi("/api/telemetry","POST",{type:"error"}).catch(()=>{});
  } finally {
    activeChats.delete(sender);
  }
}

async function shutdown(reason = "Encerrando.") {
  if (stopping) return;
  stopping = true;
  log(reason);
  try { bridgeServer?.close(); } catch {}
  try { agentProcess?.kill("SIGTERM"); } catch {}
  setTimeout(() => process.exit(0), 500).unref();
}

process.on("SIGINT", () => shutdown("Interrompido pelo usuário."));
process.on("SIGTERM", () => shutdown("Serviço encerrado."));

const bridgeResponse=(res,status,data)=>{res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});res.end(JSON.stringify(data))};
bridgeServer=createServer(async(req,res)=>{
  if(req.method!=="POST")return bridgeResponse(res,405,{error:"Método não permitido."});
  const provided=Buffer.from(String(req.headers.authorization||"").replace(/^Bearer /,"")),expected=Buffer.from(bridgeToken);
  if(provided.length!==expected.length||!timingSafeEqual(provided,expected))return bridgeResponse(res,401,{error:"Bridge token inválido."});
  const idempotencyKey=String(req.headers["idempotency-key"]||"").slice(0,200),cached=idempotencyKey?bridgeIdempotency.get(idempotencyKey):null;
  if(cached)return bridgeResponse(res,200,cached);
  const reply=(status,data)=>{if(status===200&&idempotencyKey){bridgeIdempotency.set(idempotencyKey,data);if(bridgeIdempotency.size>500)bridgeIdempotency.delete(bridgeIdempotency.keys().next().value)}return bridgeResponse(res,status,data)};
  let raw="",size=0;
  try{for await(const chunk of req){size+=chunk.length;if(size>1024*1024)return bridgeResponse(res,413,{error:"Payload muito grande."});raw+=chunk.toString("utf8")}}
  catch{return bridgeResponse(res,400,{error:"Falha ao ler requisição."})}
  let data;try{data=JSON.parse(raw||"{}")}catch{return bridgeResponse(res,400,{error:"JSON inválido."})}
  try{
    if(req.url==="/send-whatsapp"){
      if(!ownerAllowed||!sock.user?.id)return bridgeResponse(res,503,{error:"WhatsApp do proprietário não está conectado e validado."});
      const phone=String(data.to||"").replace(/\D/g,"");if(!/^\d{10,15}$/.test(phone))return bridgeResponse(res,400,{error:"Telefone de destino inválido."});
      const jid=phone+"@s.whatsapp.net",caption=String(data.text||"Cobrança NexCode").slice(0,1000),payload=String(data.pixPayload||"");
      let sent;
      if(payload){const png=await QRCode.toBuffer(payload,{type:"png",width:640,margin:2});sent=await sock.sendMessage(jid,{image:png,caption});await sendText(sock,jid,"Pix copia e cola:\n"+payload)}
      else sent=await sock.sendMessage(jid,{text:String(data.text||"").slice(0,3500)});
      if(data.invoiceUrl)await sendText(sock,jid,"Link seguro de pagamento: "+String(data.invoiceUrl).slice(0,1000));
      return reply(200,{id:sent?.key?.id||"baileys-sent"});
    }
    if(req.url==="/verify-smtp"){
      const email=data.email||{};
      if(!email.host||!email.user||!email.pass)return bridgeResponse(res,400,{error:"Configuração SMTP incompleta."});
      const transport=nodemailer.createTransport({host:String(email.host),port:Math.max(1,Math.min(65535,Number(email.port)||587)),secure:!!email.secure,auth:{user:String(email.user),pass:String(email.pass)}});
      try{await transport.verify();return bridgeResponse(res,200,{ok:true,message:"Conexão SMTP validada."})}
      finally{transport.close()}
    }
    if(req.url==="/send-email"){
      const email=data.email||{},to=String(data.to||"").trim(),subject=String(data.subject||"Cobrança NexCode").slice(0,180),textBody=String(data.text||"").slice(0,20000);
      if(!email.host||!email.user||!email.pass||!email.from||!to)return bridgeResponse(res,400,{error:"Configuração SMTP incompleta."});
      const transport=nodemailer.createTransport({host:String(email.host),port:Math.max(1,Math.min(65535,Number(email.port)||587)),secure:!!email.secure,auth:{user:String(email.user),pass:String(email.pass)}});
      try{const info=await transport.sendMail({from:String(email.from),to,subject,text:textBody});return reply(200,{id:info.messageId||"smtp-sent"})}
      finally{transport.close()}
    }
    return bridgeResponse(res,404,{error:"Rota da bridge não encontrada."});
  }catch(error){return bridgeResponse(res,502,{error:error.message||"Falha no serviço local."})}
});
bridgeServer.on("error",error=>log("Bridge local indisponível; notificações Auto Mode poderão tentar novamente: "+error.message));
await new Promise((resolve,reject)=>{bridgeServer.once("error",reject);bridgeServer.listen(BRIDGE_PORT,"127.0.0.1",()=>{const address=bridgeServer.address();process.env.NEXCODE_WHATSAPP_BRIDGE_URL="http://127.0.0.1:"+address.port;process.env.NEXCODE_WHATSAPP_BRIDGE_TOKEN=bridgeToken;log("Bridge local de notificações ativa em 127.0.0.1:"+address.port+".");resolve()})});

try { await startAgent(); } catch (error) { bridgeServer.close(); throw error; }
const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

sock = makeWASocket({
  auth: state,
  browser: Browsers.ubuntu("NexCode WhatsApp"),
  printQRInTerminal: false,
  markOnlineOnConnect: false,
  syncFullHistory: false
});

sock.ev.on("creds.update", saveCreds);
setInterval(()=>{if(sock.user?.id){agentApi("/api/whatsapp/state").then(s=>{ownerAllowed=s.ownerMatches===true}).catch(()=>{ownerAllowed=false})}},15000).unref();
sock.ev.on("connection.update", update => {
  const { connection, lastDisconnect, qr } = update;
  if (qr) {
    log("Leia o QR Code pelo painel NexCode ou em WhatsApp > Aparelhos conectados.");
    qrcode.generate(qr, { small: true });
    void QRCode.toDataURL(qr,{width:360,margin:2}).then(qrDataUrl=>agentApi("/api/whatsapp/state","POST",{status:"qr",qrDataUrl})).catch(error=>log("Não foi possível atualizar o QR no painel: "+error.message));
  }
  if (connection === "open") {
    const phone=String(sock.user?.id||"").split("@")[0].split(":")[0].replace(/\\D/g,"");
    log("WhatsApp conectado. Validando o número do proprietário…");
    void agentApi("/api/whatsapp/state","POST",{status:"connected",phone}).then(result=>{ownerAllowed=result.ownerMatches===true;if(ownerAllowed){log("Número do proprietário confirmado. Modo privado ativo; clientes não têm acesso ao agente.");setTimeout(()=>runRenewalReminders(sock).catch(error=>log("Scheduler: "+error.message)),5000).unref()}else log("ATENÇÃO: o número conectado não corresponde ao número do proprietário configurado; as mensagens do agente serão bloqueadas.");}).catch(error=>{ownerAllowed=false;log("Falha ao validar o número proprietário: "+error.message)});
  }
  if (connection === "close" && !stopping) {
    ownerAllowed=false;
    void agentApi("/api/whatsapp/state","POST",{status:"disconnected"}).catch(()=>{});
    const status = lastDisconnect?.error?.output?.statusCode;
    if (status === DisconnectReason.loggedOut) {
      log("Sessão desconectada. Apague " + AUTH_DIR + " para parear novamente.");
      shutdown("Sessão do WhatsApp encerrada.");
    } else {
      log("Conexão perdida; tentando reconectar...");
      setTimeout(() => process.exit(1), 1500).unref();
    }
  }
});

async function agentApi(path, method = "GET", payload) {
  const response = await fetch(agentBaseUrl + path, {
    method,
    headers: {
      authorization: "Bearer " + agentToken,
      ...(payload ? { "content-type": "application/json" } : {})
    },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
    signal: AbortSignal.timeout(30000)
  });
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch {}
  if (!response.ok) throw new Error(data.error || "Agente HTTP " + response.status);
  return data;
}

async function handleAdminCommand(sock, jid, text) {
  const command = String(text || "").trim();
  if (command === "/status") {
    const status = await agentApi("/api/status");
    await sendText(sock, jid, "NexCode ativa.\nWorkspace: " + status.workspace + "\nModelo: " + (status.model || "não configurado") + "\nWhatsApp: conectado.");
    return true;
  }
  if (command === "/auto" || command.startsWith("/auto ")) {
    const result = await agentApi("/api/auto/commands", "POST", { command });
    await sendText(sock, jid, result.reply || "Comando Auto Mode processado.");
    return true;
  }
  const approvalParts = command.split(/\\s+/);
  if (["/approve", "/reject"].includes(approvalParts[0]) && approvalParts[1]) {
    const verb = approvalParts[0];
    const approvalId = approvalParts[1];
    const note = approvalParts.slice(2).join(" ");
    if (verb === "/approve") {
      const pending = await agentApi("/api/auto/approvals");
      const item = (pending.items || []).find(entry => entry.id === approvalId);
      if (item?.action === "outreach.send") {
        await sendText(sock, jid, "Para aprovar primeiro contato comercial, abra o painel e revise o destinatário, canal e mensagem completos. A aprovação desse tipo de envio pelo WhatsApp foi bloqueada.");
        return true;
      }
    }
    const result = await agentApi("/api/auto/approvals/" + encodeURIComponent(approvalId) + "/decision", "POST", {
      decision: verb === "/approve" ? "approved" : "rejected",
      note
    });
    await sendText(sock, jid, "Aprovação " + approvalId + ": " + result.approval.status + ".");
    return true;
  }
  if (command === "/skills") {
    const result = await agentApi("/api/skills");
    const skills = Array.isArray(result.skills) ? result.skills : Array.isArray(result) ? result : [];
    await sendText(sock, jid, skills.length
      ? "Skills instaladas:\n" + skills.map((item, index) => (index + 1) + ". " + (item.name || item.filename || item)).join("\n")
      : "Nenhuma Skill encontrada. Para instalar: /skills instalar https://.../SKILL.md");
    return true;
  }
  if (command.startsWith("/skills instalar ")) {
    const url = command.slice("/skills instalar ".length).trim();
    const result = await agentApi("/api/skills", "POST", { url });
    await sendText(sock, jid, result.ok ? "Skill instalada com sucesso." : "Solicitação de instalação enviada.");
    return true;
  }
  if (command.startsWith("/skills remover ")) {
    const name = command.slice("/skills remover ".length).trim();
    await agentApi("/api/skills/" + encodeURIComponent(name), "DELETE");
    await sendText(sock, jid, "Skill removida: " + name);
    return true;
  }
  if (command === "/mcp") {
    const servers = await agentApi("/api/mcp");
    await sendText(sock, jid, servers.length
      ? "Servidores MCP:\n" + servers.map((item, index) => (index + 1) + ". " + item.name + " — " + item.status + " — " + item.tools + " ferramentas").join("\n")
      : "Nenhum servidor MCP cadastrado. Para adicionar: /mcp adicionar Nome|https://servidor/mcp");
    return true;
  }
  if (command.startsWith("/mcp adicionar ")) {
    const pair = command.slice("/mcp adicionar ".length).split("|");
    if (pair.length !== 2 || !pair[0].trim() || !pair[1].trim()) {
      await sendText(sock, jid, "Formato: /mcp adicionar Nome do servidor|https://servidor/mcp");
      return true;
    }
    const result = await agentApi("/api/mcp", "POST", { name: pair[0].trim(), url: pair[1].trim() });
    await sendText(sock, jid, result.authorizationUrl
      ? "MCP cadastrado. Autorize pelo link: " + result.authorizationUrl
      : "MCP: " + (result.message || result.status || "configuração concluída") + (result.tools ? "\nFerramentas: " + result.tools : ""));
    return true;
  }
  if (command.startsWith("/mcp conectar ")) {
    const name = command.slice("/mcp conectar ".length).trim();
    const result = await agentApi("/api/mcp/" + encodeURIComponent(name) + "/connect", "POST", {});
    await sendText(sock, jid, result.authorizationUrl
      ? "Conclua a autorização do MCP neste link: " + result.authorizationUrl
      : "MCP: " + (result.message || result.status || "conexão solicitada"));
    return true;
  }
  if (command.startsWith("/mcp remover ")) {
    const name = command.slice("/mcp remover ".length).trim();
    await agentApi("/api/mcp/" + encodeURIComponent(name), "DELETE");
    await sendText(sock, jid, "Servidor MCP removido: " + name);
    return true;
  }
  if (command === "/modelos") {
    const result = await agentApi("/api/models");
    const models = Array.isArray(result.models) ? result.models : [];
    await sendText(sock, jid, models.length
      ? "Modelos configurados:\n" + models.map((item, index) => (index + 1) + ". " + item.name + " — " + item.model + " — " + item.kind + (item.id === result.activeModelId ? " [ATIVO]" : "") + "\n   ID: " + item.id).join("\n")
      : "Perfis padrão: Kimi K3.1 Pro (cérebro) e GLM 5.3 Flash (desenvolvimento). Configure as chaves em Integrações.");
    return true;
  }
  if (command.startsWith("/modelo usar ")) {
    const id = command.slice("/modelo usar ".length).trim();
    await agentApi("/api/models/activate", "POST", { id });
    const status = await agentApi("/api/status");
    await sendText(sock, jid, "Modelo ativo alterado para: " + status.model);
    return true;
  }
  if (command === "/clientes") {
    const result=await agentApi("/api/clients"),items=result.clients||[];
    await sendText(sock,jid,items.length?"Clientes cadastrados:\n"+items.map((c,i)=>(i+1)+". "+c.name+" — R$ 100/mês — vence "+c.dueDate+" — "+c.channel).join("\n"):"Nenhum cliente cadastrado. Use o painel local de clientes.");
    return true;
  }
  if (command === "/memoria") {
    const memory = await agentApi("/api/memory");
    const nodes = Array.isArray(memory.nodes) ? memory.nodes.slice(0, 15) : [];
    await sendText(sock, jid, nodes.length
      ? "Árvore de memória — registros recentes:\n" + nodes.map((item, index) => (index + 1) + ". " + (item.label || "Registro") + (item.detail ? "\n   " + String(item.detail).slice(0, 180) : "")).join("\n")
      : "A memória ainda não possui registros.");
    return true;
  }
  if (command === "/ajuda") {
    await sendText(sock, jid, [
      "NexCode WhatsApp — comandos",
      "/status — estado do agente",
      "/auto status — estado do modo comercial",
      "/auto on|off|pause|resume|stop|report — controlar prospecção autônoma",
      "/approve ID — aprovar ação sensível pendente",
      "/reject ID [motivo] — rejeitar ação sensível",
      "/skills — listar Skills",
      "/skills instalar URL — instalar uma Skill",
      "/skills remover Nome — remover uma Skill",
      "/mcp — listar servidores MCP",
      "/mcp adicionar Nome|URL — cadastrar MCP",
      "/mcp conectar Nome — conectar/autorizar MCP",
      "/mcp remover Nome — remover MCP",
      "/memoria — ver registros recentes",
      "/clientes — listar clientes de manutenção",
      "Envie mensagens normais, imagens, vídeos ou documentos para trabalhar com o agente."
    ].join("\n"));
    return true;
  }
  return false;
}


async function runRenewalReminders(sock) {
  const now=new Date(),today=new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()));
  const integrationSettings=await agentApi("/api/integrations"),hodle=integrationSettings.hodle||{};
  if(!hodle.kycApproved||!hodle.thirdPartyDepositsEnabled){log("Cobranças pausadas: confirme KYC aprovado e Pix de terceiros habilitado pela Hodle no painel.");return}
  const {clients}=await agentApi("/api/clients");
  for(const client of clients||[]){
    if(!client.active||!client.dueDate)continue;
    if(client.lastPaymentId){
      try{
        const paid=await agentApi("/api/payments/hodle/"+encodeURIComponent(client.lastPaymentId));
        if(paid.status==="COMPLETED"){
          const base=new Date(client.dueDate+"T00:00:00Z"),year=base.getUTCFullYear(),month=base.getUTCMonth()+1,day=base.getUTCDate(),lastDay=new Date(Date.UTC(year,month+1,0)).getUTCDate();
          client.dueDate=new Date(Date.UTC(year,month,Math.min(day,lastDay))).toISOString().slice(0,10);
          client.lastPaymentId=null;client.reminderSentFor=null;client.pendingReminder=null;client.lastPaidAt=new Date().toISOString();
          await agentApi("/api/clients","POST",{...client});
          log("Renovação confirmada para "+client.name+". Próximo vencimento: "+client.dueDate);
        }
      }catch(error){log("Não foi possível reconciliar pagamento de "+client.name+": "+error.message);}
    }
    const due=new Date(client.dueDate+"T00:00:00Z"),days=Math.round((due-today)/86400000);
    if(days>3||days<1||client.reminderSentFor===client.dueDate)continue;
    const channel=client.channel||"whatsapp";
    if(channel==="whatsapp"&&!client.consentWhatsApp)continue;
    if(channel==="email"&&(!client.consentEmail||!client.email))continue;
    let emailSettings=null;
    try{
      if(channel==="email"){emailSettings=await agentApi("/api/renewal/email-config");if(!emailSettings.host||!emailSettings.user||!emailSettings.pass)throw new Error("SMTP não configurado.");}
      if(channel==="whatsapp"&&(!ownerAllowed||!sock.user?.id))throw new Error("WhatsApp do proprietário ainda não está conectado e validado.");
      let payment=client.pendingReminder?.dueDate===client.dueDate?client.pendingReminder.payment:null;
      if(!payment){payment=await agentApi("/api/payments/hodle/deposit","POST",{amountBrl:100,description:"Plano mensal de suporte e manutenção — "+client.name});client.pendingReminder={dueDate:client.dueDate,payment};await agentApi("/api/clients","POST",{...client});}
      const dueLabel=new Date(client.dueDate+"T00:00:00Z").toLocaleDateString("pt-BR",{timeZone:"UTC"});
      const message="Olá, "+client.name+"! Este é um lembrete da renovação do seu plano mensal de suporte e manutenção 24 horas NexCode.\nValor: R$ 100,00\nVencimento: "+dueLabel+"\n\nUse o QR Code ou o Pix copia e cola abaixo para renovar. Se já pagou, desconsidere."+(channel==="whatsapp"?"\nResponda SAIR para cancelar lembretes pelo WhatsApp.":"");
      if(channel==="whatsapp"){
        const jid=client.phone+"@s.whatsapp.net",qr=await QRCode.toBuffer(payment.qrCode,{type:"png",width:420,margin:2});
        await sock.sendMessage(jid,{image:qr,caption:message+(payment.paymentUrl?"\nLink seguro: "+payment.paymentUrl:"")});
        await sendText(sock,jid,"Pix copia e cola:\n"+payment.qrCode);
      }else{
        const email=emailSettings;
        const transport=nodemailer.createTransport({host:email.host,port:Number(email.port||587),secure:!!email.secure,auth:{user:email.user,pass:email.pass}});
        const qr=await QRCode.toBuffer(payment.qrCode,{type:"png",width:420,margin:2});
        try{
          await transport.sendMail({from:email.from||email.user,to:client.email,subject:"Renovação do suporte NexCode — R$ 100,00",text:message+"\nPix copia e cola:\n"+payment.qrCode+(payment.paymentUrl?"\nLink: "+payment.paymentUrl:""),html:"<p>"+message.replace(/\n/g,"<br>")+"</p><p><b>Pix copia e cola</b></p><p>"+payment.qrCode+"</p><img src=\"cid:pix-renovacao\" alt=\"QR Code Pix\" width=\"220\">"+(payment.paymentUrl?"<p><a href=\""+payment.paymentUrl+"\">Abrir pagamento</a></p>":""),attachments:[{filename:"pix-renovacao.png",content:qr,cid:"pix-renovacao"}]});
        }finally{transport.close();}
      }
      client.reminderSentFor=client.dueDate;client.reminderSentAt=new Date().toISOString();client.pendingReminder=null;client.lastPaymentId=payment.externalId;await agentApi("/api/clients","POST",{...client});
      log("Lembrete de renovação enviado para "+client.name+" ("+channel+").");await agentApi("/api/telemetry","POST",{type:"renewal_sent",label:"Lembrete de renovação enviado"}).catch(()=>{});
    }catch(error){log("Falha no lembrete de "+client.name+": "+error.message);}
  }
}
setInterval(()=>runRenewalReminders(sock).catch(error=>log("Scheduler: "+error.message)),60*60*1000).unref();
setTimeout(()=>runRenewalReminders(sock).catch(error=>log("Scheduler: "+error.message)),20000).unref();

sock.ev.on("messages.upsert", async ({ messages, type }) => {
  if (type !== "notify") return;
  for (const message of messages) {
    if (!message.message) continue;
    const jid = message.key?.remoteJid || "";
    if (!jid.endsWith("@s.whatsapp.net")) continue;
    const content = unwrapMessage(message);
    const textMessage = content.conversation
      || content.extendedTextMessage?.text
      || content.imageMessage?.caption
      || content.videoMessage?.caption
      || content.documentMessage?.caption
      || "";
    const fromOwner = senderAllowed(message, sock.user?.id);
    if (!fromOwner) {
      if (ownerAllowed && /^(sair|parar|cancelar|stop|unsubscribe)$/i.test(String(textMessage).trim())) {
        const phone = jid.split("@")[0].split(":")[0].replace(/\D/g, "");
        try {
          const result = await agentApi("/api/auto/consent/withdraw", "POST", { phone });
          await sendText(sock, jid, result.updated ? "Cancelamento confirmado. Seu número foi removido dos contatos comerciais e dos lembretes pelo WhatsApp. O consentimento de e-mail permanece separado." : "Não há lembretes de cobrança ativos para este número.");
        } catch (error) {
          log("Falha ao registrar opt-out de cobrança: " + error.message);
          await sendText(sock, jid, "Não consegui registrar o cancelamento agora. Tente novamente mais tarde.");
        }
      }
      continue;
    }
    if (!ownerAllowed) continue;
    const sender = jid.split("@")[0];
    if (String(textMessage).trim().startsWith("/")) {
      try {
        if (await handleAdminCommand(sock, jid, textMessage)) continue;
      } catch (error) {
        await sendText(sock, jid, "Falha no comando: " + error.message);
        continue;
      }
    }
    try {
      const media = await downloadIncoming(message, sock);
      const prompt = [textMessage, media.text].filter(Boolean).join("\n\n").trim();
      if (!prompt && !media.attachments.length) continue;
      await askAgent(sock, jid, sender, prompt || "Analise a imagem anexada.", media.attachments);
    } catch (error) {
      await sendText(sock, jid, "Falha ao processar anexo: " + error.message);
    }
  }
});

log("Gateway iniciado. Mantenha este terminal aberto. Ctrl+C encerra o agente e a conexão.");
