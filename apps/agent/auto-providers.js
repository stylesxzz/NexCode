import { timingSafeEqual, createHmac, createHash } from "node:crypto";
import { createHodleDeposit, getHodleDeposit } from "./integrations.js";

const day = value => new Date(value).toISOString().slice(0, 10);
const money = cents => (Number(cents) / 100).toFixed(2);
const safeText = value => String(value ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 1000);

async function requestJson(fetchImpl, url, { method = "GET", headers = {}, body, timeout = 20000 } = {}) {
  const response = await fetchImpl(url, {
    method,
    headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeout)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; }
  catch { throw new Error("O provedor retornou uma resposta que não é JSON válido (HTTP " + response.status + ")."); }
  if (!response.ok) {
    const message = data.errors?.map(item => item.description || item.code).filter(Boolean).join("; ")
      || data.message || data.error || ("HTTP " + response.status);
    throw new Error(String(message).slice(0, 1000));
  }
  return data;
}

function asaasBaseUrl(env) {
  const raw = String(env.ASAAS_BASE_URL || "https://api-sandbox.asaas.com/v3").replace(/\/$/, "");
  const url = new URL(raw);
  if (url.protocol !== "https:" || !["api.asaas.com", "api-sandbox.asaas.com"].includes(url.hostname)) {
    throw new Error("ASAAS_BASE_URL deve apontar para api.asaas.com ou api-sandbox.asaas.com via HTTPS.");
  }
  return raw;
}

