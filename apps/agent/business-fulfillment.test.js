import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBusinessSite, deployVercelSite, createCloudflareDnsRecord, makeMailboxPassword } from "./business-fulfillment.js";

const dirs=[];
function workspace(){const dir=mkdtempSync(join(tmpdir(),"nexcode-sites-"));dirs.push(dir);return dir}
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true})});

describe("business fulfillment",()=>{
 it("creates an escaped responsive Portuguese client site inside generated-sites",async()=>{
  const work=workspace(),site=await createBusinessSite({businessName:"Oficina <Teste>",description:"Serviços de manutenção e atendimento especializado para seu veículo.",phone:"5562999990000",services:["Revisão","Freios"]},work);
  expect(site.directory).toMatch(/^generated-sites\//);
  const html=readFileSync(join(work,site.directory,"index.html"),"utf8");
  expect(html).toContain("Oficina &lt;Teste&gt;");
  expect(html).toContain("https://wa.me/5562999990000");
  expect(html).toContain("Revisão");
 });
 it("requires a usable contact channel and valid business description",async()=>{
  await expect(createBusinessSite({businessName:"Empresa",description:"Descrição longa e suficiente para validar a criação do site."},workspace())).rejects.toThrow("WhatsApp ou e-mail");
 });
 it("publishes only generated site directories through Vercel API",async()=>{
  const work=workspace(),site=await createBusinessSite({businessName:"Teste",description:"Descrição completa para uma empresa de demonstração.",email:"teste@example.com"},work);
  let request;
  const result=await deployVercelSite({work,siteDirectory:site.directory,token:"test-token",projectId:"prj_test",fetchImpl:async(url,options)=>{request={url,body:JSON.parse(options.body)};return new Response(JSON.stringify({id:"dpl_test",url:"example.vercel.app",readyState:"READY"}),{status:200})}});
  expect(request.url).toBe("https://api.vercel.com/v13/deployments");
  expect(request.body.files.some(file=>file.file==="index.html")).toBe(true);
  expect(result.url).toBe("https://example.vercel.app");
  await expect(deployVercelSite({work,siteDirectory:"../../etc",token:"x",projectId:"p",fetchImpl:async()=>new Response("{}") })).rejects.toThrow("pasta de sites gerados");
 });
 it("restricts Cloudflare DNS writes to the configured client zone",async()=>{
  let sent;
  const result=await createCloudflareDnsRecord({zoneId:"zone123",zoneName:"cliente.com.br",token:"token",recordName:"www.cliente.com.br",type:"CNAME",content:"cname.vercel-dns.com",fetchImpl:async(url,options)=>{sent=JSON.parse(options.body);return new Response(JSON.stringify({success:true,result:{id:"dns123",...sent}}),{status:200})}});
  expect(result.id).toBe("dns123");expect(sent.name).toBe("www.cliente.com.br");
  await expect(createCloudflareDnsRecord({zoneId:"zone123",zoneName:"cliente.com.br",token:"token",recordName:"evil.com",type:"A",content:"1.2.3.4",fetchImpl:async()=>new Response("{}")})).rejects.toThrow("pertencer à zona");
  await expect(createCloudflareDnsRecord({zoneId:"zone123",zoneName:"cliente.com.br",token:"token",recordName:"www.cliente.com.br",type:"MX",content:"mail.cliente.com.br",fetchImpl:async()=>new Response("{}")})).rejects.toThrow("Tipo DNS");
 });
 it("generates a high-entropy mailbox password",()=>{const value=makeMailboxPassword();expect(value.length).toBeGreaterThan(30)});
});
