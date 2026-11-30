// ===== Testes de src/controllers/recuperacaoSenhaController.ts =====
// Recuperação de senha: RF 1.4, CU-003, ADR 012
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "crypto";

// Peças falsas, criadas antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  hash: vi.fn(), // bcrypt.hash
  enviarEmail: vi.fn(),
  emailValido: vi.fn(),
  senhaValida: vi.fn(),
  // "Conexão" usada na transação de redefinirSenha
  conexao: {
    beginTransaction: vi.fn(),
    query: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
    release: vi.fn(),
  },
}));

// Banco falso
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn(), getConnection: vi.fn() },
}));

// bcrypt falso
vi.mock("bcryptjs", () => ({
  default: { hash: falsos.hash },
}));

// E-mail falso: nenhum e-mail de verdade é enviado
vi.mock("../src/utils/email", () => ({
  enviarEmail: falsos.enviarEmail,
}));

// As regras de e-mail e senha já têm teste próprio; aqui só decidimos "vale" ou "não vale"
vi.mock("../src/utils/validacoes", () => ({
  emailValido: falsos.emailValido,
  senhaValida: falsos.senhaValida,
}));

import pool from "../src/database/connection";
import {
  solicitarRecuperacaoSenha,
  verificarTokenRecuperacao,
  redefinirSenha,
} from "../src/controllers/recuperacaoSenhaController";

const query = pool.query as any;
const getConnection = (pool as any).getConnection as any;

// Mensagens que o controller usa (copiadas do código)
const MENSAGEM_ENVIO =
  "Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha";
const MENSAGEM_LINK_INVALIDO = "Este link de recuperação é inválido ou expirou. Solicite um novo.";

// ---------- Ferramentas: requisição e resposta falsas ----------
function criarReq(body: any = {}, params: any = {}) {
  return { body, params } as any;
}

function criarRes() {
  const res: any = { locals: {} };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

const hashDe = (texto: string) =>
  crypto.createHash("sha256").update(texto).digest("hex");

let erroConsole: any;
const ambienteOriginal = { ...process.env };

beforeEach(() => {
  query.mockReset();
  getConnection.mockReset();
  Object.values(falsos).forEach((f: any) => {
    if (typeof f?.mockReset === "function") f.mockReset();
  });
  Object.values(falsos.conexao).forEach((f) => f.mockReset());

  // Padrões: tudo "dá certo"
  getConnection.mockResolvedValue(falsos.conexao);
  falsos.hash.mockResolvedValue("hash-novo");
  falsos.enviarEmail.mockResolvedValue(undefined);
  falsos.senhaValida.mockReturnValue(true);
  // E-mail vazio ou começando com "invalido" não vale; o resto vale
  falsos.emailValido.mockImplementation((e: string) => e !== "" && !e.startsWith("invalido"));

  delete process.env.APP_URL;
  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...ambienteOriginal };
});