export function createAsaasBillingHandler({ store, env = process.env, fetchImpl = fetch, settings = {} } = {}) {
  if (!store) throw new Error("O armazenamento do NexCode Auto Mode é obrigatório.");
  if (!env.ASAAS_API_KEY) return null;
  const baseUrl = asaasBaseUrl(env);
  const headers = { access_token: env.ASAAS_API_KEY, "user-agent": "NexCode-AutoMode/1.0" };
  const asaas = (path, options = {}) => requestJson(fetchImpl, baseUrl + path, { ...options, headers: { ...headers, ...(options.headers || {}) } });

  async function ensureCustomer(client) {
    if (client.asaas_customer_id) return client.asaas_customer_id;
    const existing = await asaas("/customers?offset=0&limit=10&externalReference=" + encodeURIComponent(client.client_id));
    const match = (existing.data || []).find(item => item.externalReference === client.client_id);
    if (match?.id) {
      store.setAsaasCustomerId(client.client_id, match.id);
      return match.id;
    }
    const created = await asaas("/customers", {
      method: "POST",
      body: {
        name: safeText(client.client_name),
        ...(client.client_email ? { email: client.client_email } : {}),
        ...(client.client_phone ? { mobilePhone: String(client.client_phone).replace(/\D/g, "") } : {}),
        externalReference: client.client_id,
        notificationDisabled: true
      }
    });
    if (!created.id) throw new Error("Asaas não retornou o identificador do cliente.");
    store.setAsaasCustomerId(client.client_id, created.id);
    return created.id;
  }

  async function getOrCreatePixPayment(invoice) {
    if (invoice.provider_reference && invoice.pix_payload) {
      return {
        id: invoice.provider_reference,
        invoiceUrl: invoice.payment_url,
        payload: invoice.pix_payload,
        encodedImage: invoice.pix_encoded_image
      };
    }
    const customerId = await ensureCustomer(invoice);
    let payments = await asaas("/payments?offset=0&limit=10&externalReference=" + encodeURIComponent(invoice.id));
    let payment = (payments.data || []).find(item =>
      item.externalReference === invoice.id &&
      item.status !== "DELETED" &&
      Math.round(Number(item.value) * 100) === Number(invoice.amount_cents)
    );
    if (!payment) {
      payment = await asaas("/payments", {
        method: "POST",
        body: {
          customer: customerId,
          billingType: "PIX",
          value: Number(money(invoice.amount_cents)),
          dueDate: day(invoice.due_at),
          description: safeText(invoice.contract_description || "Serviço NexCode"),
          externalReference: invoice.id
        }
      });
    }
    if (!payment?.id || payment.externalReference && payment.externalReference !== invoice.id) {
      throw new Error("Asaas retornou uma cobrança sem referência válida.");
    }
    const pix = await asaas("/payments/" + encodeURIComponent(payment.id) + "/pixQrCode");
    if (!pix.payload) throw new Error("Asaas não retornou o código Pix Copia e Cola.");
    store.setInvoicePaymentData(invoice.id, {
      providerReference: payment.id,
      paymentUrl: payment.invoiceUrl || null,
      pixPayload: pix.payload,
      pixEncodedImage: pix.encodedImage || null
    });
    return { id: payment.id, invoiceUrl: payment.invoiceUrl || null, payload: pix.payload, encodedImage: pix.encodedImage || null };
  }

  async function sendEmail(invoice, payment) {
    const subject = "Cobrança NexCode — R$ " + money(invoice.amount_cents);
    const text = [
      "Olá " + invoice.client_name + ",",
      "",
      "Este é o lembrete do serviço: " + (invoice.contract_description || "Serviço NexCode") + ".",
      "Valor: R$ " + money(invoice.amount_cents),
      "Vencimento: " + day(invoice.due_at),
      payment.invoiceUrl ? "Link seguro: " + payment.invoiceUrl : "",
      "",
      "Pix Copia e Cola:",
      payment.payload,
      "",
      "Se já efetuou o pagamento, desconsidere esta mensagem."
    ].filter(Boolean).join("\n");
    const smtp = settings.email || {};
    if (env.NEXCODE_WHATSAPP_BRIDGE_URL && env.NEXCODE_WHATSAPP_BRIDGE_TOKEN && smtp.host && smtp.user && smtp.pass && smtp.from) {
      const result = await requestJson(fetchImpl, env.NEXCODE_WHATSAPP_BRIDGE_URL.replace(/\/$/, "") + "/send-email", {
        method: "POST",
        headers: { authorization: "Bearer " + env.NEXCODE_WHATSAPP_BRIDGE_TOKEN, "idempotency-key": "nexcode-asaas-" + invoice.id + "-email" },
        body: { email: smtp, to: invoice.client_email, subject, text }
      });
      if (!result.id) throw new Error("O gateway SMTP local não retornou o identificador do e-mail.");
      return result.id;
    }
    if (!env.RESEND_API_KEY || !env.NEXCODE_EMAIL_FROM || !invoice.client_email) {
      throw new Error("E-mail automático não configurado. Cadastre SMTP no painel ou Resend no registro de serviços.");
    }
    const result = await requestJson(fetchImpl, "https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: "Bearer " + env.RESEND_API_KEY, "idempotency-key": "nexcode-asaas-" + invoice.id + "-email" },
      body: { from: env.NEXCODE_EMAIL_FROM, to: [invoice.client_email], subject, text }
    });
    if (!result.id) throw new Error("Resend não retornou o identificador do e-mail.");
    return result.id;
  }
  async function sendWhatsApp(invoice, payment) {
    const text = [
      "Olá " + invoice.client_name + "!",
      "Lembrete de cobrança do serviço: " + (invoice.contract_description || "Serviço NexCode") + ".",
      "Valor: R$ " + money(invoice.amount_cents),
      "Vencimento: " + day(invoice.due_at),
      payment.invoiceUrl ? "Link seguro: " + payment.invoiceUrl : "",
      "Se já pagou, desconsidere. Para cancelar lembretes, responda SAIR."
    ].filter(Boolean).join("\n");
    if (env.NEXCODE_WHATSAPP_BRIDGE_URL && env.NEXCODE_WHATSAPP_BRIDGE_TOKEN) {
      const result = await requestJson(fetchImpl, env.NEXCODE_WHATSAPP_BRIDGE_URL.replace(/\/$/, "") + "/send-whatsapp", {
        method: "POST",
        headers: { authorization: "Bearer " + env.NEXCODE_WHATSAPP_BRIDGE_TOKEN, "idempotency-key": "nexcode-asaas-" + invoice.id + "-whatsapp" },
        body: { to: invoice.client_phone, text, pixPayload: payment.payload, invoiceUrl: payment.invoiceUrl }
      });
      if (!result.id) throw new Error("O gateway Baileys não retornou o identificador da mensagem.");
      return result.id;
    }
    const version = String(env.WHATSAPP_GRAPH_API_VERSION || "v23.0");
    const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID, accessToken = env.WHATSAPP_CLOUD_ACCESS_TOKEN, templateName = env.WHATSAPP_TEMPLATE_BILLING;
    if (!phoneNumberId || !accessToken || !templateName || !invoice.client_phone) throw new Error("WhatsApp não configurado.");
    const parameters = [invoice.client_name, "R$ " + money(invoice.amount_cents), day(invoice.due_at), payment.invoiceUrl || payment.payload, payment.payload]
      .map(value => ({ type: "text", text: safeText(value) }));
    const result = await requestJson(fetchImpl, "https://graph.facebook.com/" + encodeURIComponent(version) + "/" + encodeURIComponent(phoneNumberId) + "/messages", {
      method: "POST",
      headers: { authorization: "Bearer " + accessToken },
      body: { messaging_product: "whatsapp", recipient_type: "individual", to: String(invoice.client_phone).replace(/\D/g, ""), type: "template",
        template: { name: templateName, language: { code: String(env.WHATSAPP_TEMPLATE_LANGUAGE || "pt_BR") }, components: [{ type: "body", parameters }] } }
    });
    const messageId = result.messages?.[0]?.id;
    if (!messageId) throw new Error("WhatsApp Cloud não retornou o identificador da mensagem.");
    return messageId;
  }
  return async ({ invoiceId }) => {
    const invoice = store.getInvoiceContext(invoiceId);
    if (!invoice) throw new Error("Cobrança ou contrato não encontrado.");
    if (invoice.status === "paid") return { skipped: "already_paid" };
    if (!invoice.billing_consent || !invoice.billing_channels?.length) {
      throw new Error("A cobrança foi bloqueada porque o cliente não autorizou nenhum canal.");
    }
    if (invoice.client_status !== "active") throw new Error("O cliente não está ativo.");
    const payment = await getOrCreatePixPayment(invoice);
    let delivered = 0;
    for (const channel of invoice.billing_channels) {
      if (!["email", "whatsapp"].includes(channel)) continue;
      const latest = store.getInvoiceContext(invoice.id);
      if (!latest || latest.status === "paid" || !latest.billing_consent || !latest.billing_channels?.includes(channel)) continue;
      const claim = store.claimBillingDelivery(invoice.id, channel);
      if (!claim.claimed) {
        if (claim.sent) continue;
        throw new Error("Entrega de cobrança em andamento para o canal " + channel + "; o worker tentará novamente.");
      }
      try {
        const messageId = channel === "email" ? await sendEmail(latest, payment) : await sendWhatsApp(latest, payment);
        store.finishBillingDelivery(invoice.id, channel, { providerMessageId: messageId });
        delivered++;
      } catch (error) {
        store.finishBillingDelivery(invoice.id, channel, { error: error.message });
        throw error;
      }
    }
    const remainingChannels = store.getInvoiceContext(invoice.id)?.billing_channels || [];
    if (!remainingChannels.length) return { invoiceId: invoice.id, skipped: "consent_withdrawn" };
    if (!delivered && !remainingChannels.every(channel => store.isBillingDeliverySent(invoice.id, channel))) {
      throw new Error("Nenhum canal de cobrança foi entregue. Revise as integrações autorizadas.");
    }
    return { invoiceId: invoice.id, providerReference: payment.id, deliveredChannels: delivered };
  };
}

