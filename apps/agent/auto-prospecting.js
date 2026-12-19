const GOOGLE_PLACES_URL = "https://places.googleapis.com/v1/places:searchText";
const PAGE_SPEED_URL = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

async function jsonRequest(fetchImpl, url, options = {}) {
  const response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(options.timeout || 20000) });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; }
  catch { throw new Error("A API de prospecção retornou JSON inválido."); }
  if (!response.ok) throw new Error(String(data.error?.message || data.message || ("HTTP " + response.status)).slice(0, 800));
  return data;
}

function parseQueries(value) {
  return String(value || "").split(";").map(item => item.trim()).filter(Boolean).slice(0, 20);
}

async function auditWebsite(fetchImpl, website, apiKey) {
  const url = new URL(website);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    return { available: false, reason: "URL inválida" };
  }
  const endpoint = new URL(PAGE_SPEED_URL);
  endpoint.searchParams.set("url", url.toString());
  endpoint.searchParams.set("strategy", "MOBILE");
  endpoint.searchParams.append("category", "PERFORMANCE");
  endpoint.searchParams.append("category", "SEO");
  endpoint.searchParams.append("category", "ACCESSIBILITY");
  if (apiKey) endpoint.searchParams.set("key", apiKey);
  try {
    const data = await jsonRequest(fetchImpl, endpoint, { timeout: 60000 });
    const categories = data.lighthouseResult?.categories || {};
    const score = key => Number.isFinite(categories[key]?.score) ? categories[key].score : null;
    return {
      available: true,
      performance: score("performance"),
      seo: score("seo"),
      accessibility: score("accessibility")
    };
  } catch (error) {
    return { available: false, reason: error.message };
  }
}

export function createProspectingHandler({ env = process.env, fetchImpl = fetch, now = () => new Date() } = {}) {
  const apiKey = env.GOOGLE_MAPS_API_KEY;
  const queries = parseQueries(env.NEXCODE_AUTO_PROSPECT_QUERIES);
  if (!apiKey || !queries.length) return null;
  const dailyLimit = Math.max(1, Math.min(100, Number(env.NEXCODE_AUTO_DAILY_LEAD_LIMIT) || 10));
  const auditLimit = Math.max(0, Math.min(10, Number(env.NEXCODE_AUTO_PROSPECT_AUDIT_LIMIT) || 3));
  const fieldMask = [
    "places.id",
    "places.displayName",
    "places.formattedAddress",
    "places.websiteUri",
    "places.nationalPhoneNumber",
    "places.googleMapsUri",
    "places.primaryType",
    "places.businessStatus"
  ].join(",");

  return async (_payload, { store }) => {
    const status = store.getStatus();
    if (!status.enabled || status.paused || status.killSwitch) return { skipped: "auto_mode_disabled" };
    const start = new Date(now());
    start.setUTCHours(0, 0, 0, 0);
    let remaining = Math.max(0, dailyLimit - store.countLeadsCreatedSince(start.toISOString()));
    if (!remaining) return { created: 0, reason: "daily_lead_limit_reached" };

    let created = 0, reviewed = 0, duplicates = 0, excluded = 0;
    const auditKey = env.PAGESPEED_API_KEY || "";
    for (const query of queries) {
      if (remaining <= 0) break;
      const data = await jsonRequest(fetchImpl, GOOGLE_PLACES_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": fieldMask
        },
        body: JSON.stringify({
          textQuery: query,
          pageSize: Math.min(20, Math.max(5, remaining * 2)),
          languageCode: "pt-BR",
          regionCode: "BR"
        })
      });
      for (const place of data.places || []) {
        if (remaining <= 0) break;
        if (!place.id || place.businessStatus === "CLOSED_PERMANENTLY") { excluded++; continue; }
        const website = place.websiteUri || "";
        let reason = "";
        let audit = null;
        if (!website) {
          reason = "O cadastro público do Google Places não informa um site oficial.";
        } else if (reviewed < auditLimit && auditKey) {
          audit = await auditWebsite(fetchImpl, website, auditKey);
          reviewed++;
          const weakScores = [];
          if (audit.performance !== null && audit.performance < 0.55) weakScores.push("desempenho móvel " + Math.round(audit.performance * 100) + "/100");
          if (audit.seo !== null && audit.seo < 0.55) weakScores.push("SEO técnico " + Math.round(audit.seo * 100) + "/100");
          if (audit.accessibility !== null && audit.accessibility < 0.55) weakScores.push("acessibilidade " + Math.round(audit.accessibility * 100) + "/100");
          if (weakScores.length) reason = "O site apresenta pontos técnicos de melhoria: " + weakScores.join(", ") + ".";
        }
        if (!reason) { excluded++; continue; }
        const sourceUrl = place.googleMapsUri || "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(place.displayName?.text || query);
        const notes = [
          "Fonte: Google Places API (New).",
          place.formattedAddress ? "Endereço público: " + place.formattedAddress : "",
          place.primaryType ? "Categoria: " + place.primaryType : "",
          place.nationalPhoneNumber ? "Telefone listado publicamente: " + place.nationalPhoneNumber : "",
          audit ? "PageSpeed Insights mobile: " + JSON.stringify(audit) : "",
          "Permissão de contato: ainda não verificada. Não enviar marketing antes de validar canal, base legal e regras da plataforma."
        ].filter(Boolean).join("\n");
        try {
          store.createLead({
            companyName: place.displayName?.text || "Empresa sem nome",
            website,
            sourceUrl,
            opportunityReason: reason,
            contactPhone: place.nationalPhoneNumber || "",
            contactPermission: "unknown",
            notes,
            dedupeKey: "google-places:" + place.id
          }, "prospecting-worker");
          created++;
          remaining--;
        } catch (error) {
          if (/duplicado/i.test(error.message)) duplicates++;
          else throw error;
        }
      }
    }
    return { created, duplicates, excluded, audited: reviewed, remainingToday: remaining };
  };
}
