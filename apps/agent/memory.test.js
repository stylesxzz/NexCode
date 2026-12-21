import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  addMemory,
  clearMemory,
  deleteMemory,
  getMemoryStats,
  loadMemoryStore,
  normalizeMemoryStore,
  recordInteraction,
  retrieveMemories,
  saveMemoryStore,
  setMemorySettings
} from "./memory.js";

let temporaryDirectories = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.map(path => rm(path, { recursive: true, force: true })));
  temporaryDirectories = [];
});

describe("persistent adaptive memory", () => {
  it("migrates legacy flat nodes into the episodes branch", () => {
    const store = normalizeMemoryStore({
      nodes: [{ id: "legacy-1", label: "Antiga memória", detail: "Contexto anterior", at: 1700000000000 }],
      edges: []
    });
    const legacy = store.nodes.find(node => node.id === "legacy-1");
    expect(legacy?.kind).toBe("episode");
    expect(legacy?.parentId).toBe("root-episodes");
    expect(store.nodes.find(node => node.id === "root-preferences")?.kind).toBe("category");
  });

  it("stores a conversation and learns an explicit preference", () => {
    const store = normalizeMemoryStore({});
    const created = recordInteraction(store, {
      userMessage: "Prefiro que o NexCode sempre atualize a documentação junto com o código.",
      assistantMessage: "Entendido. A alteração será documentada.",
      mode: "development"
    });
    expect(created.some(node => node.kind === "episode")).toBe(true);
    expect(created.some(node => node.kind === "preference")).toBe(true);
    expect(getMemoryStats(store).preferences).toBe(1);
    expect(retrieveMemories(store, "documentação código", 5).length).toBeGreaterThan(0);
  });

  it("does not automatically capture sensitive personal topics", () => {
    const store = normalizeMemoryStore({});
    const created = recordInteraction(store, {
      userMessage: "Quero conversar sobre minha ansiedade e medicação.",
      assistantMessage: "Vamos conversar com cuidado."
    });
    expect(created).toEqual([]);
    expect(getMemoryStats(store).total).toBe(0);
  });

  it("redacts credentials before storing an episode", () => {
    const store = normalizeMemoryStore({});
    recordInteraction(store, {
      userMessage: "Configure a integração",
      assistantMessage: "Use sk-123456789012345678901234567890 para autenticar."
    });
    const episode = store.nodes.find(node => node.kind === "episode");
    expect(episode?.detail).not.toContain("sk-123456789012345678901234567890");
    expect(episode?.detail).toContain("[SEGREDO REMOVIDO]");
  });

  it("ranks relevant and pinned memories above unrelated ones", () => {
    const store = normalizeMemoryStore({});
    const relevant = addMemory(store, {
      category: "projects",
      kind: "project",
      label: "NexCode",
      detail: "O NexCode deve manter documentação e testes junto das mudanças.",
      importance: 0.9
    });
    addMemory(store, {
      category: "projects",
      kind: "project",
      label: "Outro projeto",
      detail: "Aplicativo experimental de receitas culinárias."
    });
    const results = retrieveMemories(store, "NexCode documentação testes", 5);
    expect(results[0]?.id).toBe(relevant.id);
  });

  it("deletes descendants and can clear all memories while preserving categories", () => {
    const store = normalizeMemoryStore({});
    const parent = addMemory(store, {
      category: "projects",
      kind: "project",
      label: "Projeto",
      detail: "Projeto principal"
    });
    const child = addMemory(store, {
      category: "learnings",
      kind: "lesson",
      parentId: parent.id,
      label: "Lição",
      detail: "Uma lição dependente do projeto."
    });
    expect(deleteMemory(store, parent.id)).toBe(true);
    expect(store.nodes.some(node => node.id === child.id)).toBe(false);
    addMemory(store, { category: "preferences", kind: "preference", label: "Estilo", detail: "Tema escuro." });
    clearMemory(store);
    expect(store.nodes.every(node => node.kind === "category")).toBe(true);
  });

  it("persists settings and the tree across reloads", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nexcode-memory-"));
    temporaryDirectories.push(directory);
    const file = join(directory, "memory.json");
    const store = normalizeMemoryStore({});
    addMemory(store, {
      category: "preferences",
      kind: "preference",
      label: "Tema",
      detail: "Preferência por tema escuro."
    });
    setMemorySettings(store, { autoCapture: false });
    await saveMemoryStore(file, store);
    const persisted = JSON.parse(await readFile(file, "utf8"));
    const loaded = await loadMemoryStore(file);
    expect(persisted.version).toBe(2);
    expect(loaded.settings.autoCapture).toBe(false);
    expect(loaded.nodes.some(node => node.label === "Tema")).toBe(true);
  });
});