export async function verifyAsaasPaymentEvent({ event, webhookToken, apiKey, baseUrl, fetchImpl = fetch, store } = {}) {
  if (!store || !webhookToken || !apiKey) throw new Error("Webhook Asaas não está configurado.");
  const received = String(event?.__authToken || "");
  const a = Buffer.from(received), b = Buffer.from(String(webhookToken));
  if (!a.length || a.length !== b.length || !timingSafeEqual(a, b)) throw Object.assign(new Error("Token do webhook Asaas inválido."), { statusCode: 401 });
  const eventId = String(event?.id || "");
  const eventType = String(event?.event || "");
  const paymentId = String(event?.payment?.id || "");
  if (!eventId || !eventType) throw Object.assign(new Error("Evento Asaas inválido: id e event são obrigatórios."), { statusCode: 400 });
  if (store.hasProviderEvent("asaas", eventId)) return { duplicate: true };
  if (eventType !== "PAYMENT_RECEIVED" || !paymentId) {
    store.recordProviderEvent("asaas", eventId, eventType, paymentId || null);
    return { ignored: true, eventType };
  }
  const urlBase = String(baseUrl || "https://api-sandbox.asaas.com/v3").replace(/\/$/, "");
  const url = new URL(urlBase);
  if (url.protocol !== "https:" || !["api.asaas.com", "api-sandbox.asaas.com"].includes(url.hostname)) {
    throw new Error("ASAAS_BASE_URL inválida.");
  }
  const payment = await requestJson(fetchImpl, urlBase + "/payments/" + encodeURIComponent(paymentId), {
    headers: { access_token: apiKey, "user-agent": "NexCode-AutoMode/1.0" }
  });
  if (payment.id !== paymentId || payment.status !== "RECEIVED" || !payment.externalReference) {
    throw new Error("O pagamento consultado no Asaas não está confirmado como recebido.");
  }
  store.recordVerifiedPayment({
    invoiceId: payment.externalReference,
    providerReference: payment.id,
    amountCents: Math.round(Number(payment.value) * 100),
    verified: true
  });
  store.recordProviderEvent("asaas", eventId, eventType, paymentId);
  return { verified: true, invoiceId: payment.externalReference, providerReference: payment.id };
}


