import { mkdir, writeFile, readdir, readFile } from "node:fs/promises";
import { resolve, join, relative, extname } from "node:path";
import { randomUUID, randomBytes } from "node:crypto";

const text = value => String(value ?? "").replace(/[\u0000-\u001f]/g, " ").trim();
const html = value => text(value).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const slug = value => text(value).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,55) || "empresa";
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validPhone = value => /^\d{10,15}$/.test(String(value||"").replace(/\D/g,""));

export async function createBusinessSite(input = {}, work) {
  const businessName=text(input.businessName).slice(0,100), description=text(input.description).slice(0,1200);
  if(businessName.length<2||description.length<20)throw new Error("Informe o nome da empresa e uma descrição de pelo menos 20 caracteres.");
  const services=(Array.isArray(input.services)?input.services:[]).map(x=>text(x).slice(0,120)).filter(Boolean).slice(0,12);
  const phone=String(input.phone||"").replace(/\D/g,"").slice(0,15),email=text(input.email).slice(0,180);
  if(phone&&!validPhone(phone))throw new Error("WhatsApp inválido: use DDI + DDD + número.");
  if(email&&!validEmail(email))throw new Error("E-mail comercial inválido.");
  if(!phone&&!email)throw new Error("Informe WhatsApp ou e-mail para o botão de contato.");
  const title=html(text(input.title||businessName).slice(0,100)),tagline=html(text(input.tagline||"Atendimento profissional, com qualidade e confiança.").slice(0,150));
  const safeDescription=html(description),primary=/^#[0-9a-f]{6}$/i.test(input.primaryColor||"")?input.primaryColor:"#b8f36b";
  const accent=/^#[0-9a-f]{6}$/i.test(input.backgroundColor||"")?input.backgroundColor:"#101510";
  const id=randomUUID(),siteSlug=slug(input.slug||businessName)+"-"+id.slice(0,6);
  const contact=phone?"https://wa.me/"+phone+"?text="+encodeURIComponent("Olá! Gostaria de saber mais sobre "+businessName+"."):"mailto:"+encodeURIComponent(email);
  const serviceHtml=services.map((item,i)=>'<article class="service"><span>0'+(i+1)+'</span><h3>'+html(item)+'</h3><p>Uma solução pensada para atender você com atenção e profissionalismo.</p></article>').join("");
  const contactHtml=(phone?'<a href="https://wa.me/'+phone+'" rel="noopener">WhatsApp</a>':"")+(email?'<a href="mailto:'+html(email)+'">E-mail</a>':"");
  const document='<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="'+safeDescription.slice(0,155)+'"><meta name="theme-color" content="'+accent+'"><title>'+title+'</title><style>:root{color-scheme:dark;--bg:'+accent+';--fg:#f3f5ef;--muted:#a7b0a2;--accent:'+primary+'}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 Inter,system-ui,sans-serif}a{color:inherit;text-decoration:none}.wrap{width:min(1080px,calc(100% - 40px));margin:auto}header{padding:26px 0;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #ffffff18}.brand{font-weight:800;letter-spacing:-.04em}.pill{color:#111;background:var(--accent);padding:12px 19px;border-radius:999px;font-weight:750}.hero{padding:100px 0 90px;max-width:850px}.eyebrow{color:var(--accent);text-transform:uppercase;letter-spacing:.18em;font-size:12px;font-weight:800}.hero h1{font-size:clamp(42px,8vw,82px);line-height:1.02;letter-spacing:-.06em;margin:18px 0}.hero p{font-size:clamp(18px,2.5vw,22px);color:var(--muted);max-width:680px}.actions{display:flex;gap:12px;flex-wrap:wrap;margin-top:32px}.actions a{padding:14px 20px;border:1px solid #ffffff30;border-radius:999px}.actions a:first-child{background:var(--accent);color:#101510;border:0;font-weight:800}.section{padding:60px 0;border-top:1px solid #ffffff18}.section h2{font-size:clamp(28px,5vw,44px);letter-spacing:-.04em}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}.service{padding:25px;border:1px solid #ffffff20;border-radius:18px;background:#ffffff08}.service span{color:var(--accent);font-size:12px}.service p{color:var(--muted)}footer{padding:30px 0;color:var(--muted);border-top:1px solid #ffffff18}@media(max-width:600px){.hero{padding:72px 0}.pill{padding:9px 13px}}</style></head><body><header class="wrap"><a class="brand" href="#">'+title+'</a><a class="pill" href="'+contact+'">Fale conosco</a></header><main class="wrap"><section class="hero"><div class="eyebrow">Bem-vindo</div><h1>'+tagline+'</h1><p>'+safeDescription+'</p><div class="actions"><a href="'+contact+'">Solicitar atendimento</a><a href="#servicos">Conheça nossos serviços</a></div></section><section class="section" id="servicos"><div class="eyebrow">O que fazemos</div><h2>Soluções para você</h2><div class="grid">'+(serviceHtml||'<article class="service"><h3>Atendimento personalizado</h3><p>Entre em contato para conhecer nossas soluções.</p></article>')+'</div></section><section class="section"><div class="eyebrow">Vamos conversar</div><h2>Estamos prontos para atender.</h2><div class="actions">'+contactHtml+'</div></section></main><footer><div class="wrap">© '+new Date().getFullYear()+' '+title+'. Todos os direitos reservados.</div></footer></body></html>';
  const root=resolve(work,"generated-sites"),directory=resolve(root,siteSlug);
  await mkdir(directory,{recursive:true,mode:0o700});
  await writeFile(join(directory,"index.html"),document,{mode:0o600});
  await writeFile(join(directory,"site.json"),JSON.stringify({id,slug:siteSlug,businessName,createdAt:new Date().toISOString(),ownerDomain:input.domain||null},null,2),{mode:0o600});
  return {id,slug:siteSlug,businessName,directory:relative(resolve(work),directory),previewPath:relative(resolve(work),join(directory,"index.html")),files:["index.html"],contactUrl:contact};
}

