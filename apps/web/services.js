(() => {
  const $ = (id) => document.getElementById(id);
  const token = () => sessionStorage.getItem("nexcode-token") || "";
  const api = async (path, method = "GET", data) => {
    const response = await fetch("/api" + path, {
      method,
      headers: { "content-type": "application/json", authorization: "Bearer " + token() },
      body: data ? JSON.stringify(data) : undefined
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "HTTP " + response.status);
    return result;
  };
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);
  async function load() {
    const target = $("svc-list");
    if (!target) return;
    try {
      const items = await api("/integrations");
      target.innerHTML = items.length ? items.map((item) => `
        <article class="card" style="margin:12px 0;padding:14px">
          <strong>${escapeHtml(item.name)}</strong> <small>· ${escapeHtml(item.type)}</small>
          <p>${escapeHtml(item.provider || "Provedor não informado")} · ${escapeHtml(item.endpoint || "Sem endpoint")}</p>
          <small>${item.hasSecret ? "Credencial armazenada" : "Sem credencial"} · ${item.enabled ? "Habilitada" : "Desabilitada"}</small>
          <button type="button" data-remove-service="${escapeHtml(item.id)}">Remover</button>
        </article>`).join("") : "<p>Nenhuma integração cadastrada.</p>";
    } catch (error) { target.textContent = error.message; }
  }
  const saveButton = $("svc-save");
  if (saveButton) saveButton.addEventListener("click", async () => {
    const status = $("svc-status");
    status.textContent = "Salvando…";
    try {
      await api("/integrations", "POST", {
        name: $("svc-name").value.trim(),
        type: $("svc-type").value,
        provider: $("svc-provider").value.trim(),
        endpoint: $("svc-endpoint").value.trim(),
        account: $("svc-account").value.trim(),
        secret: $("svc-secret").value,
        notes: $("svc-notes").value.trim(),
        enabled: true
      });
      $("svc-secret").value = "";
      status.textContent = "Integração cadastrada no servidor. O adaptador específico ainda precisa estar implementado para executar operações.";
      await load();
    } catch (error) { status.textContent = error.message; }
  });
  const list = $("svc-list");
  if (list) list.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-remove-service]");
    if (!button) return;
    if (!confirm("Remover esta integração do NexCode?")) return;
    try { await api("/integrations/" + encodeURIComponent(button.dataset.removeService), "DELETE"); await load(); }
    catch (error) { alert(error.message); }
  });
  document.querySelectorAll('[data-tab="services"]').forEach((button) => button.addEventListener("click", load));
  if (token()) load();
})();