export function createHodleBillingHandler({ store, settings = {}, env = process.env, fetchImpl = fetch } = {}) {
  if (!store) throw new Error("O armazenamento do NexCode Auto Mode é obrigatório.");
  const hodle = { ...settings, apiKey: settings.apiKey || env.HODLE_API_KEY || "" };
  if (!hodle.apiKey) return null;
  async function getOrCreatePayment(invoice) {
    if (invoice.provider_reference && invoice.pix_payload) {
      return { id: invoice.provider_reference, invoiceUrl: invoice.payment_url || null, payload: invoice.pix_payload };
    }
    if (settings.kycApproved !== true) {
      throw new Error("Confirme no painel somente depois que a conta Hodle estiver aprovada no KYC.");
    }
    if (settings.thirdPartyDepositsEnabled !== true) {
      throw new Error("A Hodle precisa habilitar depósitos Pix de terceiros na conta antes de cobrar clientes. Confirme essa liberação com o suporte e marque a opção no painel.");
    }
    const result = await createHodleDeposit({
      settings: { ...hodle, publicUrl: settings.publicUrl || env.NEXCODE_PUBLIC_URL || "" },
      fetchImpl,
      input: {
        amountBrl: Number(invoice.amount_cents) / 100,
        description: invoice.contract_description || "Serviço NexCode",
        externalId: "nexcode-" + invoice.id
      }
    });
    if (!result.qrCode || !result.externalId) throw new Error("A Hodle não retornou um QR Pix válido.");
    store.setInvoicePaymentData(invoice.id, {
      providerReference: result.externalId,
      paymentUrl: result.paymentUrl,
      pixPayload: result.qrCode,
      pixEncodedImage: null
    });
    return { id: result.externalId, invoiceUrl: result.paymentUrl, payload: result.qrCode };
  }
  async function sendEmail(invoice, payment) {
    const subject = "Cobrança NexCode — R$ " + money(invoice.amount_cents);
    const text = [
      "Olá " + invoice.client_name + ",",
      "",
      "Este é o lembrete do serviço: " + (invoice.contract_description || "Serviço NexCode") + ".",
      "Valor: R$ " + money(invoice.amount_cents),
      "Vencimento: " + day(invoice.due_at),
      payment.invoiceUrl ? "Link seguro: " + payment.invoiceUrl : "",
      "",
      "Pix Copia e Cola:",
      payment.payload,
      "",
      "Se já efetuou o pagamento, desconsidere esta mensagem."
    ].filter(Boolean).join("\n");
    const smtp = settings.email || {};
    if (env.NEXCODE_WHATSAPP_BRIDGE_URL && env.NEXCODE_WHATSAPP_BRIDGE_TOKEN && smtp.host && smtp.user && smtp.pass && smtp.from) {
      const result = await requestJson(fetchImpl, env.NEXCODE_WHATSAPP_BRIDGE_URL.replace(/\/$/, "") + "/send-email", {
        method: "POST",
        headers: { authorization: "Bearer " + env.NEXCODE_WHATSAPP_BRIDGE_TOKEN, "idempotency-key": "nexcode-hodle-" + invoice.id + "-email" },
        body: { email: smtp, to: invoice.client_email, subject, text }
      });
      if (!result.id) throw new Error("O gateway SMTP local não retornou o identificador do e-mail.");
      return result.id;
    }
    if (!env.RESEND_API_KEY || !env.NEXCODE_EMAIL_FROM || !invoice.client_email) {
      throw new Error("E-mail automático não configurado. Cadastre SMTP no painel ou Resend no registro de serviços.");
    }
    const result = await requestJson(fetchImpl, "https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: "Bearer " + env.RESEND_API_KEY, "idempotency-key": "nexcode-hodle-" + invoice.id + "-email" },
      body: { from: env.NEXCODE_EMAIL_FROM, to: [invoice.client_email], subject, text }
    });
    if (!result.id) throw new Error("Resend não retornou o identificador do e-mail.");
    return result.id;
  }
  async function sendWhatsApp(invoice, payment) {
    const text = [
      "Olá " + invoice.client_name + "!",
      "Lembrete de cobrança do serviço: " + (invoice.contract_description || "Serviço NexCode") + ".",
      "Valor: R$ " + money(invoice.amount_cents),
      "Vencimento: " + day(invoice.due_at),
      payment.invoiceUrl ? "Link seguro: " + payment.invoiceUrl : "",
      "Se já pagou, desconsidere. Para cancelar lembretes, responda SAIR."
    ].filter(Boolean).join("\n");
    if (env.NEXCODE_WHATSAPP_BRIDGE_URL && env.NEXCODE_WHATSAPP_BRIDGE_TOKEN) {
      const result = await requestJson(fetchImpl, env.NEXCODE_WHATSAPP_BRIDGE_URL.replace(/\/$/, "") + "/send-whatsapp", {
        method: "POST",
        headers: { authorization: "Bearer " + env.NEXCODE_WHATSAPP_BRIDGE_TOKEN, "idempotency-key": "nexcode-hodle-" + invoice.id + "-whatsapp" },
        body: { to: invoice.client_phone, text, pixPayload: payment.payload, invoiceUrl: payment.invoiceUrl }
      });
      if (!result.id) throw new Error("O gateway Baileys não retornou o identificador da mensagem.");
      return result.id;
    }
    const version = String(env.WHATSAPP_GRAPH_API_VERSION || "v23.0");
    const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID, accessToken = env.WHATSAPP_CLOUD_ACCESS_TOKEN, templateName = env.WHATSAPP_TEMPLATE_BILLING;
    if (!phoneNumberId || !accessToken || !templateName || !invoice.client_phone) throw new Error("WhatsApp não configurado. Conecte o gateway pessoal ou configure WhatsApp Cloud.");
    const parameters = [invoice.client_name, "R$ " + money(invoice.amount_cents), day(invoice.due_at), payment.invoiceUrl || payment.payload, payment.payload]
      .map(value => ({ type: "text", text: safeText(value) }));
    const result = await requestJson(fetchImpl, "https://graph.facebook.com/" + encodeURIComponent(version) + "/" + encodeURIComponent(phoneNumberId) + "/messages", {
      method: "POST",
      headers: { authorization: "Bearer " + accessToken },
      body: { messaging_product: "whatsapp", recipient_type: "individual", to: String(invoice.client_phone).replace(/\D/g, ""), type: "template",
        template: { name: templateName, language: { code: String(env.WHATSAPP_TEMPLATE_LANGUAGE || "pt_BR") }, components: [{ type: "body", parameters }] } }
    });
    const messageId = result.messages?.[0]?.id;
    if (!messageId) throw new Error("WhatsApp Cloud não retornou o identificador da mensagem.");
    return messageId;
  }
  return async ({ invoiceId }) => {
    const invoice = store.getInvoiceContext(invoiceId);
    if (!invoice) throw new Error("Cobrança ou contrato não encontrado.");
    if (invoice.status === "paid") return { skipped: "already_paid" };
    if (!invoice.billing_consent || !invoice.billing_channels?.length) throw new Error("Cobrança bloqueada: o cliente não autorizou um canal.");
    if (invoice.client_status !== "active") throw new Error("O cliente não está ativo.");
    const payment = await getOrCreatePayment(invoice);
    let delivered = 0;
    for (const channel of invoice.billing_channels) {
      if (!["email", "whatsapp"].includes(channel)) continue;
      const latest = store.getInvoiceContext(invoice.id);
      if (!latest || latest.status === "paid" || !latest.billing_consent || !latest.billing_channels?.includes(channel)) continue;
      const claim = store.claimBillingDelivery(invoice.id, channel);
      if (!claim.claimed) { if (claim.sent) continue; throw new Error("Entrega de cobrança em andamento para " + channel + "."); }
      try {
        const messageId = channel === "email" ? await sendEmail(latest, payment) : await sendWhatsApp(latest, payment);
        store.finishBillingDelivery(invoice.id, channel, { providerMessageId: messageId });
        delivered++;
      } catch (error) {
        store.finishBillingDelivery(invoice.id, channel, { error: error.message });
        throw error;
      }
    }
    const remainingChannels = store.getInvoiceContext(invoice.id)?.billing_channels || [];
    if (!remainingChannels.length) return { invoiceId: invoice.id, skipped: "consent_withdrawn" };
    if (!delivered && !remainingChannels.every(channel => store.isBillingDeliverySent(invoice.id, channel))) {
      throw new Error("Nenhum canal de cobrança foi entregue. Revise as integrações e o consentimento.");
    }
    return { invoiceId: invoice.id, provider: "hodle", providerReference: payment.id, deliveredChannels: delivered };
  };
}

