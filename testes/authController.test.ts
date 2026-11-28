// ===== Testes de src/controllers/authController.ts =====
// registro (CU-006), login, usuarioLogado, logout e alterarSenha
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "crypto";

// Peças falsas, criadas antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  hash: vi.fn(), // bcrypt.hash
  compare: vi.fn(), // bcrypt.compare
  senhaValida: vi.fn(), // regras de senha (já testadas em validacoes.test.ts)
  buscarConvitePendente: vi.fn(),
  // "Conexão" usada na transação do registro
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

// bcrypt falso: o teste não precisa gastar tempo com criptografia de verdade
vi.mock("bcryptjs", () => ({
  default: { hash: falsos.hash, compare: falsos.compare },
}));

// As regras de senha já têm teste próprio; aqui só decidimos "vale" ou "não vale"
vi.mock("../src/utils/validacoes", () => ({
  senhaValida: falsos.senhaValida,
}));

// O conviteController é outro arquivo: aqui ele é falso
vi.mock("../src/controllers/conviteController", () => ({
  buscarConvitePendente: falsos.buscarConvitePendente,
  MENSAGEM_CONVITE_INVALIDO: "Convite inválido (mensagem de teste)",
}));

import pool from "../src/database/connection";
import { MENSAGEM_CONVITE_INVALIDO } from "../src/controllers/conviteController";
import {
  registro,
  login,
  usuarioLogado,
  logout,
  alterarSenha,
} from "../src/controllers/authController";

const query = pool.query as any;
const getConnection = (pool as any).getConnection as any;

// ---------- Ferramentas: requisição e resposta falsas ----------
function criarReq(body: any = {}) {
  return { body } as any;
}

