import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAutoModeStore, handleAutoCommand, isSensitiveAutoAction } from "./auto-mode.js";

const resources = [];
function makeStore(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "nexcode-auto-mode-"));
  const store = createAutoModeStore({ dbPath: join(dir, "auto.sqlite"), ...options });
  resources.push({ store, dir });
  return store;
}

afterEach(() => {
  for (const resource of resources.splice(0)) {
    resource.store.close();
    rmSync(resource.dir, { recursive: true, force: true });
  }
});

describe("persistent Auto Mode", () => {
  it("starts in manual mode and persists the control state", () => {
    const store = makeStore();
    expect(store.getStatus().enabled).toBe(false);
    store.setControl("on");
    expect(store.getStatus().enabled).toBe(true);
  });

  it("separates prospecting control from recurring billing", async () => {
    const store = makeStore();
    const client = store.createClient({
      name: "Cliente de teste",
      email: "financeiro@example.com",
      billingConsent: true,
      billingChannels: ["email"]
    });
    store.createContract({
      clientId: client.id,
      description: "Manutenção mensal",
      amountCents: 10000,
      currency: "BRL",
      billingPeriodDays: 30,
      nextDueAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      accepted: true,
      acceptedAt: new Date().toISOString()
    });
    expect(store.listInvoices()).toHaveLength(1);
    store.setControl("off");
    expect(store.getStatus().enabled).toBe(false);
    expect(store.getStatus().activeContracts).toBe(1);
    expect(store.listJobs()).toHaveLength(1);
  });

  it("requires explicit contract acceptance", () => {
    const store = makeStore();
    const client = store.createClient({ name: "Cliente", email: "cliente@example.com", billingConsent: true, billingChannels: ["email"] });
    expect(() => store.createContract({
      clientId: client.id,
      description: "Plano mensal",
      amountCents: 10000,
      nextDueAt: new Date().toISOString()
    })).toThrow(/aceite explícito/);
  });

  it("rejects duplicate leads and requires a public HTTPS source", () => {
    const store = makeStore();
    const input = {
      companyName: "Empresa Exemplo",
      website: "https://example.com",
      sourceUrl: "https://example.com/contact",
      opportunityReason: "Site desatualizado",
      dedupeKey: "example.com"
    };
    expect(store.createLead(input).company_name).toBe("Empresa Exemplo");
    expect(() => store.createLead(input)).toThrow(/duplicado/);
    expect(() => store.createLead({ ...input, sourceUrl: "http://example.com" })).toThrow(/HTTPS/);
  });

  it("creates approvals with single-use decisions", () => {
    const store = makeStore();
    const approval = store.requestApproval({
      action: "publish_paid_site",
      risk: "sensitive",
      summary: "Publicar site com custo de hospedagem"
    });
    expect(store.decideApproval(approval.id, "approved").status).toBe("approved");
    expect(() => store.decideApproval(approval.id, "approved")).toThrow(/não está mais pendente/);
  });

  it("formats owner commands and reports missing sales adapters honestly", async () => {
    const store = makeStore();
    expect(await handleAutoCommand(store, "/auto")).toContain("DESLIGADA");
    expect(await handleAutoCommand(store, "/auto on")).toContain("envio comercial autorizado");
    expect(store.getStatus().enabled).toBe(true);
    expect(await handleAutoCommand(store, "/auto off")).toContain("desligado");
  });

  it("marks financial, contractual and irreversible actions as sensitive", () => {
    expect(isSensitiveAutoAction("create_payment")).toBe(true);
    expect(isSensitiveAutoAction("sign_contract")).toBe(true);
    expect(isSensitiveAutoAction("summarize_public_website", "normal")).toBe(false);
  });

  it("runs registered durable jobs and records completion", async () => {
    const store = makeStore({ handlers: { "demo.test": async payload => expect(payload.value).toBe(42) } });
    const job = store.enqueueJob({ kind: "demo.test", payload: { value: 42 }, runAt: new Date(Date.now() - 1000).toISOString() });
    await store.runOnce();
    expect(store.listJobs()[0].status).toBe("succeeded");
    expect(store.listJobs()[0].id).toBe(job.id);
  });

  it("blocks unavailable adapters and requeues only after an adapter is registered", async () => {
    const store = makeStore();
    const job = store.enqueueJob({ kind: "billing.reminder", payload: { invoiceId: "invoice-test" }, runAt: new Date(Date.now() - 1000).toISOString() });
    await store.runOnce();
    expect(store.listJobs()[0].status).toBe("blocked");
    store.addHandler("billing.reminder", async payload => expect(payload.invoiceId).toBe("invoice-test"));
    await store.runOnce();
    expect(store.listJobs()[0].status).toBe("succeeded");
    expect(store.listJobs()[0].id).toBe(job.id);
  });

  it("schedules one daily prospecting scan only after Auto Mode is enabled", async () => {
    let scans = 0;
    const store = makeStore({ handlers: { "prospecting.scan": async () => { scans++; } } });
    await store.runOnce();
    expect(store.listJobs()).toHaveLength(0);
    store.setControl("on");
    expect(store.listJobs()).toHaveLength(1);
    await store.runOnce();
    expect(scans).toBe(1);
    expect(store.listJobs()[0].status).toBe("succeeded");
    await store.runOnce();
    expect(store.listJobs()).toHaveLength(1);
  });
});


