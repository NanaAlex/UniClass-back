// ===== Testes de src/routes/authRoutes.ts =====
// Prova QUAIS rotas existem, QUAIS exigem sessão e que o middleware está ligado.
// A lógica de cada controller é testada à parte; aqui os controllers são falsos.
import { describe, test, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import express from "express";

// Controllers falsos, criados antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  login: vi.fn(),
  registro: vi.fn(),
  usuarioLogado: vi.fn(),
  logout: vi.fn(),
  alterarSenha: vi.fn(),
  verConvite: vi.fn(),
  aceitarVinculo: vi.fn(),
  solicitarRecuperacaoSenha: vi.fn(),
  verificarTokenRecuperacao: vi.fn(),
  redefinirSenha: vi.fn(),
}));

vi.mock("../src/controllers/authController", () => ({
  login: falsos.login,
  registro: falsos.registro,
  usuarioLogado: falsos.usuarioLogado,
  logout: falsos.logout,
  alterarSenha: falsos.alterarSenha,
}));
vi.mock("../src/controllers/conviteController", () => ({
  verConvite: falsos.verConvite,
  aceitarVinculo: falsos.aceitarVinculo,
}));
vi.mock("../src/controllers/recuperacaoSenhaController", () => ({
  solicitarRecuperacaoSenha: falsos.solicitarRecuperacaoSenha,
  verificarTokenRecuperacao: falsos.verificarTokenRecuperacao,
  redefinirSenha: falsos.redefinirSenha,
}));

// Banco falso (o middleware de sessão de verdade vai usá-lo)
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

import pool from "../src/database/connection";
import rotasAuth from "../src/routes/authRoutes";

const query = pool.query as any;

// Mini-aplicação só com as rotas de /auth
function criarApp() {
  const app = express();
  app.use(express.json());
  app.use("/auth", rotasAuth);
  return app;
}

beforeEach(() => {
  query.mockReset();

  // Todo controller falso responde 200 e devolve o que recebeu,
  // assim o teste enxerga os parâmetros da URL e o usuário da sessão
  Object.values(falsos).forEach((fn) => {
    fn.mockReset();
    fn.mockImplementation((req: any, res: any) =>
      res.status(200).json({
        chamado: true,
        params: req.params,
        usuario: res.locals.usuario ?? null,
      })
    );
  });
});

// Faz o banco falso responder como se o token fosse de uma sessão válida
function sessaoValida(tipo = "PROFESSOR") {
  query.mockImplementation(async (sql: string) =>
    sql.includes("SELECT")
      ? [[{ id_sessao: 5, id_usuario: 11, tipo_usuario: tipo, ativo: 1 }]]
      : [{}]
  );
}

// ---------- Rotas públicas (sem sessão) ----------
describe("authRoutes: rotas públicas", () => {
  test.each([
    ["post", "/auth/login", "login"],
    ["post", "/auth/register", "registro"],
    ["get", "/auth/convites/abc", "verConvite"],
    ["post", "/auth/convites/abc/aceitar", "aceitarVinculo"],
    ["post", "/auth/recuperar-senha", "solicitarRecuperacaoSenha"],
    ["get", "/auth/recuperar-senha/abc", "verificarTokenRecuperacao"],
    ["post", "/auth/redefinir-senha", "redefinirSenha"],
  ] as const)("%s %s chega ao controller %s sem exigir sessão", async (metodo, caminho, nome) => {
    const resposta = await request(criarApp())[metodo](caminho);

    expect(resposta.status).toBe(200);
    expect(falsos[nome]).toHaveBeenCalledTimes(1);
    // Rota pública não consulta sessão no banco
    expect(query).not.toHaveBeenCalled();
  });

  test("o token do convite chega ao controller pelo parâmetro da URL", async () => {
    const resposta = await request(criarApp()).get("/auth/convites/token-do-convite");

    expect(resposta.body.params).toEqual({ token: "token-do-convite" });
  });

  test("o token de recuperação de senha chega ao controller pelo parâmetro da URL", async () => {
    const resposta = await request(criarApp()).get("/auth/recuperar-senha/token-de-recuperacao");

    expect(resposta.body.params).toEqual({ token: "token-de-recuperacao" });
  });
});

// ---------- Rotas protegidas (exigem sessão) ----------
describe("authRoutes: rotas protegidas", () => {
  const protegidas = [
    ["post", "/auth/logout", "logout"],
    ["get", "/auth/eu", "usuarioLogado"],
    ["put", "/auth/senha", "alterarSenha"],
  ] as const;

  test.each(protegidas)("%s %s sem token responde 401 e não chega ao controller", async (metodo, caminho, nome) => {
    const resposta = await request(criarApp())[metodo](caminho);

    expect(resposta.status).toBe(401);
    expect(resposta.body).toEqual({ error: "Sessão não informada" });
    expect(falsos[nome]).not.toHaveBeenCalled();
  });

  test.each(protegidas)("%s %s com token inválido responde 401 e não chega ao controller", async (metodo, caminho, nome) => {
    query.mockResolvedValue([[]]); // banco não acha a sessão

    const resposta = await request(criarApp())
      [metodo](caminho)
      .set("Authorization", "Bearer token-invalido");

    expect(resposta.status).toBe(401);
    expect(resposta.body).toEqual({ error: "Sessão inválida ou expirada" });
    expect(falsos[nome]).not.toHaveBeenCalled();
  });

  test.each(protegidas)("%s %s com sessão válida chega ao controller com o usuário", async (metodo, caminho, nome) => {
    sessaoValida("ADMINISTRADOR");

    const resposta = await request(criarApp())
      [metodo](caminho)
      .set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(200);
    expect(falsos[nome]).toHaveBeenCalledTimes(1);
    // O middleware deixou o usuário pronto para o controller usar
    expect(resposta.body.usuario).toEqual({
      id: 11,
      tipoUsuario: "ADMINISTRADOR",
      idSessao: 5,
    });
  });
});

// ---------- Métodos e caminhos que não existem ----------
describe("authRoutes: o que não existe", () => {
  test.each([
    ["get", "/auth/login"], // login é só POST
    ["get", "/auth/logout"], // logout é só POST
    ["delete", "/auth/eu"], // /eu é só GET
    ["get", "/auth/nao-existe"],
  ] as const)("%s %s não é uma rota (404)", async (metodo, caminho) => {
    const resposta = await request(criarApp())[metodo](caminho);

    expect(resposta.status).toBe(404);
  });
});