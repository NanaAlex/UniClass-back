// ===== Testes de src/app.ts (montagem do servidor: CORS, 404, erros) =====
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";

// Conexão falsa com o MySQL (nada de banco de verdade)
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

// dotenv falso: o teste NÃO lê o seu .env de verdade
vi.mock("dotenv", () => ({
  default: { config: vi.fn() },
}));

// As três rotas reais são trocadas por rotas mínimas de teste.
// Aqui só queremos provar que o app as monta nos caminhos certos.
vi.mock("../src/routes/authRoutes", async () => {
  const { Router } = await import("express");
  const r = Router();
  r.get("/ping", (_req, res) => res.json({ rota: "auth" }));
  r.post("/eco", (req, res) => res.json(req.body)); // devolve o corpo recebido
  r.get("/erro", () => {
    throw new Error("boom"); // simula um erro inesperado
  });
  return { default: r };
});
vi.mock("../src/routes/professorRoutes", async () => {
  const { Router } = await import("express");
  const r = Router();
  r.get("/ping", (_req, res) => res.json({ rota: "professor" }));
  return { default: r };
});
vi.mock("../src/routes/adminRoutes", async () => {
  const { Router } = await import("express");
  const r = Router();
  r.get("/ping", (_req, res) => res.json({ rota: "admin" }));
  return { default: r };
});

import pool from "../src/database/connection";

const ambienteOriginal = { ...process.env };

// Carrega o app "do zero" (o CORS é lido do ambiente quando o arquivo carrega)
async function carregarApp() {
  vi.resetModules();
  const modulo = await import("../src/app");
  return modulo.default;
}

beforeEach(() => {
  delete process.env.CORS_ORIGINS;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...ambienteOriginal };
});

// ---------- Rotas e montagem ----------
describe("app: rotas", () => {
  test("GET / responde que a API está rodando", async () => {
    const app = await carregarApp();

    const resposta = await request(app).get("/");

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ message: "API está rodando" });
  });

  test.each([
    ["/auth/ping", "auth"],
    ["/professor/ping", "professor"],
    ["/admin/ping", "admin"],
  ])("monta %s na rota certa", async (caminho, nome) => {
    const app = await carregarApp();

    const resposta = await request(app).get(caminho);

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ rota: nome });
  });

  test("rota inexistente responde 404 em JSON", async () => {
    const app = await carregarApp();

    const resposta = await request(app).get("/nao-existe");

    expect(resposta.status).toBe(404);
    expect(resposta.body).toEqual({ error: "Rota não encontrada" });
  });

  test("importar o app NÃO inicia a agenda dos formulários", async () => {
    await carregarApp();

    // Se a agenda tivesse iniciado, o banco falso teria sido consultado
    expect((pool.query as any)).not.toHaveBeenCalled();
  });
});

// ---------- Corpo da requisição (JSON) ----------
describe("app: corpo JSON", () => {
  test("lê o JSON enviado no corpo", async () => {
    const app = await carregarApp();

    const resposta = await request(app).post("/auth/eco").send({ nome: "Ana" });

    expect(resposta.status).toBe(200);
    expect(resposta.body).toEqual({ nome: "Ana" });
  });

  test("JSON mal formado responde 400 com mensagem clara", async () => {
    const app = await carregarApp();

    const resposta = await request(app)
      .post("/auth/eco")
      .set("Content-Type", "application/json")
      .send('{"nome": ');

    expect(resposta.status).toBe(400);
    expect(resposta.body).toEqual({
      error: "Corpo da requisição inválido: envie um JSON válido",
    });
  });

  test("corpo grande demais responde 413", async () => {
    const app = await carregarApp();

    // O limite padrão do express.json() é 100 kb; aqui mandamos ~200 kb
    const resposta = await request(app)
      .post("/auth/eco")
      .send({ texto: "x".repeat(200_000) });

    expect(resposta.status).toBe(413);
    expect(resposta.body).toEqual({ error: "Corpo da requisição muito grande" });
  });
});

// ---------- Erro inesperado ----------
describe("app: erro não tratado", () => {
  test("responde 500 genérico, sem vazar detalhes, e registra no console", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = await carregarApp();

    const resposta = await request(app).get("/auth/erro");

    expect(resposta.status).toBe(500);
    expect(resposta.body).toEqual({ error: "Erro interno do servidor" });
    // Nada do erro real (mensagem ou stack) aparece para quem chamou
    expect(JSON.stringify(resposta.body)).not.toContain("boom");
    expect(JSON.stringify(resposta.body)).not.toContain("at ");
    // Mas o erro fica registrado no servidor
    expect(log).toHaveBeenCalledWith("Erro não tratado:", expect.any(Error));
  });
});

// ---------- CORS ----------
describe("app: CORS", () => {
  test("sem CORS_ORIGINS, libera qualquer origem", async () => {
    const app = await carregarApp();

    const resposta = await request(app).get("/").set("Origin", "https://qualquer.com");

    expect(resposta.headers["access-control-allow-origin"]).toBe("*");
  });

  test("com CORS_ORIGINS, libera só as origens da lista", async () => {
    // Repare: espaço depois da vírgula e barra no final são ignorados
    process.env.CORS_ORIGINS = "https://uniclass.vercel.app/, http://localhost:3000";
    const app = await carregarApp();

    const permitida = await request(app).get("/").set("Origin", "https://uniclass.vercel.app");
    const outraPermitida = await request(app).get("/").set("Origin", "http://localhost:3000");
    const barrada = await request(app).get("/").set("Origin", "https://site-malicioso.com");

    expect(permitida.headers["access-control-allow-origin"]).toBe("https://uniclass.vercel.app");
    expect(outraPermitida.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    // Origem fora da lista não recebe o cabeçalho de liberação
    expect(barrada.headers["access-control-allow-origin"]).toBeUndefined();
  });
});