describe("billing consent controls", () => {
  it("normalizes client phone numbers and withdraws WhatsApp billing consent", () => {
    const store = createAutoModeStore({ dbPath: ":memory:", intervalMs: 100000 });
    const client = store.createClient({
      name: "Cliente de teste", email: "cliente@example.com", phone: "+55 (62) 99999-0000",
      billingConsent: true, billingChannels: ["email", "whatsapp"]
    });
    expect(client.phone).toBe("5562999990000");
    const lead = store.createLead({ companyName: "Lead de teste", sourceUrl: "https://example.org", opportunityReason: "Contato autorizado", contactPhone: "+55 62 99999-0000", contactPermission: "consented", contactPermissionEvidence: "Consentimento documentado." });
    const result = store.withdrawWhatsAppConsent("55 62 99999-0000");
    expect(result.updated).toBe(2);
    const updated = store.listClients().find(item => item.id === client.id);
    expect(updated.billing_consent).toBe(true);
    expect(updated.billing_channels).toEqual(["email"]);
    expect(store.getLead(lead.id).contact_permission).toBe("consented");
    expect(store.getLead(lead.id).contact_opt_out_channels).toEqual(["whatsapp"]);
    store.close();
  });
});


describe("lead contact permission", () => {
  it("requires evidence, allows owner update, and permanently blocks opt-out leads", () => {
    const store = createAutoModeStore({ dbPath: ":memory:", intervalMs: 100000 });
    const lead = store.createLead({ companyName: "Empresa de teste", sourceUrl: "https://example.com", opportunityReason: "Site desatualizado" });
    expect(() => store.updateLeadContact(lead.id, { contactPermission: "consented" })).toThrow("evidência");
    const updated = store.updateLeadContact(lead.id, {
      contactName: "Contato", contactEmail: "contato@example.com", contactPhone: "+55 (62) 99999-0000",
      contactPermission: "consented", contactPermissionEvidence: "Formulário de contato enviado em 2026-12-10."
    });
    expect(updated.contact_permission).toBe("consented");
    expect(updated.contact_permission_evidence).toContain("Formulário");
    const blocked = store.optOutLead(lead.id);
    expect(blocked.contact_permission).toBe("opted_out");
    expect(blocked.opt_out_at).toBeTruthy();
    expect(() => store.updateLeadContact(lead.id, { contactPermission: "consented", contactPermissionEvidence: "Novo" })).toThrow("opt-out");
    store.close();
  });
});


