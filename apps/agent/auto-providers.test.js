import { describe, expect, it } from "vitest";
import { createAsaasBillingHandler, verifyAsaasPaymentEvent, createHodleBillingHandler, createOutreachHandler, verifyHodlePaymentEvent } from "./auto-providers.js";
import { createHmac } from "node:crypto";

const response = (value, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(value)
});

describe("Asaas and billing provider adapters", () => {
  it("does not register a billing worker without an Asaas API key", () => {
    expect(createAsaasBillingHandler({ store: {}, env: {} })).toBeNull();
  });

  it("creates a Pix payment and sends the reminder with Resend", async () => {
    const calls = [];
    const stored = {};
    const store = {
      getInvoiceContext: () => ({
        id: "invoice-123",
        contract_id: "contract-123",
        status: "scheduled",
        due_at: "2026-12-22T12:00:00.000Z",
        amount_cents: 10000,
        client_id: "client-123",
        client_name: "Cliente de teste",
        client_email: "cliente@example.com",
        client_phone: null,
        client_status: "active",
        billing_consent: true,
        billing_channels: ["email"],
        asaas_customer_id: null,
        contract_description: "Suporte mensal"
      }),
      setAsaasCustomerId: (_clientId, id) => { stored.customerId = id; },
      setInvoicePaymentData: (_invoiceId, payment) => { stored.payment = payment; },
      claimBillingDelivery: () => ({ claimed: true, sent: false }),
      finishBillingDelivery: (_invoiceId, channel, data) => { stored.delivery = { channel, ...data }; },
      isBillingDeliverySent: () => false
    };
    const fetchImpl = async (url, options = {}) => {
      const parsed = new URL(url);
      calls.push({ url: String(url), method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
      if (parsed.hostname === "api-sandbox.asaas.com" && parsed.pathname === "/v3/customers" && options.method === "GET") return response({ data: [] });
      if (parsed.hostname === "api-sandbox.asaas.com" && parsed.pathname === "/v3/customers" && options.method === "POST") return response({ id: "cus_test" }, 200);
      if (parsed.hostname === "api-sandbox.asaas.com" && parsed.pathname === "/v3/payments" && options.method === "GET") return response({ data: [] });
      if (parsed.hostname === "api-sandbox.asaas.com" && parsed.pathname === "/v3/payments" && options.method === "POST") return response({ id: "pay_test", externalReference: "invoice-123", invoiceUrl: "https://asaas.example/pay" }, 200);
      if (parsed.hostname === "api-sandbox.asaas.com" && parsed.pathname === "/v3/payments/pay_test/pixQrCode") return response({ payload: "000201PIX-TEST", encodedImage: "aGVsbG8=" });
      if (parsed.hostname === "api.resend.com") return response({ id: "email_test" });
      throw new Error("Unexpected URL: " + url);
    };
    const handler = createAsaasBillingHandler({
      store,
      env: {
        ASAAS_API_KEY: "sandbox-key",
        ASAAS_BASE_URL: "https://api-sandbox.asaas.com/v3",
        RESEND_API_KEY: "resend-key",
        NEXCODE_EMAIL_FROM: "NexCode <cobranca@example.com>"
      },
      fetchImpl
    });
    const result = await handler({ invoiceId: "invoice-123" });
    expect(result.providerReference).toBe("pay_test");
    expect(result.deliveredChannels).toBe(1);
    expect(stored.customerId).toBe("cus_test");
    expect(stored.payment.pixPayload).toBe("000201PIX-TEST");
    expect(stored.delivery.providerMessageId).toBe("email_test");
    expect(calls.some(call => call.url.includes("externalReference=invoice-123"))).toBe(true);
    expect(calls.find(call => call.url === "https://api.resend.com/emails").body.to).toEqual(["cliente@example.com"]);
  });

  it("only accepts a payment confirmed by an authenticated Asaas webhook and API lookup", async () => {
    const recorded = [];
    const store = {
      hasProviderEvent: () => false,
      recordVerifiedPayment: value => recorded.push(["payment", value]),
      recordProviderEvent: (...values) => recorded.push(["event", ...values])
    };
    const result = await verifyAsaasPaymentEvent({
      event: { id: "evt_test", event: "PAYMENT_RECEIVED", payment: { id: "pay_test" }, __authToken: "webhook-secret" },
      webhookToken: "webhook-secret",
      apiKey: "asaas-key",
      baseUrl: "https://api-sandbox.asaas.com/v3",
      store,
      fetchImpl: async url => {
        expect(String(url)).toBe("https://api-sandbox.asaas.com/v3/payments/pay_test");
        return response({ id: "pay_test", status: "RECEIVED", externalReference: "invoice-123", value: 100 });
      }
    });
    expect(result.verified).toBe(true);
    expect(recorded[0][0]).toBe("payment");
    expect(recorded[0][1]).toMatchObject({ invoiceId: "invoice-123", amountCents: 10000, verified: true });
    expect(recorded[1]).toEqual(["event", "asaas", "evt_test", "PAYMENT_RECEIVED", "pay_test"]);
  });

  it("rejects invalid webhook secrets before looking up a payment", async () => {
    await expect(verifyAsaasPaymentEvent({
      event: { id: "evt_bad", event: "PAYMENT_RECEIVED", payment: { id: "pay_test" }, __authToken: "wrong" },
      webhookToken: "correct",
      apiKey: "asaas-key",
      store: { hasProviderEvent: () => false },
      fetchImpl: async () => { throw new Error("Fetch must not run"); }
    })).rejects.toThrow(/Token do webhook Asaas inválido/);
  });
});


describe("Hodle-first recurring billing", () => {
  it("creates an idempotent Hodle Pix deposit and sends a consented email reminder", async () => {
    const calls = [], stored = {};
    const invoice = {
      id: "invoice-456", status: "scheduled", due_at: "2026-12-22T12:00:00.000Z",
      amount_cents: 10000, client_id: "client-456", client_name: "Cliente NexCode",
      client_email: "cliente@example.com", client_phone: null, client_status: "active",
      billing_consent: true, billing_channels: ["email"], contract_description: "Suporte mensal",
      provider_reference: null, pix_payload: null
    };
    const store = {
      getInvoiceContext: () => invoice,
      setInvoicePaymentData: (id, data) => { Object.assign(invoice, { provider_reference: data.providerReference, pix_payload: data.pixPayload, payment_url: data.paymentUrl }); stored.payment = data; },
      claimBillingDelivery: () => ({ claimed: true, sent: false }),
      finishBillingDelivery: (_id, channel, data) => { stored.delivery = { channel, ...data }; },
      isBillingDeliverySent: () => false
    };
    const handler = createHodleBillingHandler({
      store,
      settings: {
        apiKey: "hodle_sandbox_key", environment: "sandbox", walletAddress: "0x1111111111111111111111111111111111111111",
        asset: "USDT", network: "polygon", counterpartyName: "Titular da carteira",
        counterpartyCountry: "BR", walletReason: "Purchase of digital assets for my own wallet",
        kycApproved: true, thirdPartyDepositsEnabled: true
      },
      env: { RESEND_API_KEY: "resend-key", NEXCODE_EMAIL_FROM: "NexCode <billing@example.com>" },
      fetchImpl: async (url, options = {}) => {
        calls.push({ url: String(url), method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
        if (String(url) === "https://sandbox-api.hodle.com.br/api/deposit/asset") {
          return response({ success: true, externalId: "nexcode-invoice-456", qrCode: "000201PIX-TEST", expiresAt: "2026-12-22T12:30:00.000Z" });
        }
        if (String(url) === "https://api.resend.com/emails") return response({ id: "email-hodle-456" });
        throw new Error("Unexpected URL: " + url);
      }
    });
    const result = await handler({ invoiceId: invoice.id });
    expect(result).toMatchObject({ provider: "hodle", providerReference: "nexcode-invoice-456", deliveredChannels: 1 });
    expect(calls[0].body).toMatchObject({ value: 10000, asset: "USDT", network: "polygon", externalId: "nexcode-invoice-456" });
    expect(stored.payment.pixPayload).toBe("000201PIX-TEST");
    expect(stored.delivery.providerMessageId).toBe("email-hodle-456");
  });

  it("blocks third-party invoices until Hodle explicitly enables third-party Pix", async () => {
    const handler = createHodleBillingHandler({
      store: { getInvoiceContext: () => ({ id: "invoice-1", amount_cents: 10000, status: "scheduled", billing_consent: true, billing_channels: ["email"], client_status: "active" }) },
      settings: { apiKey: "hodle_key", kycApproved: true, thirdPartyDepositsEnabled: false }
    });
    await expect(handler({ invoiceId: "invoice-1" })).rejects.toThrow(/habilitar depósitos Pix de terceiros/);
  });

  it("marks an invoice paid only after a signed Hodle success webhook and API confirmation", async () => {
    const rawBody = JSON.stringify({ event: "DEPOSIT_ASSET_SUCCESS", data: { eventId: "evt-hodle-1", externalId: "nexcode-invoice-789" } });
    const timestamp = String(Math.floor(Date.now() / 1000)), secret = "a".repeat(64);
    const signature = createHmac("sha256", secret).update(timestamp + "." + rawBody).digest("hex");
    const recorded = [];
    const store = {
      hasProviderEvent: () => false,
      getInvoiceByProviderReference: () => ({ id: "invoice-789", amount_cents: 10000 }),
      recordVerifiedPayment: value => recorded.push(["payment", value]),
      recordProviderEvent: (...args) => recorded.push(["event", ...args])
    };
    const result = await verifyHodlePaymentEvent({
      rawBody, signature, timestamp, secret,
      settings: { apiKey: "hodle_key", environment: "sandbox" },
      store,
      fetchImpl: async url => {
        expect(String(url)).toBe("https://sandbox-api.hodle.com.br/api/deposit/asset/nexcode-invoice-789");
        return response({ success: true, data: { externalId: "nexcode-invoice-789", status: "COMPLETED", valueInBrl: "100.00" } });
      }
    });
    expect(result).toMatchObject({ verified: true, eventType: "DEPOSIT_ASSET_SUCCESS", invoiceId: "invoice-789" });
    expect(recorded[0][1]).toMatchObject({ invoiceId: "invoice-789", amountCents: 10000, verified: true });
    expect(recorded[1]).toEqual(["event", "hodle", "evt-hodle-1", "DEPOSIT_ASSET_SUCCESS", "nexcode-invoice-789"]);
  });
});


describe("WhatsApp Edition notification bridge", () => {
  it("uses the private SMTP and Baileys bridge for consented Hodle invoices", async () => {
    const calls = [], deliveries = [];
    const invoice = {
      id: "invoice-bridge", status: "scheduled", due_at: "2026-12-22T12:00:00.000Z",
      amount_cents: 10000, client_name: "Cliente Bridge", client_email: "client@example.com",
      client_phone: "5562999990000", client_status: "active", billing_consent: true,
      billing_channels: ["email", "whatsapp"], contract_description: "Manutenção mensal",
      provider_reference: null, pix_payload: null
    };
    const store = {
      getInvoiceContext: () => invoice,
      setInvoicePaymentData: (_id, data) => Object.assign(invoice, { provider_reference: data.providerReference, pix_payload: data.pixPayload, payment_url: data.paymentUrl }),
      claimBillingDelivery: (_id, channel) => ({ claimed: true, sent: false }),
      finishBillingDelivery: (_id, channel, data) => deliveries.push({ channel, ...data }),
      isBillingDeliverySent: () => false
    };
    const handler = createHodleBillingHandler({
      store,
      settings: {
        apiKey: "hodle-key", environment: "sandbox", walletAddress: "0x1111111111111111111111111111111111111111",
        asset: "USDT", network: "polygon", counterpartyName: "Titular", counterpartyCountry: "BR",
        walletReason: "Purchase of digital assets for my own wallet", kycApproved: true,
        thirdPartyDepositsEnabled: true,
        email: { host: "smtp.example.com", port: 587, secure: false, user: "mailer", pass: "smtp-secret", from: "NexCode <billing@example.com>" }
      },
      env: { NEXCODE_WHATSAPP_BRIDGE_URL: "http://127.0.0.1:4174", NEXCODE_WHATSAPP_BRIDGE_TOKEN: "bridge-token" },
      fetchImpl: async (url, options = {}) => {
        const body = options.body ? JSON.parse(options.body) : null;
        calls.push({ url: String(url), body, authorization: options.headers?.authorization });
        if (String(url) === "https://sandbox-api.hodle.com.br/api/deposit/asset") return response({ success: true, externalId: "nexcode-invoice-bridge", qrCode: "PIX-BRIDGE", expiresAt: "2026-12-22T12:30:00.000Z" });
        if (String(url) === "http://127.0.0.1:4174/send-email") return response({ id: "smtp-bridge-id" });
        if (String(url) === "http://127.0.0.1:4174/send-whatsapp") return response({ id: "baileys-bridge-id" });
        throw new Error("Unexpected URL: " + url);
      }
    });
    const result = await handler({ invoiceId: invoice.id });
    expect(result.deliveredChannels).toBe(2);
    expect(calls.map(call => call.url)).toEqual([
      "https://sandbox-api.hodle.com.br/api/deposit/asset",
      "http://127.0.0.1:4174/send-email",
      "http://127.0.0.1:4174/send-whatsapp"
    ]);
    expect(calls[1].body.email.pass).toBe("smtp-secret");
    expect(calls[2].body).toMatchObject({ to: "5562999990000", pixPayload: "PIX-BRIDGE" });
    expect(deliveries.map(item => item.providerMessageId)).toEqual(["smtp-bridge-id", "baileys-bridge-id"]);
  });
});


describe("approval-gated outreach", () => {
  it("sends only documented and approved lead contact through the local bridge", async () => {
    const calls = [], finished = [];
    const lead = {
      id: "lead-outreach", company_name: "Empresa Exemplo", contact_permission: "consented",
      contact_permission_evidence: "Consentimento registrado em formulário em 2026-12-01.",
      contact_email: "contato@example.com", contact_phone: "5562999990000", opt_out_at: null
    };
    const store = {
      getLead: () => lead,
      beginOutreach: input => ({ duplicate: false, contentHash: input.contentHash }),
      finishOutreach: input => finished.push(input)
    };
    const handler = createOutreachHandler({
      store,
      env: { NEXCODE_WHATSAPP_BRIDGE_URL: "http://127.0.0.1:4174", NEXCODE_WHATSAPP_BRIDGE_TOKEN: "bridge-token" },
      settings: { email: { host: "smtp.example.com", port: 587, secure: false, user: "mailer", pass: "smtp-secret", from: "NexCode <sales@example.com>" } },
      fetchImpl: async (url, options = {}) => {
        const body = options.body ? JSON.parse(options.body) : null;
        calls.push({ url: String(url), body, key: options.headers?.["idempotency-key"] });
        return response({ id: "message-" + calls.length });
      }
    });
    const email = await handler({ approvalId: "approval-1", leadId: lead.id, channel: "email", recipient: lead.contact_email, subject: "Uma sugestão", message: "Olá, temos uma ideia para seu site." });
    const whatsapp = await handler({ approvalId: "approval-2", leadId: lead.id, channel: "whatsapp", recipient: lead.contact_phone, message: "Olá, podemos apresentar uma proposta?" });
    expect(email.sent).toBe(true);
    expect(whatsapp.sent).toBe(true);
    expect(calls.map(item => item.url)).toEqual(["http://127.0.0.1:4174/send-email", "http://127.0.0.1:4174/send-whatsapp"]);
    expect(calls[0].body.email.pass).toBe("smtp-secret");
    expect(calls[1].body.to).toBe(lead.contact_phone);
    expect(finished).toHaveLength(2);
    lead.contact_opt_out_channels = ["whatsapp"];
    const blocked = await handler({ approvalId: "approval-3", leadId: lead.id, channel: "whatsapp", recipient: lead.contact_phone, message: "Outra mensagem" });
    expect(blocked.skipped).toBe("channel_opted_out");
  });

  it("blocks a lead without documented permission or after opt-out", async () => {
    const lead = { id: "lead-blocked", contact_permission: "unknown", contact_permission_evidence: null, opt_out_at: null };
    const store = { getLead: () => lead, beginOutreach: () => { throw new Error("must not be called"); } };
    const handler = createOutreachHandler({ store, env: {} });
    await expect(handler({ leadId: lead.id, channel: "email", message: "Olá" })).resolves.toMatchObject({ skipped: "permission_missing" });
    lead.contact_permission = "consented";
    lead.contact_permission_evidence = "Consentimento registrado";
    lead.opt_out_at = "2026-12-19T00:00:00.000Z";
    await expect(handler({ leadId: lead.id, channel: "email", message: "Olá" })).resolves.toMatchObject({ skipped: "opted_out" });
  });
});
