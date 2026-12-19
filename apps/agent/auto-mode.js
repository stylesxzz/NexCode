import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

const isoNow = () => new Date().toISOString();
const asJson = value => JSON.stringify(value ?? {});
const parseJson = value => { try { return JSON.parse(value || "{}"); } catch { return {}; } };
const dayMs = 24 * 60 * 60 * 1000;

function dateIso(value, label) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) throw new Error(label + " precisa ser uma data válida.");
  return date.toISOString();
}

function publicRow(row) {
  if (!row) return null;
  const result = { ...row };
  for (const key of ["payload_json", "details_json", "billing_channels_json", "consents_json", "contact_opt_out_channels_json"]) {
    if (key in result) {
      const target = key.replace("_json", "");
      result[target] = parseJson(result[key]);
      delete result[key];
    }
  }
  for (const key of ["auto_enabled", "paused", "kill_switch", "marketing_consent", "billing_consent"]) {
    if (key in result) result[key] = Boolean(result[key]);
  }
  return result;
}

export function createAutoModeStore({
  dbPath,
  handlers = {},
  intervalMs = 5000,
  workerId = "nexcode-" + randomUUID(),
  onError = error => process.emitWarning(error)
} = {}) {
  if (!dbPath) throw new Error("dbPath é obrigatório para o armazenamento do Auto Mode.");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS auto_control (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      auto_enabled INTEGER NOT NULL DEFAULT 0,
      paused INTEGER NOT NULL DEFAULT 0,
      kill_switch INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    INSERT OR IGNORE INTO auto_control(id, updated_at) VALUES (1, datetime('now'));
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      run_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      idempotency_key TEXT UNIQUE,
      locked_by TEXT,
      lease_until TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_due_idx ON jobs(status, run_at);
    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      company_name TEXT NOT NULL,
      website TEXT,
      source_url TEXT NOT NULL,
      opportunity_reason TEXT NOT NULL,
      contact_name TEXT,
      contact_email TEXT,
      contact_phone TEXT,
      contact_permission TEXT NOT NULL DEFAULT 'unknown',
      opt_out_at TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      dedupe_key TEXT NOT NULL UNIQUE
    );
    CREATE INDEX IF NOT EXISTS leads_status_idx ON leads(status, created_at);
    CREATE TABLE IF NOT EXISTS clients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      billing_consent INTEGER NOT NULL DEFAULT 0,
      billing_channels_json TEXT NOT NULL DEFAULT '[]',
      asaas_customer_id TEXT,
      consent_at TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contracts (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id),
      description TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'BRL',
      billing_period_days INTEGER NOT NULL DEFAULT 30,
      next_due_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      accepted_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS contracts_due_idx ON contracts(status, next_due_at);
    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      contract_id TEXT NOT NULL REFERENCES contracts(id),
      due_at TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled',
      provider_reference TEXT,
      payment_url TEXT,
      pix_payload TEXT,
      pix_encoded_image TEXT,
      created_at TEXT NOT NULL,
      paid_at TEXT,
      UNIQUE(contract_id, due_at)
    );
    CREATE INDEX IF NOT EXISTS invoices_status_idx ON invoices(status, due_at);
    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      risk TEXT NOT NULL,
      summary TEXT NOT NULL,
      details_json TEXT NOT NULL,
      amount_cents INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      requested_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      decided_at TEXT,
      decision_note TEXT
    );
    CREATE INDEX IF NOT EXISTS approvals_pending_idx ON approvals(status, expires_at);
    CREATE TABLE IF NOT EXISTS outreach_events (
      id TEXT PRIMARY KEY,
      lead_id TEXT NOT NULL REFERENCES leads(id),
      channel TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      sent_at TEXT,
      provider_message_id TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(lead_id, channel, content_hash)
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_created_idx ON audit_events(created_at);
    CREATE TABLE IF NOT EXISTS provider_events (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      event_type TEXT NOT NULL,
      resource_id TEXT,
      processed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_deliveries (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL REFERENCES invoices(id),
      channel TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'sending',
      provider_message_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      sent_at TEXT,
      UNIQUE(invoice_id, channel)
    );
  `);
  const ensureColumn = (table, column, declaration) => {
    const existing = new Set(db.prepare("PRAGMA table_info(" + table + ")").all().map(row => row.name));
    if (!existing.has(column)) db.exec("ALTER TABLE " + table + " ADD COLUMN " + column + " " + declaration);
  };
  ensureColumn("clients", "asaas_customer_id", "TEXT");
  ensureColumn("leads", "contact_permission_evidence", "TEXT");
  ensureColumn("leads", "contact_opt_out_channels_json", "TEXT DEFAULT '[]'");
  ensureColumn("invoices", "payment_url", "TEXT");
  ensureColumn("invoices", "pix_payload", "TEXT");
  ensureColumn("invoices", "pix_encoded_image", "TEXT");

  let timer = null;
  let tickRunning = false;
  let closed = false;
  const handlerMap = new Map(Object.entries(handlers));

  const audit = (actor, action, targetType, targetId, details = {}) => {
    db.prepare(`INSERT INTO audit_events(id, actor, action, target_type, target_id, details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), actor || "owner", action, targetType, targetId || null, asJson(details), isoNow());
  };

  const enqueueJob = ({ kind, payload = {}, runAt = isoNow(), idempotencyKey, maxAttempts = 5 }) => {
    const id = randomUUID();
    try {
      db.prepare(`INSERT INTO jobs(id, kind, payload_json, status, run_at, max_attempts, idempotency_key, created_at, updated_at)
        VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?)`).run(id, kind, asJson(payload), dateIso(runAt, "runAt"), maxAttempts, idempotencyKey || null, isoNow(), isoNow());
    } catch (error) {
      if (String(error.message).includes("UNIQUE")) {
        const existing = idempotencyKey ? db.prepare("SELECT * FROM jobs WHERE idempotency_key=?").get(idempotencyKey) : null;
        if (existing) return publicRow(existing);
      }
      throw error;
    }
    audit("scheduler", "job.queued", "job", id, { kind, idempotencyKey: idempotencyKey || null });
    return publicRow(db.prepare("SELECT * FROM jobs WHERE id=?").get(id));
  };

  const scheduleProspectingScan = () => {
    const control = db.prepare("SELECT auto_enabled, paused, kill_switch FROM auto_control WHERE id=1").get();
    if (!control?.auto_enabled || control.paused || control.kill_switch || !handlerMap.has("prospecting.scan")) return false;
    const dateKey = new Date().toISOString().slice(0, 10);
    const key = "prospecting-scan:" + dateKey;
    if (db.prepare("SELECT 1 FROM jobs WHERE idempotency_key=?").get(key)) return false;
    enqueueJob({ kind: "prospecting.scan", payload: { dateKey }, runAt: isoNow(), idempotencyKey: key, maxAttempts: 3 });
    return true;
  };

  const scheduleBillingReminders = () => {
    const now = Date.now();
    const horizon = now + 3 * dayMs;
    const contracts = db.prepare("SELECT * FROM contracts WHERE status='active'").all();
    let created = 0;
    for (const contract of contracts) {
      const due = new Date(contract.next_due_at).getTime();
      if (!Number.isFinite(due) || due > horizon) continue;
      const dueAt = new Date(due).toISOString();
      const invoiceId = randomUUID();
      db.prepare(`INSERT OR IGNORE INTO invoices(id, contract_id, due_at, amount_cents, currency, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'scheduled', ?)`).run(invoiceId, contract.id, dueAt, contract.amount_cents, contract.currency, isoNow());
      const invoice = db.prepare("SELECT * FROM invoices WHERE contract_id=? AND due_at=?").get(contract.id, dueAt);
      if (!invoice || invoice.status === "paid" || invoice.status === "cancelled") continue;
      const runAt = new Date(Math.max(now, due - 3 * dayMs)).toISOString();
      const before = db.prepare("SELECT id FROM jobs WHERE idempotency_key=?").get("billing-reminder:" + invoice.id);
      if (!before) {
        enqueueJob({
          kind: "billing.reminder",
          payload: { invoiceId: invoice.id, contractId: contract.id, clientId: contract.client_id, dueAt, amountCents: contract.amount_cents, currency: contract.currency },
          runAt,
          idempotencyKey: "billing-reminder:" + invoice.id
        });
        created++;
      }
    }
    return created;
  };

  const expireApprovals = () => {
    db.prepare("UPDATE approvals SET status='expired', decided_at=? WHERE status='pending' AND expires_at<=?")
      .run(isoNow(), isoNow());
  };

  const recoverExpiredLeases = () => {
    db.prepare(`UPDATE jobs SET status=CASE WHEN attempts>=max_attempts THEN 'failed' ELSE 'queued' END,
      locked_by=NULL, lease_until=NULL, run_at=?, updated_at=?, last_error='Worker reiniciado; lease expirado.'
      WHERE status='running' AND lease_until<=?`).run(isoNow(), isoNow(), isoNow());
  };

  const runJobs = async (limit = 5) => {
    let handled = 0;
    while (!closed && handled < limit) {
      const candidate = db.prepare("SELECT * FROM jobs WHERE status IN ('queued','retry') AND run_at<=? ORDER BY run_at, created_at LIMIT 1").get(isoNow());
      if (!candidate) break;
      const handler = handlerMap.get(candidate.kind);
      if (!handler) {
        db.prepare("UPDATE jobs SET status='blocked', last_error=?, updated_at=? WHERE id=? AND status IN ('queued','retry')")
          .run("Conector/worker não configurado para " + candidate.kind + ".", isoNow(), candidate.id);
        handled++;
        continue;
      }
      const leaseUntil = new Date(Date.now() + 2 * 60 * 1000).toISOString();
      const claimed = db.prepare(`UPDATE jobs SET status='running', attempts=attempts+1, locked_by=?, lease_until=?, updated_at=?
        WHERE id=? AND status IN ('queued','retry')`).run(workerId, leaseUntil, isoNow(), candidate.id);
      if (!claimed.changes) continue;
      handled++;
      try {
        const payload = parseJson(candidate.payload_json);
        await handler(payload, { job: publicRow(candidate), store: api });
        db.prepare("UPDATE jobs SET status='succeeded', locked_by=NULL, lease_until=NULL, last_error=NULL, updated_at=? WHERE id=?")
          .run(isoNow(), candidate.id);
        if (candidate.kind === "billing.reminder") {
          const invoiceId = payload.invoiceId;
          db.prepare("UPDATE invoices SET status='awaiting_payment' WHERE id=? AND status='scheduled'").run(invoiceId);
        }
        audit("worker", "job.succeeded", "job", candidate.id, { kind: candidate.kind });
      } catch (error) {
        const attempts = candidate.attempts + 1;
        const failed = attempts >= candidate.max_attempts;
        const delay = Math.min(60 * 60 * 1000, 1000 * 2 ** Math.min(attempts, 12));
        db.prepare(`UPDATE jobs SET status=?, run_at=?, locked_by=NULL, lease_until=NULL, last_error=?, updated_at=? WHERE id=?`)
          .run(failed ? "failed" : "retry", new Date(Date.now() + delay).toISOString(), String(error?.message || error).slice(0, 1500), isoNow(), candidate.id);
        audit("worker", failed ? "job.failed" : "job.retry", "job", candidate.id, { kind: candidate.kind, error: String(error?.message || error).slice(0, 500) });
      }
    }
    return handled;
  };

  const tick = async () => {
    if (closed || tickRunning) return;
    tickRunning = true;
    try {
      scheduleBillingReminders();
      scheduleProspectingScan();
      expireApprovals();
      recoverExpiredLeases();
      await runJobs();
    } catch (error) { onError(error); }
    finally { tickRunning = false; }
  };

  const api = {
    getStatus() {
      const control = db.prepare("SELECT * FROM auto_control WHERE id=1").get();
      const counts = db.prepare("SELECT status, COUNT(*) AS count FROM jobs GROUP BY status").all();
      const contracts = db.prepare("SELECT COUNT(*) AS count FROM contracts WHERE status='active'").get().count;
      const pendingApprovals = db.prepare("SELECT COUNT(*) AS count FROM approvals WHERE status='pending'").get().count;
      return {
        enabled: Boolean(control.auto_enabled),
        paused: Boolean(control.paused),
        killSwitch: Boolean(control.kill_switch),
        updatedAt: control.updated_at,
        jobs: Object.fromEntries(counts.map(row => [row.status, row.count])),
        activeContracts: contracts,
        pendingApprovals,
        billingIndependent: true,
        billingReminderHandlerConfigured: handlerMap.has("billing.reminder"),
        prospectingHandlerConfigured: handlerMap.has("prospecting.scan"),
        outreachHandlerConfigured: handlerMap.has("outreach.send"),
        autonomousSalesReady: handlerMap.has("prospecting.scan") && handlerMap.has("outreach.send")
      };
    },
    setControl(action, actor = "owner") {
      const current = db.prepare("SELECT * FROM auto_control WHERE id=1").get();
      let enabled = Boolean(current.auto_enabled), paused = Boolean(current.paused), kill = Boolean(current.kill_switch);
      if (action === "on") { enabled = true; paused = false; kill = false; }
      else if (action === "off") { enabled = false; paused = false; }
      else if (action === "pause") { if (!enabled) throw new Error("O Auto Mode já está desligado."); paused = true; }
      else if (action === "resume") { if (!enabled) throw new Error("Ative o Auto Mode antes de retomar."); if (kill) throw new Error("O kill switch está ativo. Use /auto on após revisar a configuração."); paused = false; }
      else if (action === "stop") { enabled = false; paused = false; kill = true; }
      else if (action === "status") return this.getStatus();
      else throw new Error("Ação inválida. Use on, off, pause, resume, stop ou status.");
      db.prepare("UPDATE auto_control SET auto_enabled=?, paused=?, kill_switch=?, updated_at=? WHERE id=1")
        .run(Number(enabled), Number(paused), Number(kill), isoNow());
      audit(actor, "auto." + action, "auto_control", "1", { enabled, paused, killSwitch: kill });
      if (action === "on" || action === "resume") scheduleProspectingScan();
      return this.getStatus();
    },
    createLead(input, actor = "owner") {
      const name = String(input.companyName || "").trim();
      const sourceUrl = String(input.sourceUrl || "").trim();
      const reason = String(input.opportunityReason || "").trim();
      const permission = String(input.contactPermission || "unknown");
      const permissionEvidence = String(input.contactPermissionEvidence || "").trim().slice(0, 1000);
      const contactEmail = String(input.contactEmail || "").trim().slice(0, 254);
      if (contactEmail && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(contactEmail)) throw new Error("E-mail de contato inválido; informe apenas um destinatário.");
      if (!name || !sourceUrl || !reason) throw new Error("Informe companyName, sourceUrl e opportunityReason.");
      if (!["unknown", "consented", "documented_legitimate_interest"].includes(permission)) throw new Error("Permissão de contato inválida.");
      if (permission !== "unknown" && !permissionEvidence) throw new Error("Registre a evidência da permissão antes de autorizar contato.");
      const parsed = new URL(sourceUrl);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("sourceUrl precisa ser HTTPS público.");
      const website = String(input.website || "").trim();
      const dedupeKey = (input.dedupeKey || parsed.hostname.toLowerCase() || name.toLowerCase()).toString().slice(0, 300);
      const id = randomUUID(), now = isoNow();
      try {
        db.prepare(`INSERT INTO leads(id, company_name, website, source_url, opportunity_reason, contact_name, contact_email,
          contact_phone, contact_permission, contact_permission_evidence, status, notes, created_at, updated_at, dedupe_key)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)`).run(
          id, name.slice(0, 180), website || null, parsed.toString(), reason.slice(0, 1000),
          String(input.contactName || "").trim().slice(0, 180) || null, contactEmail || null, String(input.contactPhone || "").replace(/\D/g, "").slice(0, 20) || null,
          permission, permissionEvidence || null, String(input.notes || "").slice(0, 2000), now, now, dedupeKey
        );
      } catch (error) { if (String(error.message).includes("UNIQUE")) throw new Error("Lead duplicado: domínio ou identificador já cadastrado."); throw error; }
      audit(actor, "lead.created", "lead", id, { companyName: name });
      return publicRow(db.prepare("SELECT * FROM leads WHERE id=?").get(id));
    },
    getLead(id) {
      return publicRow(db.prepare("SELECT * FROM leads WHERE id=?").get(String(id || "")));
    },
    updateLeadContact(id, input = {}, actor = "owner") {
      const lead = db.prepare("SELECT * FROM leads WHERE id=?").get(String(id || ""));
      if (!lead) throw new Error("Lead não encontrado.");
      if (lead.contact_permission === "opted_out" || lead.opt_out_at) throw new Error("Este lead solicitou opt-out e não pode ser reativado por esta tela.");
      const permission = String(input.contactPermission || "unknown");
      const evidence = String(input.contactPermissionEvidence || "").trim().slice(0, 1000);
      if (!["unknown", "consented", "documented_legitimate_interest"].includes(permission)) throw new Error("Permissão de contato inválida.");
      if (permission !== "unknown" && !evidence) throw new Error("Registre a evidência da permissão antes de autorizar contato.");
      const email = String(input.contactEmail || "").trim().slice(0, 254) || null;
      if (email && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)) throw new Error("E-mail de contato inválido; informe apenas um destinatário.");
      const phone = String(input.contactPhone || "").replace(/\D/g, "").slice(0, 20) || null;
      db.prepare("UPDATE leads SET contact_name=?, contact_email=?, contact_phone=?, contact_permission=?, contact_permission_evidence=?, updated_at=? WHERE id=?")
        .run(String(input.contactName || "").trim().slice(0, 180) || null, email, phone, permission, evidence || null, isoNow(), lead.id);
      audit(actor, "lead.contact_permission_updated", "lead", lead.id, { permission, hasEvidence: Boolean(evidence) });
      return this.getLead(lead.id);
    },
    optOutLead(id, actor = "owner") {
      const lead = db.prepare("SELECT * FROM leads WHERE id=?").get(String(id || ""));
      if (!lead) throw new Error("Lead não encontrado.");
      db.prepare("UPDATE leads SET contact_permission='opted_out', opt_out_at=?, status='opted_out', updated_at=? WHERE id=?")
        .run(isoNow(), isoNow(), lead.id);
      audit(actor, "lead.contact_opted_out", "lead", lead.id, { companyName: lead.company_name });
      return this.getLead(lead.id);
    },
    beginOutreach({ leadId, channel, contentHash }) {
      const lead = db.prepare("SELECT * FROM leads WHERE id=?").get(String(leadId || ""));
      if (!lead) throw new Error("Lead não encontrado.");
      if (!["consented", "documented_legitimate_interest"].includes(lead.contact_permission) || !lead.contact_permission_evidence || lead.opt_out_at) {
        throw new Error("Contato bloqueado: permissão documentada ausente ou lead opt-out.");
      }
      if (!["email", "whatsapp"].includes(channel)) throw new Error("Canal de contato inválido.");
      if (parseJson(lead.contact_opt_out_channels_json).includes(channel)) throw new Error("O lead cancelou este canal de contato.");
      const id = randomUUID(), now = isoNow();
      db.prepare("INSERT INTO outreach_events(id, lead_id, channel, content_hash, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?) ON CONFLICT(lead_id,channel,content_hash) DO NOTHING")
        .run(id, lead.id, channel, String(contentHash || ""), now);
      const event = db.prepare("SELECT * FROM outreach_events WHERE lead_id=? AND channel=? AND content_hash=?").get(lead.id, channel, String(contentHash || ""));
      if (event.status === "sent") return { duplicate: true, event: publicRow(event) };
      db.prepare("UPDATE outreach_events SET status='pending' WHERE id=? AND status<>'sent'").run(event.id);
      return { duplicate: false, event: publicRow(event), lead: publicRow(lead) };
    },
    finishOutreach({ leadId, channel, contentHash, providerMessageId, error } = {}) {
      const status = error ? "failed" : "sent";
      db.prepare("UPDATE outreach_events SET status=?, sent_at=?, provider_message_id=? WHERE lead_id=? AND channel=? AND content_hash=?")
        .run(status, error ? null : isoNow(), providerMessageId ? String(providerMessageId).slice(0, 240) : null, String(leadId || ""), String(channel || ""), String(contentHash || ""));
      if (!error) db.prepare("UPDATE leads SET status='contacted', updated_at=? WHERE id=? AND status NOT IN ('opted_out','won','lost')").run(isoNow(), String(leadId || ""));
      audit("worker", error ? "lead.outreach_failed" : "lead.outreach_sent", "lead", leadId, { channel, contentHash, error: error || null });
      return true;
    },
    listLeads({ limit = 50, status } = {}) {
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
      return (status
        ? db.prepare("SELECT * FROM leads WHERE status=? ORDER BY created_at DESC LIMIT ?").all(status, safeLimit)
        : db.prepare("SELECT * FROM leads ORDER BY created_at DESC LIMIT ?").all(safeLimit)).map(publicRow);
    },
    countLeadsCreatedSince(isoDate) {
      const result = db.prepare("SELECT COUNT(*) AS count FROM leads WHERE created_at>=?").get(dateIso(isoDate, "isoDate"));
      return Number(result.count || 0);
    },
    createClient(input, actor = "owner") {
      const name = String(input.name || "").trim();
      const email = String(input.email || "").trim();
      const phone = String(input.phone || "").replace(/\D/g, "");
      if (!name || (!email && !phone)) throw new Error("Informe nome e pelo menos e-mail ou telefone.");
      const channels = Array.isArray(input.billingChannels) ? [...new Set(input.billingChannels.filter(x => ["email", "whatsapp"].includes(x)))] : [];
      const consent = input.billingConsent === true;
      if (consent && !channels.length) throw new Error("Informe o canal autorizado para lembretes de cobrança.");
      const id = randomUUID(), now = isoNow();
      db.prepare(`INSERT INTO clients(id, name, email, phone, billing_consent, billing_channels_json, consent_at, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run(id, name.slice(0, 180), email || null, phone || null, Number(consent), asJson(channels), consent ? now : null, now, now);
      audit(actor, "client.created", "client", id, { billingConsent: consent, channels });
      return publicRow(db.prepare("SELECT * FROM clients WHERE id=?").get(id));
    },
    withdrawWhatsAppConsent(phone, actor = "whatsapp-client") {
      const normalized = String(phone || "").replace(/\D/g, "");
      if (!normalized) throw new Error("Telefone inválido para cancelar lembretes.");
      const matches = db.prepare("SELECT id, phone, billing_consent, billing_channels_json FROM clients").all().filter(client => String(client.phone || "").replace(/\D/g, "") === normalized);
      const update = db.prepare("UPDATE clients SET billing_consent=?, billing_channels_json=?, updated_at=? WHERE id=?");
      for (const client of matches) {
        const channels = parseJson(client.billing_channels_json).filter(channel => channel !== "whatsapp");
        update.run(channels.length > 0 && Boolean(client.billing_consent) ? 1 : 0, JSON.stringify(channels), isoNow(), client.id);
      }
      const leadMatches = db.prepare("SELECT id, contact_phone, contact_opt_out_channels_json FROM leads").all().filter(lead => String(lead.contact_phone || "").replace(/\D/g, "") === normalized);
      const optOut = db.prepare("UPDATE leads SET contact_opt_out_channels_json=?, updated_at=? WHERE id=?");
      for (const lead of leadMatches) {
        const channels = parseJson(lead.contact_opt_out_channels_json);
        if (!channels.includes("whatsapp")) channels.push("whatsapp");
        optOut.run(JSON.stringify(channels), isoNow(), lead.id);
      }
      const updated = matches.length + leadMatches.length;
      if (updated) audit(actor, "contact.whatsapp_consent_withdrawn", "phone", normalized, { clients: matches.length, leads: leadMatches.length });
      return { updated, clientsUpdated: matches.length, leadsUpdated: leadMatches.length, phone: normalized };
    },
    listClients({ limit = 50 } = {}) {
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
      return db.prepare("SELECT * FROM clients ORDER BY created_at DESC LIMIT ?").all(safeLimit).map(publicRow);
    },
    createContract(input, actor = "owner") {
      const client = db.prepare("SELECT * FROM clients WHERE id=?").get(String(input.clientId || ""));
      if (!client) throw new Error("Cliente não encontrado.");
      const billingChannels = parseJson(client.billing_channels_json);
      if (!client.billing_consent || !billingChannels.length) throw new Error("O cliente precisa autorizar explicitamente um canal de cobrança antes de ativar o contrato.");
      if (billingChannels.includes("email") && !client.email) throw new Error("O cliente autorizou e-mail, mas não há endereço cadastrado.");
      if (billingChannels.includes("whatsapp") && !client.phone) throw new Error("O cliente autorizou WhatsApp, mas não há telefone cadastrado.");
      if (input.accepted !== true || !input.acceptedAt) throw new Error("Contrato só pode ser ativado após aceite explícito e registrado.");
      const amount = Number(input.amountCents);
      const period = Math.max(1, Math.min(366, Number(input.billingPeriodDays) || 30));
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("amountCents deve ser um inteiro positivo.");
      const due = dateIso(input.nextDueAt, "nextDueAt"), id = randomUUID(), now = isoNow();
      db.prepare(`INSERT INTO contracts(id, client_id, description, amount_cents, currency, billing_period_days, next_due_at, status, accepted_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`).run(id, client.id, String(input.description || "Serviço NexCode").slice(0, 500), amount, String(input.currency || "BRL").toUpperCase(), period, due, dateIso(input.acceptedAt, "acceptedAt"), now, now);
      audit(actor, "contract.created", "contract", id, { clientId: client.id, amountCents: amount, dueAt: due });
      scheduleBillingReminders();
      return publicRow(db.prepare("SELECT * FROM contracts WHERE id=?").get(id));
    },
    listContracts({ limit = 100 } = {}) {
      const safeLimit = Math.max(1, Math.min(300, Number(limit) || 100));
      return db.prepare("SELECT * FROM contracts ORDER BY created_at DESC LIMIT ?").all(safeLimit);
    },
    listInvoices({ limit = 100 } = {}) {
      const safeLimit = Math.max(1, Math.min(300, Number(limit) || 100));
      return db.prepare("SELECT * FROM invoices ORDER BY due_at DESC LIMIT ?").all(safeLimit);
    },
    getInvoiceContext(invoiceId) {
      const row = db.prepare(`SELECT i.*, c.client_id, c.description AS contract_description,
        cl.name AS client_name, cl.email AS client_email, cl.phone AS client_phone,
        cl.billing_consent, cl.billing_channels_json, cl.asaas_customer_id, cl.status AS client_status
        FROM invoices i JOIN contracts c ON c.id=i.contract_id
        JOIN clients cl ON cl.id=c.client_id WHERE i.id=?`).get(String(invoiceId || ""));
      if (!row) return null;
      return { ...row, billing_consent: Boolean(row.billing_consent), billing_channels: parseJson(row.billing_channels_json) };
    },
    getInvoiceByProviderReference(reference) {
      const row = db.prepare("SELECT id FROM invoices WHERE provider_reference=?").get(String(reference || ""));
      return row ? this.getInvoiceContext(row.id) : null;
    },
    markInvoiceStatus(invoiceId, status) {
      if (!["awaiting_payment", "on_hold", "failed", "refunded"].includes(status)) throw new Error("Estado de cobrança inválido.");
      const result = db.prepare("UPDATE invoices SET status=? WHERE id=?").run(status, String(invoiceId || ""));
      if (!result.changes) throw new Error("Cobrança não encontrada ou já liquidada.");
      audit("payment-provider", "invoice." + status, "invoice", invoiceId, {});
      return db.prepare("SELECT * FROM invoices WHERE id=?").get(String(invoiceId));
    },
    setAsaasCustomerId(clientId, providerCustomerId) {
      if (!clientId || !providerCustomerId) throw new Error("IDs do cliente e do provedor são obrigatórios.");
      db.prepare("UPDATE clients SET asaas_customer_id=?, updated_at=? WHERE id=?")
        .run(String(providerCustomerId).slice(0, 120), isoNow(), clientId);
      return db.prepare("SELECT id, name, asaas_customer_id FROM clients WHERE id=?").get(clientId) || null;
    },
    setInvoicePaymentData(invoiceId, payment) {
      if (!payment?.providerReference) throw new Error("Referência de pagamento do provedor é obrigatória.");
      db.prepare(`UPDATE invoices SET status='awaiting_payment', provider_reference=?,
        payment_url=?, pix_payload=?, pix_encoded_image=? WHERE id=? AND status<>'paid'`)
        .run(String(payment.providerReference).slice(0, 160), payment.paymentUrl || null,
          payment.pixPayload || null, payment.pixEncodedImage || null, invoiceId);
      return db.prepare("SELECT * FROM invoices WHERE id=?").get(invoiceId) || null;
    },
    claimBillingDelivery(invoiceId, channel) {
      const now = Date.now(), nowIso = isoNow();
      const existing = db.prepare("SELECT * FROM billing_deliveries WHERE invoice_id=? AND channel=?").get(invoiceId, channel);
      if (existing?.status === "sent") return { claimed: false, sent: true };
      if (existing?.status === "sending" && now - new Date(existing.updated_at).getTime() < 2 * 60 * 1000) return { claimed: false, sent: false };
      if (existing) {
        db.prepare("UPDATE billing_deliveries SET status='sending', attempts=attempts+1, updated_at=? WHERE id=?")
          .run(nowIso, existing.id);
      } else {
        db.prepare(`INSERT OR IGNORE INTO billing_deliveries(id, invoice_id, channel, status, attempts, updated_at)
          VALUES (?, ?, ?, 'sending', 1, ?)`).run(randomUUID(), invoiceId, channel, nowIso);
      }
      return { claimed: true, sent: false };
    },
    isBillingDeliverySent(invoiceId, channel) {
      return Boolean(db.prepare("SELECT 1 AS sent FROM billing_deliveries WHERE invoice_id=? AND channel=? AND status='sent'").get(invoiceId, channel));
    },
    finishBillingDelivery(invoiceId, channel, { providerMessageId, error } = {}) {
      const status = error ? "retry" : "sent";
      db.prepare("UPDATE billing_deliveries SET status=?, provider_message_id=?, updated_at=?, sent_at=? WHERE invoice_id=? AND channel=?")
        .run(status, providerMessageId ? String(providerMessageId).slice(0, 240) : null, isoNow(), error ? null : isoNow(), invoiceId, channel);
      audit("billing-worker", error ? "billing.delivery_failed" : "billing.delivery_sent", "invoice", invoiceId, { channel, error: error ? String(error).slice(0, 500) : undefined });
    },
    hasProviderEvent(provider, eventId) {
      return Boolean(db.prepare("SELECT 1 AS found FROM provider_events WHERE provider=? AND id=?").get(provider, eventId));
    },
    recordProviderEvent(provider, eventId, eventType, resourceId) {
      if (!provider || !eventId) throw new Error("Identificador de evento do provedor é obrigatório.");
      const result = db.prepare("INSERT OR IGNORE INTO provider_events(id, provider, event_type, resource_id, processed_at) VALUES (?, ?, ?, ?, ?)")
        .run(String(eventId), String(provider), String(eventType || ""), resourceId ? String(resourceId) : null, isoNow());
      return result.changes === 1;
    },
    recordVerifiedPayment({ invoiceId, providerReference, amountCents, verified = false }, actor = "payment-webhook") {
      if (verified !== true) throw new Error("Pagamento só pode ser registrado após validação criptográfica do provedor.");
      const invoice = db.prepare("SELECT * FROM invoices WHERE id=?").get(String(invoiceId || ""));
      if (!invoice) throw new Error("Cobrança não encontrada.");
      if (invoice.status === "paid") return publicRow(invoice);
      if (Number(amountCents) !== invoice.amount_cents) throw new Error("Valor confirmado não corresponde ao valor da cobrança.");
      const contract = db.prepare("SELECT * FROM contracts WHERE id=?").get(invoice.contract_id);
      if (!contract || contract.status !== "active") throw new Error("Contrato não está ativo.");
      const paidAt = isoNow();
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("UPDATE invoices SET status='paid', provider_reference=?, paid_at=? WHERE id=?")
          .run(String(providerReference || "").slice(0, 240), paidAt, invoice.id);
        const nextDue = new Date(new Date(contract.next_due_at).getTime() + contract.billing_period_days * dayMs).toISOString();
        db.prepare("UPDATE contracts SET next_due_at=?, updated_at=? WHERE id=?").run(nextDue, paidAt, contract.id);
        audit(actor, "invoice.paid", "invoice", invoice.id, { providerReference, amountCents, nextDue });
        db.exec("COMMIT");
      } catch (error) { db.exec("ROLLBACK"); throw error; }
      scheduleBillingReminders();
      return publicRow(db.prepare("SELECT * FROM invoices WHERE id=?").get(invoice.id));
    },
    requestApproval(input, actor = "owner") {
      const action = String(input.action || "").trim(), summary = String(input.summary || "").trim();
      if (!action || !summary) throw new Error("Informe action e summary para a aprovação.");
      const expiresAt = dateIso(input.expiresAt || new Date(Date.now() + dayMs).toISOString(), "expiresAt");
      const id = randomUUID(), now = isoNow();
      db.prepare(`INSERT INTO approvals(id, action, risk, summary, details_json, amount_cents, status, requested_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`).run(id, action.slice(0, 120), String(input.risk || "sensitive"), summary.slice(0, 1000), asJson(input.details || {}), Number.isSafeInteger(Number(input.amountCents)) ? Number(input.amountCents) : null, now, expiresAt);
      audit(actor, "approval.requested", "approval", id, { action });
      return publicRow(db.prepare("SELECT * FROM approvals WHERE id=?").get(id));
    },
    decideApproval(id, decision, note = "", actor = "owner") {
      if (!["approved", "rejected"].includes(decision)) throw new Error("Decisão deve ser approved ou rejected.");
      const item = db.prepare("SELECT * FROM approvals WHERE id=?").get(id);
      if (!item) throw new Error("Aprovação não encontrada.");
      if (item.status !== "pending") throw new Error("Esta aprovação não está mais pendente.");
      let outreachDetails = null;
      const fulfillmentActions = new Set(["site.publish", "domain.dns.create", "email.mailbox.create"]);
      const fulfillmentDetails = decision === "approved" && fulfillmentActions.has(item.action) ? parseJson(item.details_json) : null;
      if (decision === "approved" && item.action === "outreach.send") {
        outreachDetails = parseJson(item.details_json);
        const lead = db.prepare("SELECT * FROM leads WHERE id=?").get(String(outreachDetails.leadId || ""));
        if (!lead || !["consented", "documented_legitimate_interest"].includes(lead.contact_permission) || !lead.contact_permission_evidence || lead.opt_out_at) {
          throw new Error("Contato bloqueado: lead sem permissão documentada ou com opt-out.");
        }
        if (!["email", "whatsapp"].includes(outreachDetails.channel)) throw new Error("Canal de contato inválido.");
        if (parseJson(lead.contact_opt_out_channels_json).includes(outreachDetails.channel)) throw new Error("O lead cancelou este canal de contato.");
        if (outreachDetails.channel === "email" && !lead.contact_email) throw new Error("Lead sem e-mail para contato.");
        if (outreachDetails.channel === "whatsapp" && !lead.contact_phone) throw new Error("Lead sem telefone para contato.");
        const expectedRecipient = outreachDetails.channel === "email" ? lead.contact_email : lead.contact_phone;
        if (!outreachDetails.recipient || String(outreachDetails.recipient) !== String(expectedRecipient)) throw new Error("O destinatário mudou desde a solicitação. Crie uma nova aprovação.");
        if (!String(outreachDetails.message || "").trim()) throw new Error("Mensagem de contato vazia.");
      }
      if (new Date(item.expires_at).getTime() <= Date.now()) {
        db.prepare("UPDATE approvals SET status='expired', decided_at=? WHERE id=?").run(isoNow(), id);
        throw new Error("A aprovação expirou. Crie uma nova solicitação.");
      }
      db.prepare("UPDATE approvals SET status=?, decided_at=?, decision_note=? WHERE id=?")
        .run(decision, isoNow(), String(note).slice(0, 1000), id);
      audit(actor, "approval." + decision, "approval", id, { note });
      let queuedJob = null;
      if (outreachDetails) queuedJob = enqueueJob({ kind: "outreach.send", payload: { approvalId: id, ...outreachDetails }, runAt: isoNow(), idempotencyKey: "outreach-approval:" + id, maxAttempts: 3 });
      if (fulfillmentDetails) queuedJob = enqueueJob({ kind: item.action, payload: { approvalId: id, ...fulfillmentDetails }, runAt: isoNow(), idempotencyKey: "approval:" + id, maxAttempts: item.action === "email.mailbox.create" ? 1 : 3 });
      return { ...publicRow(db.prepare("SELECT * FROM approvals WHERE id=?").get(id)), queuedJobId: queuedJob?.id || null };
    },
    listApprovals({ status = "pending", limit = 100 } = {}) {
      const safeLimit = Math.max(1, Math.min(300, Number(limit) || 100));
      return (status === "all"
        ? db.prepare("SELECT * FROM approvals ORDER BY requested_at DESC LIMIT ?").all(safeLimit)
        : db.prepare("SELECT * FROM approvals WHERE status=? ORDER BY requested_at DESC LIMIT ?").all(status, safeLimit)).map(publicRow);
    },
    listJobs({ status = "all", limit = 100 } = {}) {
      const safeLimit = Math.max(1, Math.min(300, Number(limit) || 100));
      return (status === "all" ? db.prepare("SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?").all(safeLimit)
        : db.prepare("SELECT * FROM jobs WHERE status=? ORDER BY created_at DESC LIMIT ?").all(status, safeLimit)).map(publicRow);
    },
    listAudit({ limit = 100 } = {}) {
      const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
      return db.prepare("SELECT * FROM audit_events ORDER BY created_at DESC LIMIT ?").all(safeLimit).map(publicRow);
    },
    addHandler(kind, handler) {
      if (typeof handler !== "function") throw new Error("Handler precisa ser uma função.");
      handlerMap.set(kind, handler);
      db.prepare("UPDATE jobs SET status='queued', run_at=?, updated_at=?, last_error=NULL WHERE kind=? AND status='blocked' AND last_error LIKE 'Conector/worker não configurado%'")
        .run(isoNow(), isoNow(), kind);
      return true;
    },
    removeHandler(kind) {
      return handlerMap.delete(String(kind || ""));
    },
    enqueueJob,
    scheduleBillingReminders,
    async runOnce() { await tick(); return this.getStatus(); },
    start() {
      if (timer || closed) return;
      recoverExpiredLeases();
      void tick();
      timer = setInterval(() => void tick(), intervalMs);
      timer.unref?.();
    },
    close() {
      closed = true;
      if (timer) clearInterval(timer);
      timer = null;
      db.close();
    }
  };
  return api;
}

export function isSensitiveAutoAction(action, risk = "normal") {
  const sensitive = /payment|billing|purchase|buy|subscription|renew|contract|agreement|sign|publish|dns|domain|license|licence|delete|remove|irreversible|credential|secret|send_outreach|discount|refund|transfer/i;
  return String(risk).toLowerCase() === "sensitive" || sensitive.test(String(action));
}

export async function handleAutoCommand(store, text) {
  const command = String(text || "").trim();
  const match = command.match(/^\/auto(?:\s+(on|off|pause|resume|stop|status|report))?$/i);
  if (!match) return null;
  const action = (match[1] || "status").toLowerCase();
  if (action === "report" || action === "status") {
    const status = store.getStatus();
    return [
      "NexCode Auto Mode",
      "Prospecção: " + (status.enabled ? (status.paused ? "PAUSADA" : "LIGADA") : "DESLIGADA"),
      "Kill switch: " + (status.killSwitch ? "ATIVO" : "inativo"),
      "Contratos ativos: " + status.activeContracts,
      "Aprovações pendentes: " + status.pendingApprovals,
      "Fila: " + Object.entries(status.jobs).map(([name, count]) => name + "=" + count).join(", "),
      "Envio comercial: " + (status.outreachHandlerConfigured ? "conector pronto; cada contato exige aprovação do proprietário" : "não configurado"),
      "Cobrança independente: ativa no agendador; envio depende do conector de cobrança configurado."
    ].join("\n");
  }
  const status = store.setControl(action, "whatsapp-owner");
  if (action === "on" && !status.autonomousSalesReady) {
    const missing = [];
    if (!status.prospectingHandlerConfigured) missing.push("descoberta de empresas");
    if (!status.outreachHandlerConfigured) missing.push("envio comercial autorizado");
    return "Auto Mode ligado. " +
      (status.prospectingHandlerConfigured ? "A descoberta de leads está agendada. " : "A descoberta de leads ainda não está configurada. ") +
      "A operação completa de vendas ainda depende de: " + missing.join(" e ") +
      ". Leads sem permissão documentada não serão contatados; todo primeiro contato exige aprovação individual. Cobranças de contratos ativos continuam independentes.";
  }
  return "Auto Mode: " + (status.enabled ? (status.paused ? "pausado" : "ligado") : "desligado") + (status.killSwitch ? " (kill switch ativo)" : "") + ". A cobrança recorrente permanece independente.";
}