describe("outreach approvals", () => {
  it("queues external contact only after owner approval and permission revalidation", () => {
    const store = createAutoModeStore({ dbPath: ":memory:", intervalMs: 100000 });
    const lead = store.createLead({
      companyName: "Empresa autorizada", sourceUrl: "https://example.net", opportunityReason: "Site sem versão mobile",
      contactEmail: "contato@example.net", contactPermission: "consented",
      contactPermissionEvidence: "Formulário de contato enviado em 2026-12-01."
    });
    const approval = store.requestApproval({
      action: "outreach.send", risk: "sensitive", summary: "Enviar primeiro contato",
      details: { leadId: lead.id, channel: "email", recipient: lead.contact_email, subject: "Proposta", message: "Olá, podemos conversar?" }
    });
    const decision = store.decideApproval(approval.id, "approved", "owner");
    expect(decision.status).toBe("approved");
    expect(decision.queuedJobId).toBeTruthy();
    expect(store.listJobs({ status: "all" }).some(job => job.kind === "outreach.send" && job.id === decision.queuedJobId)).toBe(true);
    store.close();
  });

  it("refuses approval when the lead has no documented permission", () => {
    const store = createAutoModeStore({ dbPath: ":memory:", intervalMs: 100000 });
    const lead = store.createLead({ companyName: "Empresa sem permissão", sourceUrl: "https://example.org", opportunityReason: "Oportunidade" });
    const approval = store.requestApproval({
      action: "outreach.send", risk: "sensitive", summary: "Contato não autorizado",
      details: { leadId: lead.id, channel: "email", message: "Olá" }
    });
    expect(() => store.decideApproval(approval.id, "approved", "owner")).toThrow("permissão documentada");
    store.close();
  });
});


describe("channel-specific outreach opt-out", () => {
  it("refuses to approve WhatsApp while preserving email permission", () => {
    const store = createAutoModeStore({ dbPath: ":memory:", intervalMs: 100000 });
    const lead = store.createLead({
      companyName: "Empresa com canal bloqueado", sourceUrl: "https://example.com/contato",
      opportunityReason: "Oportunidade", contactPhone: "5562999990000",
      contactEmail: "contato@example.com", contactPermission: "consented",
      contactPermissionEvidence: "Consentimento documentado."
    });
    store.withdrawWhatsAppConsent(lead.contact_phone);
    const approval = store.requestApproval({
      action: "outreach.send", risk: "sensitive", summary: "WhatsApp bloqueado",
      details: { leadId: lead.id, channel: "whatsapp", recipient: lead.contact_phone, message: "Olá" }
    });
    expect(() => store.decideApproval(approval.id, "approved", "owner")).toThrow("cancelou este canal");
    expect(store.getLead(lead.id).contact_permission).toBe("consented");
    expect(store.getLead(lead.id).contact_opt_out_channels).toEqual(["whatsapp"]);
    store.close();
  });
});

describe("approved business fulfillment jobs",()=>{
  it("queues site publishing only after owner approval",()=>{
    const store=makeStore();
    const approval=store.requestApproval({action:"site.publish",risk:"sensitive",summary:"Publicar site",details:{siteDirectory:"generated-sites/cliente"}});
    expect(store.listJobs({status:"all"})).toHaveLength(0);
    const decision=store.decideApproval(approval.id,"approved","owner");
    expect(decision.queuedJobId).toBeTruthy();
    expect(store.listJobs({status:"all"})[0].kind).toBe("site.publish");
  });
  it("queues DNS and mailbox provisioning only after explicit approval",()=>{
    const store=makeStore();
    for(const action of ["domain.dns.create","email.mailbox.create"]){
      const approval=store.requestApproval({action,risk:"sensitive",summary:action,details:{resource:"client"}});
      expect(store.decideApproval(approval.id,"approved","owner").queuedJobId).toBeTruthy();
    }
    expect(store.listJobs({status:"all"}).map(job=>job.kind).sort()).toEqual(["domain.dns.create","email.mailbox.create"]);
  });
  it("does not enqueue a rejected sensitive operation",()=>{
    const store=makeStore();
    const approval=store.requestApproval({action:"site.publish",risk:"sensitive",summary:"Publicar",details:{}});
    store.decideApproval(approval.id,"rejected","owner");
    expect(store.listJobs({status:"all"})).toHaveLength(0);
  });
});
