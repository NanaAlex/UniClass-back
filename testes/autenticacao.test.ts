// ===== Testes de src/middlewares/autenticacao.ts =====
// (se o seu arquivo tem outro nome, troque "autenticacao" na linha do import abaixo)
import { describe, test, expect, vi, beforeEach } from "vitest";
import crypto from "crypto";

// Troca a conexão real com o MySQL por uma FALSA
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

import pool from "../src/database/connection";
import {
  verificarSessao,
  somenteProfessor,
  somenteAdministrador,
} from "../src/middlewares/autenticacao";

const query = pool.query as any;

// ---------- Ferramentas para montar "requisição" e "resposta" falsas ----------
// Requisição falsa: só precisa do cabeçalho Authorization
function criarReq(authorization?: string) {
  return { headers: authorization === undefined ? {} : { authorization } } as any;
}

// Resposta falsa: status() devolve ela mesma para permitir res.status(401).json(...)
function criarRes(usuario?: object) {
  const res: any = { locals: usuario ? { usuario } : {} };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

// Calcula o hash do mesmo jeito que o middleware (SHA-256 em hexadecimal)
const hashDe = (token: string) =>
  crypto.createHash("sha256").update(token).digest("hex");

beforeEach(() => {
  query.mockReset();
});

// ---------- verificarSessao ----------
describe("verificarSessao: cabeçalho Authorization", () => {
  test.each([
    ["ausente", undefined],
    ["sem o prefixo Bearer", "abc123"],
    ["com outro esquema (Basic)", "Basic abc123"],
    ["com 'bearer' em minúsculo", "bearer abc123"],
    ["vazio", ""],
  ])("responde 401 'Sessão não informada' quando está %s", async (_descricao, cabecalho) => {
    const res = criarRes();
    const proximo = vi.fn();

    await verificarSessao(criarReq(cabecalho), res, proximo);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: "Sessão não informada" });
    // Nem chega a consultar o banco, e não deixa passar
    expect(query).not.toHaveBeenCalled();
    expect(proximo).not.toHaveBeenCalled();
  });
});

describe("verificarSessao: busca da sessão", () => {
  test("consulta o banco pelo HASH do token, nunca pelo token puro (ADR 014)", async () => {
    query.mockResolvedValueOnce([[]]);

    await verificarSessao(criarReq("Bearer meu-token-secreto"), criarRes(), vi.fn());

    const [sql, parametros] = query.mock.calls[0];
    expect(parametros).toEqual([hashDe("meu-token-secreto")]);
    expect(parametros).not.toContain("meu-token-secreto");
    // Só aceita sessão não encerrada e ainda não expirada
    expect(sql).toContain("encerrada_em IS NULL");
    expect(sql).toContain("expira_em > NOW()");
  });

  test("sessão não encontrada: 401 'Sessão inválida ou expirada'", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();
    const proximo = vi.fn();

    await verificarSessao(criarReq("Bearer qualquer"), res, proximo);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: "Sessão inválida ou expirada" });
    expect(proximo).not.toHaveBeenCalled();
  });

  test("'Bearer ' sem token também termina em 401", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await verificarSessao(criarReq("Bearer "), res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(401);
  });
});