export function createOutreachHandler({ store, env = process.env, fetchImpl = fetch, settings = {} } = {}) {
  if (!store) throw new Error("O armazenamento do NexCode Auto Mode é obrigatório.");
  return async ({ approvalId, leadId, channel, recipient, subject = "", message = "" } = {}) => {
    const lead = store.getLead(leadId);
    if (!lead) return { skipped: "lead_not_found" };
    if (lead.contact_permission === "opted_out" || lead.opt_out_at) return { leadId, skipped: "opted_out" };
    if (!["consented", "documented_legitimate_interest"].includes(lead.contact_permission) || !lead.contact_permission_evidence) return { leadId, skipped: "permission_missing" };
    if (channel === "email" && !lead.contact_email) throw new Error("Lead sem e-mail cadastrado.");
    if (channel === "email" && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(String(recipient || ""))) throw new Error("O destinatário de e-mail precisa ser um único endereço válido.");
    if (channel === "whatsapp" && !lead.contact_phone) throw new Error("Lead sem telefone cadastrado.");
    const expectedRecipient = channel === "email" ? lead.contact_email : lead.contact_phone;
    if (!recipient || String(recipient) !== String(expectedRecipient)) return { leadId, skipped: "recipient_changed" };
    if (!["email", "whatsapp"].includes(channel)) throw new Error("Canal de contato inválido.");
    if ((lead.contact_opt_out_channels || []).includes(channel)) return { leadId, skipped: "channel_opted_out" };
    const cleanSubject = safeText(subject).slice(0, 180) || "Contato comercial";
    const cleanMessage = String(message || "").trim().slice(0, 5000);
    if (!cleanMessage) throw new Error("Mensagem de contato vazia.");
    const contentHash = createHash("sha256").update(channel + "\n" + cleanSubject + "\n" + cleanMessage).digest("hex");
    let begun;
    try { begun = store.beginOutreach({ leadId, channel, contentHash }); }
    catch (error) { const latest = store.getLead(leadId); if (!latest || latest.opt_out_at || latest.contact_permission === "opted_out" || (latest.contact_opt_out_channels || []).includes(channel) || !["consented", "documented_legitimate_interest"].includes(latest.contact_permission) || !latest.contact_permission_evidence) return { leadId, skipped: "permission_withdrawn" }; throw error; }
    if (begun.duplicate) return { leadId, skipped: "already_sent" };
    const latestLead = store.getLead(leadId);
    const latestRecipient = channel === "email" ? latestLead?.contact_email : latestLead?.contact_phone;
    if (!latestLead || latestLead.opt_out_at || latestLead.contact_permission === "opted_out" || !["consented", "documented_legitimate_interest"].includes(latestLead.contact_permission) || !latestLead.contact_permission_evidence || (latestLead.contact_opt_out_channels || []).includes(channel) || String(latestRecipient || "") !== String(recipient)) {
      store.finishOutreach({ leadId, channel, contentHash, error: "Permission or recipient changed before delivery." });
      return { leadId, skipped: "permission_or_recipient_changed" };
    }
    try {
      let providerMessageId;
      const idempotencyKey = "nexcode-outreach-" + String(approvalId || leadId) + "-" + channel;
      if (channel === "email") {
        const smtp = settings.email || {};
        const text = cleanMessage + "\n\nSe não deseja receber novas mensagens, responda a este e-mail solicitando a remoção; o responsável registrará o bloqueio.";
        if (env.NEXCODE_WHATSAPP_BRIDGE_URL && env.NEXCODE_WHATSAPP_BRIDGE_TOKEN && smtp.host && smtp.user && smtp.pass && smtp.from) {
          const result = await requestJson(fetchImpl, env.NEXCODE_WHATSAPP_BRIDGE_URL.replace(/\/$/, "") + "/send-email", {
            method: "POST", headers: { authorization: "Bearer " + env.NEXCODE_WHATSAPP_BRIDGE_TOKEN, "idempotency-key": idempotencyKey },
            body: { email: smtp, to: recipient, subject: cleanSubject, text }
          });
          providerMessageId = result.id;
        } else if (env.RESEND_API_KEY && env.NEXCODE_EMAIL_FROM) {
          const result = await requestJson(fetchImpl, "https://api.resend.com/emails", {
            method: "POST", headers: { authorization: "Bearer " + env.RESEND_API_KEY, "idempotency-key": idempotencyKey },
            body: { from: env.NEXCODE_EMAIL_FROM, to: [recipient], subject: cleanSubject, text }
          });
          providerMessageId = result.id;
        } else throw new Error("Canal de e-mail não configurado para prospecção.");
      } else {
        if (!env.NEXCODE_WHATSAPP_BRIDGE_URL || !env.NEXCODE_WHATSAPP_BRIDGE_TOKEN) throw new Error("WhatsApp pessoal não está conectado pela bridge local.");
        const text = cleanMessage + "\n\nSe não deseja receber novas mensagens pelo WhatsApp, responda SAIR.";
        const result = await requestJson(fetchImpl, env.NEXCODE_WHATSAPP_BRIDGE_URL.replace(/\/$/, "") + "/send-whatsapp", {
          method: "POST", headers: { authorization: "Bearer " + env.NEXCODE_WHATSAPP_BRIDGE_TOKEN, "idempotency-key": idempotencyKey },
          body: { to: recipient, text }
        });
        providerMessageId = result.id;
      }
      if (!providerMessageId) throw new Error("O provedor não retornou um identificador de mensagem.");
      store.finishOutreach({ leadId, channel, contentHash, providerMessageId });
      return { leadId, channel, providerMessageId, sent: true };
    } catch (error) {
      store.finishOutreach({ leadId, channel, contentHash, error: error.message });
      throw error;
    }
  };
}