async function collectFiles(root,dir=root){
  const out=[];
  for(const entry of await readdir(dir,{withFileTypes:true})){
    if(entry.isSymbolicLink())continue;
    const full=join(dir,entry.name);
    if(entry.isDirectory())out.push(...await collectFiles(root,full));
    else if(entry.isFile()&&extname(entry.name).toLowerCase()!==".json"){
      const path=relative(root,full).split("\\").join("/");
      if(path.split("/").some(part=>part===".."||part.startsWith(".")))continue;
      out.push({file:path,data:(await readFile(full)).toString("base64")});
    }
  }
  return out;
}
function safeSiteDirectory(work,relativePath){
  const root=resolve(work),dir=resolve(root,relativePath);
  if(!dir.startsWith(resolve(root,"generated-sites")+ (process.platform==="win32"?"\\":"/")))throw new Error("O site não pertence à pasta de sites gerados pelo NexCode.");
  return dir;
}
export async function deployVercelSite({work,siteDirectory,token,projectId,name,customDomain,fetchImpl=fetch}={}){
  if(!token||!projectId)throw new Error("Configure o token e o ID do projeto Vercel no painel.");
  const dir=safeSiteDirectory(work,siteDirectory),files=await collectFiles(dir);
  if(!files.some(f=>f.file==="index.html"))throw new Error("O site não contém index.html.");
  const response=await fetchImpl("https://api.vercel.com/v13/deployments",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({name:slug(name||"nexcode-client"),project:projectId,target:"production",files,projectSettings:{framework:null,buildCommand:null,outputDirectory:"."}}),signal:AbortSignal.timeout(120000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error?.message||"Falha ao publicar na Vercel (HTTP "+response.status+").");
  let domainResult=null;
  if(customDomain){
    const domain=String(customDomain).toLowerCase().replace(/\.$/,"");
    if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(domain))throw new Error("Domínio personalizado inválido.");
    const d=await fetchImpl("https://api.vercel.com/v10/projects/"+encodeURIComponent(projectId)+"/domains",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({name:domain}),signal:AbortSignal.timeout(20000)});
    domainResult=await d.json().catch(()=>({}));
    if(!d.ok&&d.status!==409)throw new Error(domainResult.error?.message||"Deploy publicado, mas não foi possível anexar o domínio.");
  }
  return {deploymentId:data.id,url:data.url?"https://"+data.url:null,readyState:data.readyState||"QUEUED",customDomain:domainResult};
}
export async function createCloudflareDnsRecord({zoneId,zoneName,token,recordName,type="CNAME",content,proxied=false,fetchImpl=fetch}={}){
  if(!zoneId||!zoneName||!token)throw new Error("Configure Zone ID, domínio da zona e API token Cloudflare.");
  const zone=String(zoneName).toLowerCase().replace(/\.$/,""),name=String(recordName||"").toLowerCase().replace(/\.$/,"");
  if(!name||!(name===zone||name.endsWith("."+zone)))throw new Error("O registro DNS precisa pertencer à zona autorizada do cliente.");
  if(!["A","AAAA","CNAME","TXT"].includes(type))throw new Error("Tipo DNS não permitido.");
  if(type==="CNAME"&&name===zone)throw new Error("Não crie CNAME no domínio raiz; use o registro recomendado pela Vercel.");
  const body={type,name,content:String(content||"").trim(),ttl:1,proxied:!!proxied&&type!=="TXT"};
  if(!body.content||body.content.length>2048)throw new Error("Conteúdo do registro DNS inválido.");
  const response=await fetchImpl("https://api.cloudflare.com/client/v4/zones/"+encodeURIComponent(zoneId)+"/dns_records",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data.success!==true)throw new Error(data.errors?.map(x=>x.message).join("; ")||"Cloudflare recusou o registro DNS.");
  return {id:data.result.id,type:data.result.type,name:data.result.name,content:data.result.content,proxied:data.result.proxied};
}
export async function createCpanelMailbox({host,username,token,email,password,quota=1024,fetchImpl=fetch}={}){
  const hostname=String(host||"").trim().toLowerCase();
  if(!/^[a-z0-9.-]+$/.test(hostname)||hostname.includes(".."))throw new Error("Host cPanel inválido.");
  if(!username||!token)throw new Error("Configure usuário e API token do cPanel.");
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email||""))throw new Error("Endereço de e-mail inválido.");
  if(!password||String(password).length<16)throw new Error("A senha inicial deve ter pelo menos 16 caracteres.");
  const url=new URL("https://"+hostname+":2083/execute/Email/add_pop");
  url.searchParams.set("email",String(email).split("@")[0]);url.searchParams.set("domain",String(email).split("@")[1]);
  url.searchParams.set("password",String(password));url.searchParams.set("quota",String(Math.max(1,Math.min(10240,Number(quota)||1024))));
  const response=await fetchImpl(url,{headers:{authorization:"cpanel "+username+":"+token,accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(30000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data.status!==1)throw new Error(data.errors?.join("; ")||"O cPanel não criou a caixa postal.");
  return {email,created:true,quotaMb:Number(quota)||1024,host:hostname,webmailUrl:"https://"+hostname+":2096"};
}
export function makeMailboxPassword(){return randomBytes(24).toString("base64url");}