function criarRes(usuario?: object) {
  const res: any = { locals: usuario ? { usuario } : {} };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

const hashDe = (texto: string) =>
  crypto.createHash("sha256").update(texto).digest("hex");

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  getConnection.mockReset();
  Object.values(falsos).forEach((f: any) => {
    if (typeof f?.mockReset === "function") f.mockReset();
  });
  Object.values(falsos.conexao).forEach((f) => f.mockReset());

  // Padrões: tudo "dá certo"
  falsos.hash.mockResolvedValue("hash-falso");
  falsos.compare.mockResolvedValue(true);
  falsos.senhaValida.mockReturnValue(true);
  getConnection.mockResolvedValue(falsos.conexao);

  // Silencia os console.error esperados e deixa o teste conferir se foram chamados
  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// =====================================================================
// registro (CU-006): conta de professor criada a partir de um convite
// =====================================================================
describe("registro", () => {
  // Corpo válido; cada teste muda só o que quer testar
  const corpoValido = {
    token: "token-do-convite",
    nome: "  Maria Souza  ",
    senha: "Senha@123",
    confirmacaoSenha: "Senha@123",
    cargaHorariaSemanal: 20,
    titulacao: "  Mestre  ",
  };

  const conviteValido = {
    id_convite: 3,
    id_admin: 8,
    email_destino: "maria@escola.com",
    tipo_convite: "CRIACAO_CONTA",
  };

  // Deixa a transação inteira "dando certo"
  function transacaoOk() {
    falsos.buscarConvitePendente.mockResolvedValue(conviteValido);
    falsos.conexao.query
      .mockResolvedValueOnce([{ affectedRows: 1 }]) // marca convite como ACEITO
      .mockResolvedValueOnce([{ insertId: 55 }]) // INSERT usuario
      .mockResolvedValue([{}]); // demais inserts/updates
  }

  describe("validações do corpo (antes de mexer no banco)", () => {
    test.each(["token", "nome", "senha", "confirmacaoSenha", "cargaHorariaSemanal"])(
      "sem %s responde 400 'Preencha todos os campos obrigatórios'",
      async (campo) => {
        const corpo: any = { ...corpoValido };
        delete corpo[campo];
        const res = criarRes();

        await registro(criarReq(corpo), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: "Preencha todos os campos obrigatórios" });
        expect(falsos.buscarConvitePendente).not.toHaveBeenCalled();
      }
    );

    test.each([
      ["só espaços", "   "],
      ["mais de 255 caracteres", "a".repeat(256)],
      ["não é texto", 123],
    ])("nome inválido (%s) responde 400", async (_d, nome) => {
      const res = criarRes();

      await registro(criarReq({ ...corpoValido, nome }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Informe um nome com até 255 caracteres" });
    });

    test("nome com exatamente 255 caracteres é aceito", async () => {
      transacaoOk();
      const res = criarRes();

      await registro(criarReq({ ...corpoValido, nome: "a".repeat(255) }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("confirmação diferente da senha responde 400", async () => {
      const res = criarRes();

      await registro(criarReq({ ...corpoValido, confirmacaoSenha: "Outra@123" }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "A confirmação não corresponde à senha" });
    });

    test("senha fraca responde 400 (usa a regra senhaValida)", async () => {
      falsos.senhaValida.mockReturnValue(false);
      const res = criarRes();

      await registro(criarReq(corpoValido), res);

      expect(falsos.senhaValida).toHaveBeenCalledWith("Senha@123");
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error:
          "A senha deve ter no mínimo 8 caracteres, com letra maiúscula, minúscula, número e caractere especial",
      });
      expect(falsos.buscarConvitePendente).not.toHaveBeenCalled();
    });

    // RN-32: limite legal de 44 horas semanais
    test.each([
      ["zero", 0],
      ["negativa", -5],
      ["acima de 44", 45],
      ["logo acima do limite", 44.01],
      ["texto", "abc"],
    ])("carga horária %s responde 400 (RN-32)", async (_d, carga) => {
      const res = criarRes();

      await registro(criarReq({ ...corpoValido, cargaHorariaSemanal: carga }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "A carga horária semanal deve ser maior que 0 e de no máximo 44 horas",
      });
    });

    test.each([
      ["exatamente 44 (limite)", 44],
      ["fracionada", 0.5],
      ["número escrito como texto", "20"],
    ])("carga horária %s é aceita", async (_d, carga) => {
      transacaoOk();
      const res = criarRes();

      await registro(criarReq({ ...corpoValido, cargaHorariaSemanal: carga }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test.each([
      ["com mais de 255 caracteres", "t".repeat(256)],
      ["que não é texto", 42],
    ])("titulação %s responde 400", async (_d, titulacao) => {
      const res = criarRes();

      await registro(criarReq({ ...corpoValido, titulacao }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "A titulação deve ter no máximo 255 caracteres" });
    });

    test.each([
      ["ausente", undefined],
      ["nula", null],
    ])("titulação %s é aceita e gravada como nula", async (_d, titulacao) => {
      transacaoOk();
      const res = criarRes();

      await registro(criarReq({ ...corpoValido, titulacao }), res);

      expect(res.status).toHaveBeenCalledWith(201);
      const chamadas = falsos.conexao.query.mock.calls;
      const insertProfessor = chamadas[2];
      expect(insertProfessor[1][2]).toBeNull();
    });
  });

  describe("convite", () => {
    test("convite não encontrado/inválido responde 404", async () => {
      falsos.buscarConvitePendente.mockResolvedValue(null);
      const res = criarRes();

      await registro(criarReq(corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: MENSAGEM_CONVITE_INVALIDO });
      // Nem abre transação
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("convite de outro tipo (não é CRIACAO_CONTA) responde 404", async () => {
      falsos.buscarConvitePendente.mockResolvedValue({ ...conviteValido, tipo_convite: "VINCULO" });
      const res = criarRes();

      await registro(criarReq(corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: MENSAGEM_CONVITE_INVALIDO });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("o token é convertido para texto antes de buscar o convite", async () => {
      falsos.buscarConvitePendente.mockResolvedValue(null);

      await registro(criarReq({ ...corpoValido, token: 123 }), criarRes());

      expect(falsos.buscarConvitePendente).toHaveBeenCalledWith("123");
    });
  });

  describe("criação da conta (caminho feliz)", () => {
    test("responde 201 'Conta criada com sucesso'", async () => {
      transacaoOk();
      const res = criarRes();

      await registro(criarReq(corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ message: "Conta criada com sucesso" });
    });

    test("a senha é guardada como hash (bcrypt, custo 10), nunca pura", async () => {
      transacaoOk();

      await registro(criarReq(corpoValido), criarRes());

      expect(falsos.hash).toHaveBeenCalledWith("Senha@123", 10);
      const insertUsuario = falsos.conexao.query.mock.calls[1];
      expect(insertUsuario[1]).toContain("hash-falso");
      expect(insertUsuario[1]).not.toContain("Senha@123");
    });

    test("o e-mail vem do CONVITE, não do corpo da requisição", async () => {
      transacaoOk();

      await registro(criarReq({ ...corpoValido, email: "invasor@x.com" }), criarRes());

      const insertUsuario = falsos.conexao.query.mock.calls[1];
      expect(insertUsuario[1]).toEqual(["Maria Souza", "maria@escola.com", "hash-falso"]);
      expect(insertUsuario[1]).not.toContain("invasor@x.com");
    });

    test("cria usuário PROFESSOR ativo, professor, vínculo e liga o convite ao professor", async () => {
      transacaoOk();

      await registro(criarReq(corpoValido), criarRes());

      const chamadas = falsos.conexao.query.mock.calls;
      expect(chamadas).toHaveLength(5);

      // 1) marca o convite como aceito (só se ainda estiver PENDENTE)
      expect(chamadas[0][0]).toContain("UPDATE convite_professor");
      expect(chamadas[0][0]).toContain("status = 'PENDENTE'");
      expect(chamadas[0][1]).toEqual([3]);

      // 2) usuário PROFESSOR, ativo; nome sem espaços nas pontas
      expect(chamadas[1][0]).toContain("INSERT INTO usuario");
      expect(chamadas[1][0]).toContain("'PROFESSOR'");
      expect(chamadas[1][1][0]).toBe("Maria Souza");

      // 3) professor com carga horária numérica e titulação sem espaços
      expect(chamadas[2][0]).toContain("INSERT INTO professor");
      expect(chamadas[2][1]).toEqual([55, 20, "Mestre"]);

      // 4) vínculo com o administrador que enviou o convite
      expect(chamadas[3][0]).toContain("INSERT INTO vinculo_professor_admin");
      expect(chamadas[3][1]).toEqual([8, 55]);

      // 5) convite passa a apontar para o professor criado
      expect(chamadas[4][0]).toContain("UPDATE convite_professor SET id_professor");
      expect(chamadas[4][1]).toEqual([55, 3]);
    });

    test("tudo dentro de UMA transação: begin → commit → release", async () => {
      transacaoOk();

      await registro(criarReq(corpoValido), criarRes());

      expect(falsos.conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.rollback).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
    });
  });

  describe("falhas", () => {
    test("convite já usado por outra requisição (0 linhas): desfaz, 404 e nada é criado", async () => {
      falsos.buscarConvitePendente.mockResolvedValue(conviteValido);
      falsos.conexao.query.mockResolvedValueOnce([{ affectedRows: 0 }]);
      const res = criarRes();

      await registro(criarReq(corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: MENSAGEM_CONVITE_INVALIDO });
      expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
      // Só rodou o UPDATE do convite; nenhum INSERT
      expect(falsos.conexao.query).toHaveBeenCalledTimes(1);
    });

    test("e-mail já tem conta (ER_DUP_ENTRY): desfaz tudo e responde 409", async () => {
      falsos.buscarConvitePendente.mockResolvedValue(conviteValido);
      falsos.conexao.query
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockRejectedValueOnce(Object.assign(new Error("duplicado"), { code: "ER_DUP_ENTRY" }));
      const res = criarRes();

      await registro(criarReq(corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Já existe uma conta com este e-mail. Peça ao administrador um convite de vínculo",
      });
      expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
      // Erro esperado: não vai poluir o log
      expect(erroConsole).not.toHaveBeenCalled();
    });

    test("erro inesperado no meio: desfaz tudo, responde 500 e registra no log", async () => {
      falsos.buscarConvitePendente.mockResolvedValue(conviteValido);
      falsos.conexao.query
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ insertId: 55 }])
        .mockRejectedValueOnce(new Error("falha ao inserir professor"));
      const res = criarRes();

      await registro(criarReq(corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao cadastrar professor" });
      expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro ao buscar o convite: 500", async () => {
      falsos.buscarConvitePendente.mockRejectedValue(new Error("banco fora do ar"));
      const res = criarRes();

      await registro(criarReq(corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao cadastrar professor" });
    });

    test("erro ao abrir conexão: 500", async () => {
      falsos.buscarConvitePendente.mockResolvedValue(conviteValido);
      getConnection.mockRejectedValue(new Error("sem conexão"));
      const res = criarRes();

      await registro(criarReq(corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(500);
    });
  });
});

// =====================================================================
// login
// =====================================================================
describe("login", () => {
  const usuarioDoBanco = {
    id_usuario: 7,
    nome: "Ana",
    email: "ana@escola.com",
    senha_hash: "hash-do-banco",
    tipo_usuario: "PROFESSOR",
    ativo: 1,
  };

  test.each([
    ["sem e-mail", { senha: "x" }],
    ["sem senha", { email: "a@a.com" }],
    ["corpo vazio", {}],
  ])("%s responde 400 'Preencha email e senha'", async (_d, corpo) => {
    const res = criarRes();

    await login(criarReq(corpo), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: "Preencha email e senha" });
    expect(query).not.toHaveBeenCalled();
  });

  test("e-mail que não existe: 401 com mensagem genérica", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await login(criarReq({ email: "x@x.com", senha: "Senha@123" }), res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: "Email ou senha inválidos" });
    expect(falsos.compare).not.toHaveBeenCalled();
  });

  test("senha errada: 401 com a MESMA mensagem (não revela se o e-mail existe)", async () => {
    query.mockResolvedValueOnce([[usuarioDoBanco]]);
    falsos.compare.mockResolvedValue(false);
    const res = criarRes();

    await login(criarReq({ email: "ana@escola.com", senha: "errada" }), res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: "Email ou senha inválidos" });
    // Nenhuma sessão foi criada
    expect(query).toHaveBeenCalledTimes(1);
  });

  test("conta desativada com senha correta: 403", async () => {
    query.mockResolvedValueOnce([[{ ...usuarioDoBanco, ativo: 0 }]]);
    const res = criarRes();

    await login(criarReq({ email: "ana@escola.com", senha: "Senha@123" }), res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: "Conta desativada" });
    expect(query).toHaveBeenCalledTimes(1); // sem sessão
  });

  test("conta desativada com senha ERRADA: 401 (não revela que a conta existe)", async () => {
    query.mockResolvedValueOnce([[{ ...usuarioDoBanco, ativo: 0 }]]);
    falsos.compare.mockResolvedValue(false);
    const res = criarRes();

    await login(criarReq({ email: "ana@escola.com", senha: "errada" }), res);

    expect(res.status).toHaveBeenCalledWith(401);
  });

  describe("login correto", () => {
    beforeEach(() => {
      query.mockResolvedValueOnce([[usuarioDoBanco]]).mockResolvedValueOnce([{}]);
    });

    test("confere a senha digitada contra o hash do banco", async () => {
      await login(criarReq({ email: "ana@escola.com", senha: "Senha@123" }), criarRes());

      expect(falsos.compare).toHaveBeenCalledWith("Senha@123", "hash-do-banco");
      expect(query.mock.calls[0][1]).toEqual(["ana@escola.com"]);
    });

    test("responde com token e dados do usuário, SEM a senha", async () => {
      const res = criarRes();

      await login(criarReq({ email: "ana@escola.com", senha: "Senha@123" }), res);

      const corpo = res.json.mock.calls[0][0];
      expect(corpo.message).toBe("Login realizado com sucesso");
      expect(corpo.usuario).toEqual({
        id: 7,
        nome: "Ana",
        email: "ana@escola.com",
        tipoUsuario: "PROFESSOR",
      });
      // O token tem 32 bytes em hexadecimal = 64 caracteres
      expect(corpo.token).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(corpo)).not.toContain("hash-do-banco");
      expect(JSON.stringify(corpo)).not.toContain("senha_hash");
    });

    test("no banco vai só o HASH do token, nunca o token (ADR 014)", async () => {
      const res = criarRes();

      await login(criarReq({ email: "ana@escola.com", senha: "Senha@123" }), res);

      const token = res.json.mock.calls[0][0].token;
      const [sql, parametros] = query.mock.calls[1];

      expect(sql).toContain("INSERT INTO sessao");
      expect(sql).toContain("INTERVAL 1 HOUR");
      expect(parametros).toEqual([7, hashDe(token)]);
      expect(parametros).not.toContain(token);
    });

    test("cada login gera um token diferente", async () => {
      const res1 = criarRes();
      await login(criarReq({ email: "ana@escola.com", senha: "Senha@123" }), res1);

      query.mockResolvedValueOnce([[usuarioDoBanco]]).mockResolvedValueOnce([{}]);
      const res2 = criarRes();
      await login(criarReq({ email: "ana@escola.com", senha: "Senha@123" }), res2);

      expect(res1.json.mock.calls[0][0].token).not.toBe(res2.json.mock.calls[0][0].token);
    });
  });

  test("erro no banco: 500 'Erro ao fazer login' e registra no log", async () => {
    query.mockRejectedValueOnce(new Error("banco fora do ar"));
    const res = criarRes();

    await login(criarReq({ email: "ana@escola.com", senha: "Senha@123" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao fazer login" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// usuarioLogado
// =====================================================================
describe("usuarioLogado", () => {
  test("devolve os dados do usuário da sessão", async () => {
    query.mockResolvedValueOnce([
      [{ id_usuario: 7, nome: "Ana", email: "ana@escola.com", tipo_usuario: "ADMINISTRADOR" }],
    ]);
    const res = criarRes({ id: 7 });

    await usuarioLogado(criarReq(), res);

    expect(query.mock.calls[0][1]).toEqual([7]);
    expect(res.json).toHaveBeenCalledWith({
      usuario: { id: 7, nome: "Ana", email: "ana@escola.com", tipoUsuario: "ADMINISTRADOR" },
    });
  });

  test("erro no banco: 500 'Erro ao buscar usuário'", async () => {
    query.mockRejectedValueOnce(new Error("banco fora do ar"));
    const res = criarRes({ id: 7 });

    await usuarioLogado(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao buscar usuário" });
  });
});

// =====================================================================
// logout
// =====================================================================
describe("logout", () => {
  test("encerra a sessão atual com motivo LOGOUT", async () => {
    query.mockResolvedValueOnce([{}]);
    const res = criarRes({ id: 7, idSessao: 42 });

    await logout(criarReq(), res);

    const [sql, parametros] = query.mock.calls[0];
    expect(sql).toContain("encerrada_em = NOW()");
    expect(sql).toContain("'LOGOUT'");
    expect(parametros).toEqual([42]);
    expect(res.json).toHaveBeenCalledWith({ message: "Sessão encerrada com sucesso" });
  });

  test("erro no banco: 500 'Erro ao encerrar sessão'", async () => {
    query.mockRejectedValueOnce(new Error("banco fora do ar"));
    const res = criarRes({ id: 7, idSessao: 42 });

    await logout(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao encerrar sessão" });
  });
});

// =====================================================================
// alterarSenha
// =====================================================================
describe("alterarSenha", () => {
  const corpoValido = {
    senhaAtual: "Antiga@123",
    novaSenha: "Nova@12345",
    confirmacaoSenha: "Nova@12345",
  };
  const usuarioDaSessao = { id: 7, idSessao: 42 };

  test.each(["senhaAtual", "novaSenha", "confirmacaoSenha"])(
    "sem %s responde 400 'Preencha todos os campos'",
    async (campo) => {
      const corpo: any = { ...corpoValido };
      delete corpo[campo];
      const res = criarRes(usuarioDaSessao);

      await alterarSenha(criarReq(corpo), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Preencha todos os campos" });
      expect(query).not.toHaveBeenCalled();
    }
  );

  test("confirmação diferente da nova senha: 400", async () => {
    const res = criarRes(usuarioDaSessao);

    await alterarSenha(criarReq({ ...corpoValido, confirmacaoSenha: "Outra@123" }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: "A confirmação não corresponde à nova senha" });
  });

  test("nova senha fraca: 400 (usa a regra senhaValida)", async () => {
    falsos.senhaValida.mockReturnValue(false);
    const res = criarRes(usuarioDaSessao);

    await alterarSenha(criarReq(corpoValido), res);

    expect(falsos.senhaValida).toHaveBeenCalledWith("Nova@12345");
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      error:
        "A nova senha deve ter no mínimo 8 caracteres, com letra maiúscula, minúscula, número e caractere especial",
    });
    expect(query).not.toHaveBeenCalled();
  });

  test("senha atual incorreta: 401 e nada é alterado", async () => {
    query.mockResolvedValueOnce([[{ senha_hash: "hash-atual" }]]);
    falsos.compare.mockResolvedValue(false);
    const res = criarRes(usuarioDaSessao);

    await alterarSenha(criarReq(corpoValido), res);

    expect(falsos.compare).toHaveBeenCalledWith("Antiga@123", "hash-atual");
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: "Senha atual incorreta" });
    expect(falsos.hash).not.toHaveBeenCalled();
    // Só houve o SELECT; nenhum UPDATE
    expect(query).toHaveBeenCalledTimes(1);
  });

  describe("troca bem-sucedida", () => {
    beforeEach(() => {
      query
        .mockResolvedValueOnce([[{ senha_hash: "hash-atual" }]]) // SELECT
        .mockResolvedValueOnce([{}]) // UPDATE usuario
        .mockResolvedValueOnce([{}]); // UPDATE sessao
    });

    test("responde 200 'Senha alterada com sucesso'", async () => {
      const res = criarRes(usuarioDaSessao);

      await alterarSenha(criarReq(corpoValido), res);

      expect(res.json).toHaveBeenCalledWith({ message: "Senha alterada com sucesso" });
    });

    test("grava a nova senha como hash (bcrypt, custo 10)", async () => {
      await alterarSenha(criarReq(corpoValido), criarRes(usuarioDaSessao));

      expect(falsos.hash).toHaveBeenCalledWith("Nova@12345", 10);
      const [sql, parametros] = query.mock.calls[1];
      expect(sql).toContain("UPDATE usuario SET senha_hash");
      expect(parametros).toEqual(["hash-falso", 7]);
      expect(parametros).not.toContain("Nova@12345");
    });

    test("encerra as OUTRAS sessões e mantém a atual", async () => {
      await alterarSenha(criarReq(corpoValido), criarRes(usuarioDaSessao));

      const [sql, parametros] = query.mock.calls[2];
      expect(sql).toContain("'SENHA_ALTERADA'");
      expect(sql).toContain("id_sessao <> ?"); // não derruba a sessão de quem está trocando
      expect(sql).toContain("encerrada_em IS NULL");
      expect(parametros).toEqual([7, 42]);
    });
  });

  test("erro no banco: 500 'Erro ao alterar senha' e registra no log", async () => {
    query.mockRejectedValueOnce(new Error("banco fora do ar"));
    const res = criarRes(usuarioDaSessao);

    await alterarSenha(criarReq(corpoValido), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao alterar senha" });
    expect(erroConsole).toHaveBeenCalled();
  });
});