// =====================================================================
// 1. solicitarRecuperacaoSenha
// =====================================================================
describe("solicitarRecuperacaoSenha", () => {
  const usuarioDoBanco = { id_usuario: 7, nome: "Ana" };

  // Deixa o banco "dando certo": acha o usuário, invalida os anteriores, grava o novo token (id 500)
  function bancoOk() {
    query
      .mockResolvedValueOnce([[usuarioDoBanco]]) // SELECT usuário
      .mockResolvedValueOnce([{}]) // UPDATE invalida anteriores
      .mockResolvedValueOnce([{ insertId: 500 }]); // INSERT token
  }

  // Pega o token que foi colocado no link do e-mail
  function tokenDoEmail() {
    const texto: string = falsos.enviarEmail.mock.calls[0][2];
    return texto.match(/\/redefinir-senha\/([0-9a-f]{64})/)![1];
  }

  describe("e-mail informado", () => {
    test.each([
      ["ausente", {}],
      ["vazio", { email: "" }],
      ["só espaços", { email: "   " }],
      ["em formato inválido", { email: "invalido" }],
    ])("e-mail %s: 400 'Informe um e-mail válido'", async (_d, corpo) => {
      const res = criarRes();

      await solicitarRecuperacaoSenha(criarReq(corpo), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Informe um e-mail válido" });
      expect(query).not.toHaveBeenCalled();
    });

    test("tira espaços e passa para minúsculas antes de procurar", async () => {
      query.mockResolvedValueOnce([[]]);

      await solicitarRecuperacaoSenha(criarReq({ email: "  ANA@Escola.COM " }), criarRes());

      expect(falsos.emailValido).toHaveBeenCalledWith("ana@escola.com");
      expect(query.mock.calls[0][1]).toEqual(["ana@escola.com"]);
    });
  });

  describe("não revela quem tem conta", () => {
    test("e-mail sem conta (ou conta desativada): 200 e nada é gerado nem enviado", async () => {
      query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await solicitarRecuperacaoSenha(criarReq({ email: "ninguem@escola.com" }), res);

      expect(res.json).toHaveBeenCalledWith({ message: MENSAGEM_ENVIO });
      expect(query).toHaveBeenCalledTimes(1); // só o SELECT
      expect(falsos.enviarEmail).not.toHaveBeenCalled();
    });

    test("só procura contas ATIVAS (RF 1.6)", async () => {
      query.mockResolvedValueOnce([[]]);

      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), criarRes());

      expect(query.mock.calls[0][0]).toContain("ativo = TRUE");
    });

    test("a resposta é IDÊNTICA com e-mail cadastrado ou não", async () => {
      // 1) e-mail que não existe
      query.mockResolvedValueOnce([[]]);
      const semConta = criarRes();
      await solicitarRecuperacaoSenha(criarReq({ email: "ninguem@escola.com" }), semConta);

      // 2) e-mail que existe
      bancoOk();
      const comConta = criarRes();
      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), comConta);

      expect(comConta.json.mock.calls[0]).toEqual(semConta.json.mock.calls[0]);
      expect(comConta.status).not.toHaveBeenCalled();
      expect(semConta.status).not.toHaveBeenCalled(); // ambos 200 (padrão)
    });
  });

  describe("conta existente", () => {
    test("invalida os links anteriores ANTES de criar o novo", async () => {
      bancoOk();

      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), criarRes());

      const [sqlInvalida, paramInvalida] = query.mock.calls[1];
      expect(sqlInvalida).toContain("UPDATE token_recuperacao_senha");
      expect(sqlInvalida).toContain("data_invalidacao = NOW()");
      // Só os que ainda não foram usados nem invalidados
      expect(sqlInvalida).toContain("data_utilizacao IS NULL");
      expect(sqlInvalida).toContain("data_invalidacao IS NULL");
      expect(paramInvalida).toEqual([7]);

      expect(query.mock.calls[2][0]).toContain("INSERT INTO token_recuperacao_senha");
    });

    test("o link vale 1 hora (valor atual do código)", async () => {
      bancoOk();

      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), criarRes());

      const [sql, parametros] = query.mock.calls[2];
      expect(sql).toContain("INTERVAL ? HOUR");
      expect(parametros[2]).toBe(1);
    });

    test("no banco vai só o HASH do token; o token só existe no link do e-mail", async () => {
      bancoOk();

      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), criarRes());

      const token = tokenDoEmail();
      const parametros = query.mock.calls[2][1];
      expect(token).toMatch(/^[0-9a-f]{64}$/);
      expect(parametros[0]).toBe(7);
      expect(parametros[1]).toBe(hashDe(token));
      expect(parametros).not.toContain(token);
    });

    test("responde 200 com a mensagem padrão", async () => {
      bancoOk();
      const res = criarRes();

      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), res);

      expect(res.json).toHaveBeenCalledWith({ message: MENSAGEM_ENVIO });
    });
  });

  describe("e-mail enviado", () => {
    test("o link usa APP_URL e leva o token", async () => {
      process.env.APP_URL = "https://uniclass.exemplo.com";
      bancoOk();

      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), criarRes());

      const [, , texto, html] = falsos.enviarEmail.mock.calls[0];
      const token = tokenDoEmail();
      expect(texto).toContain(`https://uniclass.exemplo.com/redefinir-senha/${token}`);
      expect(html).toContain(`href="https://uniclass.exemplo.com/redefinir-senha/${token}"`);
    });

    test("sem APP_URL, usa o endereço local de desenvolvimento", async () => {
      bancoOk();

      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), criarRes());

      const texto: string = falsos.enviarEmail.mock.calls[0][2];
      expect(texto).toContain("http://localhost:3000/redefinir-senha/");
    });

    test("vai para o e-mail da conta, com assunto, nome e prazo", async () => {
      bancoOk();

      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), criarRes());

      const [destino, assunto, texto] = falsos.enviarEmail.mock.calls[0];
      expect(destino).toBe("ana@escola.com");
      expect(assunto).toBe("Staggy: redefinição de senha");
      expect(texto).toContain("Olá, Ana.");
      expect(texto).toContain("1 hora");
      expect(texto).toContain("só pode ser usado uma vez");
    });

    test("cada pedido gera um token diferente", async () => {
      bancoOk();
      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), criarRes());
      const primeiro = tokenDoEmail();

      bancoOk();
      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), criarRes());
      const texto2: string = falsos.enviarEmail.mock.calls[1][2];
      const segundo = texto2.match(/\/redefinir-senha\/([0-9a-f]{64})/)![1];

      expect(primeiro).not.toBe(segundo);
    });
  });

  describe("falhas", () => {
    test("e-mail não sai: invalida o token criado, responde 502 e registra no log", async () => {
      bancoOk();
      query.mockResolvedValueOnce([{}]); // UPDATE que invalida o token
      falsos.enviarEmail.mockRejectedValue(new Error("SMTP recusou"));
      const res = criarRes();

      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), res);

      const [sql, parametros] = query.mock.calls[3];
      expect(sql).toContain("data_invalidacao = NOW()");
      expect(parametros).toEqual([500]); // o token que acabou de ser criado

      expect(res.status).toHaveBeenCalledWith(502);
      expect(res.json).toHaveBeenCalledWith({
        error: "Não foi possível enviar o e-mail. Tente novamente.",
      });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro no banco: 500 e registra no log", async () => {
      query.mockRejectedValueOnce(new Error("banco fora do ar"));
      const res = criarRes();

      await solicitarRecuperacaoSenha(criarReq({ email: "ana@escola.com" }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao solicitar recuperação de senha" });
      expect(erroConsole).toHaveBeenCalled();
    });
  });
});