export function verifyHodleWebhookSignature({ rawBody, signature, timestamp, secret } = {}) {
  if (!secret) throw Object.assign(new Error("Webhook Hodle não configurado."), { statusCode: 503 });
  const stamp = String(timestamp || ""), age = Math.abs(Math.floor(Date.now() / 1000) - Number(stamp));
  if (!/^\d{10}$/.test(stamp) || !Number.isFinite(age) || age > 300) {
    throw Object.assign(new Error("Timestamp do webhook Hodle inválido ou expirado."), { statusCode: 401 });
  }
  const expected = createHmac("sha256", secret).update(stamp + "." + String(rawBody || "")).digest();
  const received = Buffer.from(String(signature || ""), "hex");
  if (received.length !== expected.length || !timingSafeEqual(expected, received)) {
    throw Object.assign(new Error("Assinatura do webhook Hodle inválida."), { statusCode: 401 });
  }
  let event;
  try { event = JSON.parse(String(rawBody || "")); }
  catch { throw Object.assign(new Error("Payload JSON do webhook Hodle inválido."), { statusCode: 400 }); }
  const eventType = String(event.event || ""), eventId = String(event.data?.eventId || "");
  if (eventType === "WEBHOOK_TEST") return { verified: true, test: true, event };
  if (!eventType || !eventId) throw Object.assign(new Error("Evento Hodle sem event ou data.eventId."), { statusCode: 400 });
  return { verified: true, event, eventType, eventId };
}

