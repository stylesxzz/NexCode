import { timingSafeEqual } from "node:crypto";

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

export function createAsaasBillingHandler({ store, env = process.env, fetchImpl = fetch } = {}) {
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
    if (!env.RESEND_API_KEY || !env.NEXCODE_EMAIL_FROM || !invoice.client_email) {
      throw new Error("E-mail de cobrança não está pronto: configure RESEND_API_KEY, NEXCODE_EMAIL_FROM e o e-mail do cliente.");
    }
    const subject = "Cobrança NexCode — R$ " + money(invoice.amount_cents);
    const text = [
      "Olá " + invoice.client_name + ",",
      "",
      "Este é o lembrete do serviço: " + (invoice.contract_description || "Serviço NexCode") + ".",
      "Valor: R$ " + money(invoice.amount_cents),
      "Vencimento: " + day(invoice.due_at),
      payment.invoiceUrl ? "Link seguro para pagamento: " + payment.invoiceUrl : "",
      "",
      "Pix Copia e Cola:",
      payment.payload,
      "",
      "Se já efetuou o pagamento, desconsidere esta mensagem."
    ].filter(Boolean).join("\n");
    const result = await requestJson(fetchImpl, "https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: "Bearer " + env.RESEND_API_KEY, "idempotency-key": "nexcode-billing-" + invoice.id + "-email" },
      body: {
        from: env.NEXCODE_EMAIL_FROM,
        to: [invoice.client_email],
        subject,
        text
      }
    });
    if (!result.id) throw new Error("Resend não retornou o identificador do e-mail.");
    return result.id;
  }

  async function sendWhatsApp(invoice, payment) {
    const version = String(env.WHATSAPP_GRAPH_API_VERSION || "v23.0");
    const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID;
    const accessToken = env.WHATSAPP_CLOUD_ACCESS_TOKEN;
    const templateName = env.WHATSAPP_TEMPLATE_BILLING;
    if (!phoneNumberId || !accessToken || !templateName || !invoice.client_phone) {
      throw new Error("WhatsApp Cloud não está pronto: configure número, token, template de cobrança e telefone do cliente.");
    }
    const parameters = [
      invoice.client_name,
      "R$ " + money(invoice.amount_cents),
      day(invoice.due_at),
      payment.invoiceUrl || payment.payload,
      payment.payload
    ].map(value => ({ type: "text", text: safeText(value) }));
    const result = await requestJson(fetchImpl, "https://graph.facebook.com/" + encodeURIComponent(version) + "/" + encodeURIComponent(phoneNumberId) + "/messages", {
      method: "POST",
      headers: { authorization: "Bearer " + accessToken },
      body: {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: String(invoice.client_phone).replace(/\D/g, ""),
        type: "template",
        template: {
          name: templateName,
          language: { code: String(env.WHATSAPP_TEMPLATE_LANGUAGE || "pt_BR") },
          components: [{ type: "body", parameters }]
        }
      }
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
      const claim = store.claimBillingDelivery(invoice.id, channel);
      if (!claim.claimed) {
        if (claim.sent) continue;
        throw new Error("Entrega de cobrança em andamento para o canal " + channel + "; o worker tentará novamente.");
      }
      try {
        const messageId = channel === "email" ? await sendEmail(invoice, payment) : await sendWhatsApp(invoice, payment);
        store.finishBillingDelivery(invoice.id, channel, { providerMessageId: messageId });
        delivered++;
      } catch (error) {
        store.finishBillingDelivery(invoice.id, channel, { error: error.message });
        throw error;
      }
    }
    if (!delivered && !invoice.billing_channels.every(channel => store.isBillingDeliverySent(invoice.id, channel))) {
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