describe("verificarSessao: conta desativada", () => {
  test("responde 403 e NÃO renova a sessão", async () => {
    query.mockResolvedValueOnce([[{ id_sessao: 1, id_usuario: 9, tipo_usuario: "PROFESSOR", ativo: 0 }]]);
    const res = criarRes();
    const proximo = vi.fn();

    await verificarSessao(criarReq("Bearer abc"), res, proximo);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: "Conta desativada" });
    expect(proximo).not.toHaveBeenCalled();
    // Só houve o SELECT; o UPDATE de renovação não rodou
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("verificarSessao: sessão válida", () => {
  const sessaoValida = { id_sessao: 42, id_usuario: 7, tipo_usuario: "ADMINISTRADOR", ativo: 1 };

  beforeEach(() => {
    query
      .mockResolvedValueOnce([[sessaoValida]]) // SELECT
      .mockResolvedValueOnce([{}]); // UPDATE
  });

  test("libera a requisição (chama proximo sem erro e sem responder)", async () => {
    const res = criarRes();
    const proximo = vi.fn();

    await verificarSessao(criarReq("Bearer abc"), res, proximo);

    expect(proximo).toHaveBeenCalledTimes(1);
    expect(proximo).toHaveBeenCalledWith(); // sem argumentos = sem erro
    expect(res.status).not.toHaveBeenCalled();
  });

  test("guarda o usuário em res.locals para os próximos passos", async () => {
    const res = criarRes();

    await verificarSessao(criarReq("Bearer abc"), res, vi.fn());

    expect(res.locals.usuario).toEqual({
      id: 7,
      tipoUsuario: "ADMINISTRADOR",
      idSessao: 42,
    });
  });

  test("renova a sessão por mais 1 hora (expiração deslizante)", async () => {
    await verificarSessao(criarReq("Bearer abc"), criarRes(), vi.fn());

    expect(query).toHaveBeenCalledTimes(2);
    const [sqlUpdate, parametros] = query.mock.calls[1];
    expect(sqlUpdate).toContain("UPDATE sessao");
    expect(sqlUpdate).toContain("ultimo_acesso = NOW()");
    expect(sqlUpdate).toContain("INTERVAL 1 HOUR");
    // Renova exatamente a sessão encontrada
    expect(parametros).toEqual([42]);
  });
});

describe("verificarSessao: falhas do banco", () => {
  test("erro na consulta: 500 'Erro ao verificar sessão' e não libera", async () => {
    query.mockRejectedValueOnce(new Error("banco fora do ar"));
    const res = criarRes();
    const proximo = vi.fn();

    await verificarSessao(criarReq("Bearer abc"), res, proximo);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao verificar sessão" });
    expect(proximo).not.toHaveBeenCalled();
  });

  test("erro ao renovar a sessão: 500 e não libera", async () => {
    query
      .mockResolvedValueOnce([[{ id_sessao: 1, id_usuario: 1, tipo_usuario: "PROFESSOR", ativo: 1 }]])
      .mockRejectedValueOnce(new Error("falha no UPDATE"));
    const res = criarRes();
    const proximo = vi.fn();

    await verificarSessao(criarReq("Bearer abc"), res, proximo);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(proximo).not.toHaveBeenCalled();
  });
});

// ---------- Controle de perfil (RNF de acesso por tipo de usuário) ----------
describe("somenteProfessor", () => {
  test("deixa o PROFESSOR passar", () => {
    const res = criarRes({ tipoUsuario: "PROFESSOR" });
    const proximo = vi.fn();

    somenteProfessor(criarReq(), res, proximo);

    expect(proximo).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });

  test.each(["ADMINISTRADOR", "OUTRO", ""])("barra o perfil '%s' com 403", (tipo) => {
    const res = criarRes({ tipoUsuario: tipo });
    const proximo = vi.fn();

    somenteProfessor(criarReq(), res, proximo);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: "Acesso permitido apenas para professores" });
    expect(proximo).not.toHaveBeenCalled();
  });
});

describe("somenteAdministrador", () => {
  test("deixa o ADMINISTRADOR passar", () => {
    const res = criarRes({ tipoUsuario: "ADMINISTRADOR" });
    const proximo = vi.fn();

    somenteAdministrador(criarReq(), res, proximo);

    expect(proximo).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });

  test.each(["PROFESSOR", "OUTRO", ""])("barra o perfil '%s' com 403", (tipo) => {
    const res = criarRes({ tipoUsuario: tipo });
    const proximo = vi.fn();

    somenteAdministrador(criarReq(), res, proximo);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: "Acesso permitido apenas para administradores" });
    expect(proximo).not.toHaveBeenCalled();
  });
});