// =====================================================================
// 2. verificarTokenRecuperacao
// =====================================================================
describe("verificarTokenRecuperacao", () => {
  test("procura pelo HASH do token, nunca pelo token puro", async () => {
    query.mockResolvedValueOnce([[]]);

    await verificarTokenRecuperacao(criarReq({}, { token: "meu-token" }), criarRes());

    const parametros = query.mock.calls[0][1];
    expect(parametros).toEqual([hashDe("meu-token")]);
    expect(parametros).not.toContain("meu-token");
  });

  test("só vale token não usado, não invalidado, no prazo e de conta ativa", async () => {
    query.mockResolvedValueOnce([[]]);

    await verificarTokenRecuperacao(criarReq({}, { token: "x" }), criarRes());

    const sql: string = query.mock.calls[0][0];
    expect(sql).toContain("data_utilizacao IS NULL");
    expect(sql).toContain("data_invalidacao IS NULL");
    expect(sql).toContain("data_expiracao > NOW()");
    expect(sql).toContain("u.ativo = TRUE");
  });

  test("link válido: responde valido e o e-mail da conta", async () => {
    query.mockResolvedValueOnce([[{ id_token: 1, id_usuario: 7, email: "ana@escola.com" }]]);
    const res = criarRes();

    await verificarTokenRecuperacao(criarReq({}, { token: "x" }), res);

    expect(res.json).toHaveBeenCalledWith({ valido: true, email: "ana@escola.com" });
  });

  test("link inválido ou expirado: 400 com a mensagem padrão", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await verificarTokenRecuperacao(criarReq({}, { token: "x" }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: MENSAGEM_LINK_INVALIDO });
  });

  test("erro no banco: 500 e registra no log", async () => {
    query.mockRejectedValueOnce(new Error("banco fora do ar"));
    const res = criarRes();

    await verificarTokenRecuperacao(criarReq({}, { token: "x" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao verificar link de recuperação" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// 3. redefinirSenha
// =====================================================================
describe("redefinirSenha", () => {
  const corpoValido = {
    token: "token-do-link",
    novaSenha: "Nova@12345",
    confirmacaoSenha: "Nova@12345",
  };

  describe("validações (antes de abrir transação)", () => {
    test.each(["token", "novaSenha", "confirmacaoSenha"])(
      "sem %s responde 400 'Preencha todos os campos'",
      async (campo) => {
        const corpo: any = { ...corpoValido };
        delete corpo[campo];
        const res = criarRes();

        await redefinirSenha(criarReq(corpo), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: "Preencha todos os campos" });
        expect(getConnection).not.toHaveBeenCalled();
      }
    );

    test("confirmação diferente da nova senha: 400", async () => {
      const res = criarRes();

      await redefinirSenha(criarReq({ ...corpoValido, confirmacaoSenha: "Outra@123" }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "A confirmação não corresponde à nova senha" });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("nova senha fraca: 400 (usa a regra senhaValida)", async () => {
      falsos.senhaValida.mockReturnValue(false);
      const res = criarRes();

      await redefinirSenha(criarReq(corpoValido), res);

      expect(falsos.senhaValida).toHaveBeenCalledWith("Nova@12345");
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error:
          "A nova senha deve ter no mínimo 8 caracteres, com letra maiúscula, minúscula, número e caractere especial",
      });
      expect(getConnection).not.toHaveBeenCalled();
    });
  });

  describe("link inválido", () => {
    test("não achou token válido: desfaz, 400 e nada é alterado", async () => {
      falsos.conexao.query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await redefinirSenha(criarReq(corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: MENSAGEM_LINK_INVALIDO });
      expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
      // Só o SELECT rodou; nenhuma senha foi trocada
      expect(falsos.conexao.query).toHaveBeenCalledTimes(1);
      expect(falsos.hash).not.toHaveBeenCalled();
    });

    test("a busca trava a linha (FOR UPDATE) e confere hash, uso, prazo e conta ativa", async () => {
      falsos.conexao.query.mockResolvedValueOnce([[]]);

      await redefinirSenha(criarReq(corpoValido), criarRes());

      const [sql, parametros] = falsos.conexao.query.mock.calls[0];
      // FOR UPDATE: duas requisições com o mesmo link não passam juntas
      expect(sql).toContain("FOR UPDATE");
      expect(sql).toContain("data_utilizacao IS NULL");
      expect(sql).toContain("data_invalidacao IS NULL");
      expect(sql).toContain("data_expiracao > NOW()");
      expect(sql).toContain("u.ativo = TRUE");
      expect(parametros).toEqual([hashDe("token-do-link")]);
      expect(parametros).not.toContain("token-do-link");
    });
  });

  describe("senha redefinida", () => {
    beforeEach(() => {
      falsos.conexao.query
        .mockResolvedValueOnce([[{ id_token: 9, id_usuario: 7 }]]) // SELECT ... FOR UPDATE
        .mockResolvedValue([{}]); // os 3 UPDATEs
    });

    test("responde 200 pedindo para fazer login de novo", async () => {
      const res = criarRes();

      await redefinirSenha(criarReq(corpoValido), res);

      expect(res.json).toHaveBeenCalledWith({
        message: "Senha redefinida com sucesso. Faça login com a nova senha.",
      });
    });

    test("grava a nova senha como hash (bcrypt, custo 10), nunca pura", async () => {
      await redefinirSenha(criarReq(corpoValido), criarRes());

      expect(falsos.hash).toHaveBeenCalledWith("Nova@12345", 10);
      const [sql, parametros] = falsos.conexao.query.mock.calls[1];
      expect(sql).toContain("UPDATE usuario SET senha_hash");
      expect(parametros).toEqual(["hash-novo", 7]);
      expect(parametros).not.toContain("Nova@12345");
    });

    test("marca o link como usado (uso único)", async () => {
      await redefinirSenha(criarReq(corpoValido), criarRes());

      const [sql, parametros] = falsos.conexao.query.mock.calls[2];
      expect(sql).toContain("UPDATE token_recuperacao_senha SET data_utilizacao = NOW()");
      expect(parametros).toEqual([9]);
    });

    test("encerra TODAS as sessões abertas da conta (quem tinha a senha antiga perde o acesso)", async () => {
      await redefinirSenha(criarReq(corpoValido), criarRes());

      const [sql, parametros] = falsos.conexao.query.mock.calls[3];
      expect(sql).toContain("UPDATE sessao");
      expect(sql).toContain("'SENHA_ALTERADA'");
      expect(sql).toContain("encerrada_em IS NULL");
      // Diferente de alterarSenha: aqui NENHUMA sessão é poupada
      expect(sql).not.toContain("id_sessao");
      expect(parametros).toEqual([7]);
    });

    test("tudo numa transação: begin → commit → release", async () => {
      await redefinirSenha(criarReq(corpoValido), criarRes());

      expect(falsos.conexao.query).toHaveBeenCalledTimes(4);
      expect(falsos.conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.rollback).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
    });
  });

  test("erro no meio: desfaz tudo, libera a conexão, 500 e registra no log", async () => {
    falsos.conexao.query
      .mockResolvedValueOnce([[{ id_token: 9, id_usuario: 7 }]])
      .mockResolvedValueOnce([{}])
      .mockRejectedValueOnce(new Error("falha ao marcar o token"));
    const res = criarRes();

    await redefinirSenha(criarReq(corpoValido), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao redefinir senha" });
    expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
    expect(falsos.conexao.commit).not.toHaveBeenCalled();
    expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
    expect(erroConsole).toHaveBeenCalled();
  });
});