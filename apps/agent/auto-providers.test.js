import { describe, expect, it } from "vitest";
import { createAsaasBillingHandler, verifyAsaasPaymentEvent } from "./auto-providers.js";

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
