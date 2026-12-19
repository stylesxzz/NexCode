(() => {
  const $ = id => document.getElementById(id);
  let editingId = "", currentItems = [];
  const api = async (path, method = "GET", data) => {
    const response = await fetch("/api" + path, { method, credentials: "same-origin",
      headers: { "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "HTTP " + response.status);
    return result;
  };
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[c]);
  async function load() {
    const target = $("svc-list"); if (!target) return;
    try {
      const data = await api("/service-integrations"); currentItems = Array.isArray(data) ? data : (data.items || []);
      target.innerHTML = currentItems.length ? currentItems.map(item => `
        <article class="card" style="margin:12px 0;padding:14px">
          <strong>${escapeHtml(item.name)}</strong> <small>· ${escapeHtml(item.type)}</small>
          <p>${escapeHtml(item.provider || "Provedor não informado")} · ${escapeHtml(item.endpoint || "Sem endpoint")}</p>
          <small>${item.hasSecret ? "Credencial armazenada" : "Sem credencial"} · ${item.enabled ? "Habilitada" : "Desabilitada"}</small>
          <div class="service-actions">
            <button type="button" data-edit-service="${escapeHtml(item.id)}">Editar</button>
            <button type="button" data-toggle-service="${escapeHtml(item.id)}">${item.enabled ? "Desabilitar" : "Habilitar"}</button>
            <button type="button" data-test-service="${escapeHtml(item.id)}" ${item.enabled ? "" : "disabled"}>Testar</button>
            <button type="button" data-remove-service="${escapeHtml(item.id)}">Remover</button>
          </div><small id="svc-test-${escapeHtml(item.id)}" class="service-test-status"></small>
        </article>`).join("") : "<p>Nenhuma integração cadastrada.</p>";
    } catch (error) { target.textContent = error.message; }
  }
  const saveButton = $("svc-save");
  if (saveButton) saveButton.addEventListener("click", async () => {
    const status = $("svc-status"); status.textContent = "Salvando…";
    try {
      await api("/service-integrations", "POST", {
        id: editingId || undefined, name: $("svc-name").value.trim(), type: $("svc-type").value,
        provider: $("svc-provider").value.trim(), endpoint: $("svc-endpoint").value.trim(),
        account: $("svc-account").value.trim(), secret: $("svc-secret").value,
        notes: $("svc-notes").value.trim(), enabled: true
      });
      editingId = ""; $("svc-secret").value = ""; saveButton.textContent = "Salvar integração";
      status.textContent = "Integração salva. Operações reais dependem de um adaptador compatível e testado.";
      await load();
    } catch (error) { status.textContent = error.message; }
  });
  const list = $("svc-list");
  if (list) list.addEventListener("click", async event => {
    const edit = event.target.closest("[data-edit-service]");
    const toggle = event.target.closest("[data-toggle-service]");
    const remove = event.target.closest("[data-remove-service]");
    const test = event.target.closest("[data-test-service]");
    if (edit) {
      const item = currentItems.find(x => x.id === edit.dataset.editService); if (!item) return;
      editingId = item.id; $("svc-name").value = item.name || ""; $("svc-type").value = item.type || "api";
      $("svc-provider").value = item.provider || ""; $("svc-endpoint").value = item.endpoint || "";
      $("svc-account").value = item.account || ""; $("svc-notes").value = item.notes || "";
      $("svc-secret").value = ""; $("svc-secret").placeholder = item.hasSecret ? "Credencial salva — deixe vazio para manter" : "Credencial protegida";
      saveButton.textContent = "Atualizar integração"; $("svc-status").textContent = "Editando " + item.name;
      return;
    }
    if (toggle) {
      const item = currentItems.find(x => x.id === toggle.dataset.toggleService); if (!item) return;
      try { await api("/service-integrations", "POST", { ...item, secret: "••••••••", enabled: !item.enabled }); await load(); }
      catch (error) { $("svc-status").textContent = error.message; }
      return;
    }
    if (test) {
      const status = document.getElementById("svc-test-" + test.dataset.testService);
      status.textContent = "Testando conexão…";
      try {
        const result = await api("/service-integrations/" + encodeURIComponent(test.dataset.testService) + "/test", "POST", {});
        status.textContent = result.message || "Conexão validada.";
      } catch (error) { status.textContent = error.message; }
      return;
    }
    if (remove) {
      if (!confirm("Remover esta integração do NexCode?")) return;
      try { await api("/service-integrations/" + encodeURIComponent(remove.dataset.removeService), "DELETE"); await load(); }
      catch (error) { $("svc-status").textContent = error.message; }
    }
  });
  document.querySelectorAll('[data-tab="services"]').forEach(button => button.addEventListener("click", load));
})();