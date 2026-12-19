import { describe, expect, it } from "vitest";
import { createProspectingHandler } from "./auto-prospecting.js";

const reply = value => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify(value)
});

describe("Google Places lead discovery", () => {
  it("requires an explicit API key and search query", () => {
    expect(createProspectingHandler({ env: {} })).toBeNull();
    expect(createProspectingHandler({ env: { GOOGLE_MAPS_API_KEY: "test" } })).toBeNull();
  });

  it("creates candidates without treating public phone numbers as consent", async () => {
    const leads = [];
    const store = {
      getStatus: () => ({ enabled: true, paused: false, killSwitch: false }),
      countLeadsCreatedSince: () => 0,
      createLead: value => { leads.push(value); return value; }
    };
    const handler = createProspectingHandler({
      env: {
        GOOGLE_MAPS_API_KEY: "places-key",
        NEXCODE_AUTO_PROSPECT_QUERIES: "restaurantes em cidade X",
        NEXCODE_AUTO_DAILY_LEAD_LIMIT: "5"
      },
      fetchImpl: async (url, options) => {
        expect(String(url)).toBe("https://places.googleapis.com/v1/places:searchText");
        expect(options.method).toBe("POST");
        expect(options.headers["X-Goog-Api-Key"]).toBe("places-key");
        return reply({
          places: [
            {
              id: "place-1",
              displayName: { text: "Restaurante sem site" },
              formattedAddress: "Centro, Cidade X, BR",
              nationalPhoneNumber: "+55 62 90000-0000",
              googleMapsUri: "https://maps.google.com/?cid=1"
            },
            {
              id: "place-2",
              displayName: { text: "Empresa com site" },
              websiteUri: "https://example.com",
              googleMapsUri: "https://maps.google.com/?cid=2"
            }
          ]
        });
      }
    });
    const result = await handler({}, { store });
    expect(result.created).toBe(1);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      companyName: "Restaurante sem site",
      contactPhone: "+55 62 90000-0000",
      contactPermission: "unknown",
      dedupeKey: "google-places:place-1"
    });
    expect(leads[0].opportunityReason).toMatch(/não informa um site/);
    expect(leads[0].notes).toMatch(/Permissão de contato: ainda não verificada/);
  });

  it("does not prospect when Auto Mode is disabled", async () => {
    const handler = createProspectingHandler({
      env: {
        GOOGLE_MAPS_API_KEY: "places-key",
        NEXCODE_AUTO_PROSPECT_QUERIES: "cafés"
      },
      fetchImpl: async () => { throw new Error("API must not be called"); }
    });
    const result = await handler({}, {
      store: {
        getStatus: () => ({ enabled: false, paused: false, killSwitch: false }),
        countLeadsCreatedSince: () => 0
      }
    });
    expect(result.skipped).toBe("auto_mode_disabled");
  });

  it("audits weak mobile sites when a PageSpeed key is configured", async () => {
    const leads = [];
    const requests = [];
    const handler = createProspectingHandler({
      env: {
        GOOGLE_MAPS_API_KEY: "places-key",
        PAGESPEED_API_KEY: "psi-key",
        NEXCODE_AUTO_PROSPECT_QUERIES: "clínicas",
        NEXCODE_AUTO_PROSPECT_AUDIT_LIMIT: "1"
      },
      fetchImpl: async (url, options = {}) => {
        requests.push(String(url));
        if (String(url).startsWith("https://places.googleapis.com")) {
          return reply({ places: [{ id: "place-3", displayName: { text: "Clínica exemplo" }, websiteUri: "https://example.com", googleMapsUri: "https://maps.google.com/?cid=3" }] });
        }
        return reply({ lighthouseResult: { categories: {
          performance: { score: 0.3 }, seo: { score: 0.9 }, accessibility: { score: 0.9 }
        } } });
      }
    });
    const result = await handler({}, {
      store: {
        getStatus: () => ({ enabled: true, paused: false, killSwitch: false }),
        countLeadsCreatedSince: () => 0,
        createLead: lead => leads.push(lead)
      }
    });
    expect(result.created).toBe(1);
    expect(requests.some(url => url.includes("www.googleapis.com/pagespeedonline"))).toBe(true);
    expect(leads[0].opportunityReason).toMatch(/desempenho móvel 30\/100/);
  });
});