export async function reconcileHodlePaymentEvent({ event, settings = {}, store, fetchImpl = fetch } = {}) {
  if (!store) throw new Error("Armazenamento Auto Mode ausente.");
  const eventType = String(event?.event || ""), data = event?.data || {}, eventId = String(data.eventId || "");
  if (eventType === "WEBHOOK_TEST") return { verified: true, test: true };
  if (!eventType || !eventId) throw new Error("Evento Hodle inválido.");
  if (store.hasProviderEvent("hodle", eventId)) return { duplicate: true };
  const externalId = String(data.externalId || "");
  if (!externalId) {
    store.recordProviderEvent("hodle", eventId, eventType, null);
    return { verified: true, ignored: true, eventType };
  }
  const invoice = store.getInvoiceByProviderReference(externalId);
  if (!invoice) {
    store.recordProviderEvent("hodle", eventId, eventType, externalId);
    return { verified: true, ignored: true, eventType };
  }
  if (eventType === "DEPOSIT_ASSET_SUCCESS") {
    const deposit = await getHodleDeposit({ settings, externalId, fetchImpl });
    if (deposit.status !== "COMPLETED") throw new Error("A consulta Hodle ainda não confirma a entrega do ativo.");
    const amountCents = Math.round(Number(deposit.valueInBrl) * 100);
    if (!Number.isSafeInteger(amountCents) || amountCents !== Number(invoice.amount_cents)) {
      throw new Error("Valor confirmado pela Hodle não corresponde ao valor da fatura.");
    }
    store.recordVerifiedPayment({ invoiceId: invoice.id, providerReference: externalId, amountCents, verified: true });
  } else if (eventType === "DEPOSIT_ASSET_FAILED") {
    const deposit = await getHodleDeposit({ settings, externalId, fetchImpl });
    if (!["FAILED", "REFUNDED"].includes(deposit.status)) throw new Error("A consulta Hodle ainda não confirma falha/reembolso.");
    store.markInvoiceStatus(invoice.id, deposit.status === "REFUNDED" ? "refunded" : "failed");
  } else if (eventType === "DEPOSIT_ASSET_REFUNDED") {
    const deposit = await getHodleDeposit({ settings, externalId, fetchImpl });
    if (deposit.status !== "REFUNDED") throw new Error("A consulta Hodle ainda não confirma o reembolso.");
    store.markInvoiceStatus(invoice.id, "refunded");
  } else if (eventType === "DEPOSIT_ON_HOLD") {
    store.markInvoiceStatus(invoice.id, "on_hold");
  }
  store.recordProviderEvent("hodle", eventId, eventType, externalId);
  return { verified: true, eventType, invoiceId: invoice.id, externalId };
}

export async function verifyHodlePaymentEvent(args = {}) {
  const verified = verifyHodleWebhookSignature(args);
  if (verified.test) return verified;
  return reconcileHodlePaymentEvent({ event: verified.event, settings: args.settings, store: args.store, fetchImpl: args.fetchImpl || fetch });
}
