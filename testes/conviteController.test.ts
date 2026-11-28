// ===== Testes de src/controllers/conviteController.ts =====
// CU-005 (convidar), CU-007 (vínculo), RNF 8 (convite vale 72 horas e é de uso único)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "crypto";

// Peças falsas, criadas antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  enviarEmail: vi.fn(),
  emailValido: vi.fn(),
  // "Conexão" usada nas transações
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

// E-mail falso: nenhum e-mail de verdade é enviado
vi.mock("../src/utils/email", () => ({
  enviarEmail: falsos.enviarEmail,
}));

// A regra de e-mail válido já tem teste próprio. Aqui: "invalido..." não vale, o resto vale
vi.mock("../src/utils/validacoes", () => ({
  emailValido: falsos.emailValido,
}));

import pool from "../src/database/connection";
import {
  buscarConvitePendente,
  MENSAGEM_CONVITE_INVALIDO,
  verConvite,
  aceitarVinculo,
  convidarProfessores,
} from "../src/controllers/conviteController";

const query = pool.query as any;
const getConnection = (pool as any).getConnection as any;

// ---------- Ferramentas: requisição e resposta falsas ----------
function criarReq(body: any = {}, params: any = {}) {
  return { body, params } as any;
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
const ambienteOriginal = { ...process.env };

beforeEach(() => {
  query.mockReset();
  getConnection.mockReset();
  falsos.enviarEmail.mockReset();
  falsos.emailValido.mockReset();
  Object.values(falsos.conexao).forEach((f) => f.mockReset());

  getConnection.mockResolvedValue(falsos.conexao);
  falsos.enviarEmail.mockResolvedValue(undefined);
  falsos.emailValido.mockImplementation((email: string) => !email.startsWith("invalido"));

  delete process.env.APP_URL;
  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...ambienteOriginal };
});

// =====================================================================
// buscarConvitePendente
// =====================================================================
describe("buscarConvitePendente", () => {
  const conviteDoBanco = {
    id_convite: 3,
    id_admin: 8,
    email_destino: "maria@escola.com",
    tipo_convite: "CRIACAO_CONTA",
    status: "PENDENTE",
    id_professor: null,
    expirado: 0,
    nome_admin: "Admin Silva",
  };

  test("procura pelo HASH do token, nunca pelo token puro", async () => {
    query.mockResolvedValueOnce([[]]);

    await buscarConvitePendente("meu-token");

    const [sql, parametros] = query.mock.calls[0];
    expect(sql).toContain("token_hash = ?");
    expect(parametros).toEqual([hashDe("meu-token")]);
    expect(parametros).not.toContain("meu-token");
  });

  test("token que não existe: devolve null", async () => {
    query.mockResolvedValueOnce([[]]);

    expect(await buscarConvitePendente("x")).toBeNull();
  });

  test.each(["ACEITO", "EXPIRADO", "INVALIDADO"])(
    "convite com status %s: devolve null (link de uso único)",
    async (status) => {
      query.mockResolvedValueOnce([[{ ...conviteDoBanco, status }]]);

      expect(await buscarConvitePendente("x")).toBeNull();
      // Não mexe em convite que já não está pendente
      expect(query).toHaveBeenCalledTimes(1);
    }
  );

  test("convite pendente e dentro do prazo: devolve o convite", async () => {
    query.mockResolvedValueOnce([[conviteDoBanco]]);

    expect(await buscarConvitePendente("x")).toEqual(conviteDoBanco);
    expect(query).toHaveBeenCalledTimes(1);
  });

  test("convite pendente mas VENCIDO: marca como EXPIRADO e devolve null", async () => {
    query.mockResolvedValueOnce([[{ ...conviteDoBanco, expirado: 1 }]]).mockResolvedValueOnce([{}]);

    expect(await buscarConvitePendente("x")).toBeNull();

    const [sql, parametros] = query.mock.calls[1];
    expect(sql).toContain("'EXPIRADO'");
    expect(parametros).toEqual([3]);
  });
});

// =====================================================================
// verConvite
// =====================================================================
describe("verConvite", () => {
  test("convite inválido: 404 com a mensagem padrão", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await verConvite(criarReq({}, { token: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: MENSAGEM_CONVITE_INVALIDO });
  });

  test("convite válido: devolve só e-mail, tipo e nome do administrador", async () => {
    query.mockResolvedValueOnce([
      [
        {
          id_convite: 3,
          id_admin: 8,
          email_destino: "maria@escola.com",
          tipo_convite: "VINCULO",
          status: "PENDENTE",
          id_professor: 55,
          expirado: 0,
          nome_admin: "Admin Silva",
        },
      ],
    ]);
    const res = criarRes();

    await verConvite(criarReq({}, { token: "abc" }), res);

    // Nenhum dado interno (ids, status) vaza para quem abriu o link
    expect(res.json).toHaveBeenCalledWith({
      convite: { email: "maria@escola.com", tipo: "VINCULO", administrador: "Admin Silva" },
    });
  });

  test("erro no banco: 500 'Erro interno ao consultar o convite'", async () => {
    query.mockRejectedValueOnce(new Error("banco fora do ar"));
    const res = criarRes();

    await verConvite(criarReq({}, { token: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao consultar o convite" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// aceitarVinculo (CU-007)
// =====================================================================
describe("aceitarVinculo", () => {
  const conviteVinculo = {
    id_convite: 3,
    id_admin: 8,
    email_destino: "maria@escola.com",
    tipo_convite: "VINCULO",
    status: "PENDENTE",
    id_professor: 55,
    expirado: 0,
    nome_admin: "Admin Silva",
  };

  test("convite inexistente ou inválido: 404 e nem abre transação", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await aceitarVinculo(criarReq({}, { token: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: MENSAGEM_CONVITE_INVALIDO });
    expect(getConnection).not.toHaveBeenCalled();
  });

  test("convite de CRIACAO_CONTA não serve para vínculo: 404", async () => {
    query.mockResolvedValueOnce([[{ ...conviteVinculo, tipo_convite: "CRIACAO_CONTA" }]]);
    const res = criarRes();

    await aceitarVinculo(criarReq({}, { token: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(getConnection).not.toHaveBeenCalled();
  });

  describe("vínculo aceito", () => {
    beforeEach(() => {
      query.mockResolvedValueOnce([[conviteVinculo]]);
      falsos.conexao.query
        .mockResolvedValueOnce([{ affectedRows: 1 }]) // UPDATE convite
        .mockResolvedValueOnce([{}]); // INSERT vínculo
    });

    test("responde com o nome do administrador", async () => {
      const res = criarRes();

      await aceitarVinculo(criarReq({}, { token: "abc" }), res);

      expect(res.json).toHaveBeenCalledWith({ message: "Você agora está vinculado a Admin Silva" });
    });

    test("marca o convite como ACEITO (só se ainda PENDENTE) e cria/reativa o vínculo", async () => {
      await aceitarVinculo(criarReq({}, { token: "abc" }), criarRes());

      const chamadas = falsos.conexao.query.mock.calls;
      expect(chamadas).toHaveLength(2);

      expect(chamadas[0][0]).toContain("status = 'ACEITO'");
      expect(chamadas[0][0]).toContain("status = 'PENDENTE'");
      expect(chamadas[0][1]).toEqual([3]);

      expect(chamadas[1][0]).toContain("INSERT INTO vinculo_professor_admin");
      // Vínculo antigo é reativado em vez de duplicado
      expect(chamadas[1][0]).toContain("ON DUPLICATE KEY UPDATE ativo = TRUE");
      expect(chamadas[1][1]).toEqual([8, 55]);
    });

    test("tudo numa transação: begin → commit → release", async () => {
      await aceitarVinculo(criarReq({}, { token: "abc" }), criarRes());

      expect(falsos.conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.rollback).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
    });
  });

  test("link usado em paralelo (0 linhas): desfaz, 404 e não cria vínculo", async () => {
    query.mockResolvedValueOnce([[conviteVinculo]]);
    falsos.conexao.query.mockResolvedValueOnce([{ affectedRows: 0 }]);
    const res = criarRes();

    await aceitarVinculo(criarReq({}, { token: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: MENSAGEM_CONVITE_INVALIDO });
    expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
    expect(falsos.conexao.commit).not.toHaveBeenCalled();
    expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
    // Só o UPDATE do convite rodou; o vínculo não foi criado
    expect(falsos.conexao.query).toHaveBeenCalledTimes(1);
  });

  test("erro ao criar o vínculo: desfaz tudo, libera a conexão e responde 500", async () => {
    query.mockResolvedValueOnce([[conviteVinculo]]);
    falsos.conexao.query
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockRejectedValueOnce(new Error("falha ao inserir vínculo"));
    const res = criarRes();

    await aceitarVinculo(criarReq({}, { token: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao aceitar o convite" });
    expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
    expect(falsos.conexao.commit).not.toHaveBeenCalled();
    expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
    expect(erroConsole).toHaveBeenCalled();
  });

  test("erro ao buscar o convite: 500", async () => {
    query.mockRejectedValueOnce(new Error("banco fora do ar"));
    const res = criarRes();

    await aceitarVinculo(criarReq({}, { token: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao aceitar o convite" });
  });
});

// =====================================================================
// convidarProfessores (CU-005 e CU-007)
// =====================================================================
describe("convidarProfessores", () => {
  const admin = { id: 1 };

  // Monta o "banco": nome do administrador e, por e-mail, o usuário que já existe (se existir)
  function prepararBanco(usuarios: Record<string, any> = {}, nomeAdmin = "Admin Silva") {
    query.mockImplementation(async (sql: string, params: any[]) => {
      if (sql.includes("SELECT nome FROM usuario")) return [[{ nome: nomeAdmin }]];
      if (sql.includes("LEFT JOIN vinculo_professor_admin")) {
        const usuario = usuarios[params[1]];
        return [usuario ? [usuario] : []];
      }
      return [{}];
    });

    // Cada convite criado ganha um id novo: 100, 101, ...
    let proximoId = 100;
    falsos.conexao.query.mockImplementation(async (sql: string) =>
      sql.includes("INSERT INTO convite_professor") ? [{ insertId: proximoId++ }] : [{}]
    );
  }

  // Pega o token que foi colocado no link do e-mail
  function tokenDoEmail(indice = 0) {
    const texto: string = falsos.enviarEmail.mock.calls[indice][2];
    return texto.match(/\/convite\/([0-9a-f]{64})/)![1];
  }

  describe("validação da entrada (nada é enviado)", () => {
    test.each([
      ["sem o campo", undefined],
      ["lista vazia", []],
      ["texto em branco", "   "],
      ["só itens que não são texto", [1, null, {}]],
      ["valor de outro tipo", 123],
    ])("%s: 400 'Informe pelo menos um e-mail'", async (_d, emails) => {
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Informe pelo menos um e-mail" });
      expect(query).not.toHaveBeenCalled();
    });

    test("mais de 50 e-mails: 400", async () => {
      const emails = Array.from({ length: 51 }, (_, i) => `prof${i}@escola.com`);
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Envie no máximo 50 convites por vez" });
      expect(query).not.toHaveBeenCalled();
    });

    test("exatamente 50 e-mails é aceito", async () => {
      prepararBanco();
      const emails = Array.from({ length: 50 }, (_, i) => `prof${i}@escola.com`);
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails }), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(falsos.enviarEmail).toHaveBeenCalledTimes(50);
    });

    test("e-mail inválido (CU-005 A1): 400 com a lista dos inválidos e nada é enviado", async () => {
      const res = criarRes(admin);

      await convidarProfessores(
        criarReq({ emails: ["ok@escola.com", "invalido1", "invalido2"] }),
        res
      );

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "Corrija os e-mails inválidos antes de enviar",
        invalidos: ["invalido1", "invalido2"],
      });
      expect(query).not.toHaveBeenCalled();
      expect(falsos.enviarEmail).not.toHaveBeenCalled();
    });
  });

  describe("leitura da lista de e-mails", () => {
    test("aceita texto separado por vírgula, ponto e vírgula, espaço e quebra de linha", async () => {
      prepararBanco();
      const res = criarRes(admin);

      await convidarProfessores(
        criarReq({ emails: "a@a.com, b@b.com;c@c.com\nd@d.com e@e.com" }),
        res
      );

      const enviados = falsos.enviarEmail.mock.calls.map((chamada: any[]) => chamada[0]);
      expect(enviados).toEqual(["a@a.com", "b@b.com", "c@c.com", "d@d.com", "e@e.com"]);
    });

    test("tira espaços, passa para minúsculas e ignora itens que não são texto", async () => {
      prepararBanco();

      await convidarProfessores(
        criarReq({ emails: ["  ANA@Escola.COM ", 5, null, ""] }),
        criarRes(admin)
      );

      expect(falsos.enviarEmail).toHaveBeenCalledTimes(1);
      expect(falsos.enviarEmail.mock.calls[0][0]).toBe("ana@escola.com");
    });

    test("e-mails repetidos (mesmo com maiúsculas) geram um convite só", async () => {
      prepararBanco();

      await convidarProfessores(
        criarReq({ emails: ["a@a.com", "A@A.COM", "a@a.com"] }),
        criarRes(admin)
      );

      expect(falsos.enviarEmail).toHaveBeenCalledTimes(1);
    });
  });

  describe("quem pode receber convite", () => {
    test("e-mail novo: convite de CRIACAO_CONTA (sem professor ligado)", async () => {
      prepararBanco();
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["novo@escola.com"] }), res);

      const insert = falsos.conexao.query.mock.calls.find((c: any[]) =>
        c[0].includes("INSERT INTO convite_professor")
      )!;
      // [id_admin, e-mail, tipo, hash do token, horas de validade, id_professor]
      expect(insert[1][0]).toBe(1);
      expect(insert[1][1]).toBe("novo@escola.com");
      expect(insert[1][2]).toBe("CRIACAO_CONTA");
      expect(insert[1][5]).toBeNull();
      expect(res.json.mock.calls[0][0].resultados).toEqual([
        { email: "novo@escola.com", tipo: "CRIACAO_CONTA", enviado: true },
      ]);
    });

    test("professor que já tem conta (CU-007): convite de VINCULO ligado a ele", async () => {
      prepararBanco({ "prof@escola.com": { id_usuario: 55, tipo_usuario: "PROFESSOR", vinculo_ativo: null } });
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["prof@escola.com"] }), res);

      const insert = falsos.conexao.query.mock.calls.find((c: any[]) =>
        c[0].includes("INSERT INTO convite_professor")
      )!;
      expect(insert[1][2]).toBe("VINCULO");
      expect(insert[1][5]).toBe(55);
    });

    test("professor com vínculo DESFEITO pode ser convidado de novo", async () => {
      prepararBanco({ "prof@escola.com": { id_usuario: 55, tipo_usuario: "PROFESSOR", vinculo_ativo: 0 } });
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["prof@escola.com"] }), res);

      expect(falsos.enviarEmail).toHaveBeenCalledTimes(1);
      expect(res.json.mock.calls[0][0].resultados[0]).toMatchObject({ tipo: "VINCULO", enviado: true });
    });

    test("professor já vinculado a este administrador: não envia", async () => {
      prepararBanco({ "prof@escola.com": { id_usuario: 55, tipo_usuario: "PROFESSOR", vinculo_ativo: 1 } });
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["prof@escola.com"] }), res);

      expect(falsos.enviarEmail).not.toHaveBeenCalled();
      expect(getConnection).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json.mock.calls[0][0].resultados).toEqual([
        { email: "prof@escola.com", enviado: false, error: "Este professor já está vinculado a você" },
      ]);
    });

    test("e-mail de administrador: não envia", async () => {
      prepararBanco({ "outro@escola.com": { id_usuario: 9, tipo_usuario: "ADMINISTRADOR", vinculo_ativo: null } });
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["outro@escola.com"] }), res);

      expect(falsos.enviarEmail).not.toHaveBeenCalled();
      expect(res.json.mock.calls[0][0].resultados).toEqual([
        { email: "outro@escola.com", enviado: false, error: "Este e-mail pertence a um administrador" },
      ]);
    });
  });

  describe("criação do convite (RNF 8)", () => {
    test("invalida os convites pendentes anteriores e cria o novo, dentro de uma transação", async () => {
      prepararBanco();

      await convidarProfessores(criarReq({ emails: ["novo@escola.com"] }), criarRes(admin));

      const chamadas = falsos.conexao.query.mock.calls;
      expect(chamadas).toHaveLength(2);

      // 1º: invalida o convite anterior daquele e-mail
      expect(chamadas[0][0]).toContain("'INVALIDADO'");
      expect(chamadas[0][0]).toContain("status = 'PENDENTE'");
      expect(chamadas[0][1]).toEqual([1, "novo@escola.com"]);

      // 2º: cria o novo
      expect(chamadas[1][0]).toContain("INSERT INTO convite_professor");

      expect(falsos.conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.rollback).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
    });

    test("o convite vale 72 horas", async () => {
      prepararBanco();

      await convidarProfessores(criarReq({ emails: ["novo@escola.com"] }), criarRes(admin));

      const insert = falsos.conexao.query.mock.calls[1];
      expect(insert[0]).toContain("INTERVAL ? HOUR");
      expect(insert[1][4]).toBe(72);
    });

    test("no banco vai o HASH do token; o token só existe no link do e-mail", async () => {
      prepararBanco();

      await convidarProfessores(criarReq({ emails: ["novo@escola.com"] }), criarRes(admin));

      const token = tokenDoEmail();
      const insert = falsos.conexao.query.mock.calls[1];
      expect(token).toMatch(/^[0-9a-f]{64}$/);
      expect(insert[1][3]).toBe(hashDe(token));
      expect(insert[1]).not.toContain(token);
    });

    test("cada e-mail recebe um token diferente", async () => {
      prepararBanco();

      await convidarProfessores(criarReq({ emails: ["a@a.com", "b@b.com"] }), criarRes(admin));

      expect(tokenDoEmail(0)).not.toBe(tokenDoEmail(1));
    });

    test("erro ao criar o convite: desfaz, libera a conexão e responde 500", async () => {
      prepararBanco();
      falsos.conexao.query.mockReset();
      falsos.conexao.query
        .mockResolvedValueOnce([{}])
        .mockRejectedValueOnce(new Error("falha ao inserir convite"));
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["novo@escola.com"] }), res);

      expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
      expect(falsos.enviarEmail).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao enviar os convites" });
    });
  });

  describe("e-mail enviado (RN-39)", () => {
    test("o link usa APP_URL e leva o token", async () => {
      process.env.APP_URL = "https://uniclass.exemplo.com";
      prepararBanco();

      await convidarProfessores(criarReq({ emails: ["novo@escola.com"] }), criarRes(admin));

      const [, , texto, html] = falsos.enviarEmail.mock.calls[0];
      const token = tokenDoEmail();
      expect(texto).toContain(`https://uniclass.exemplo.com/convite/${token}`);
      expect(html).toContain(`href="https://uniclass.exemplo.com/convite/${token}"`);
    });

    test("sem APP_URL, usa o endereço local de desenvolvimento", async () => {
      prepararBanco();

      await convidarProfessores(criarReq({ emails: ["novo@escola.com"] }), criarRes(admin));

      const texto: string = falsos.enviarEmail.mock.calls[0][2];
      expect(texto).toContain("http://localhost:5173/convite/");
    });

    test("conta nova: assunto e texto de criação de conta, com prazo de 72 horas", async () => {
      prepararBanco();

      await convidarProfessores(criarReq({ emails: ["novo@escola.com"] }), criarRes(admin));

      const [destino, assunto, texto] = falsos.enviarEmail.mock.calls[0];
      expect(destino).toBe("novo@escola.com");
      expect(assunto).toBe("Convite para o Staggy");
      expect(texto).toContain("Admin Silva convidou você para criar sua conta de professor no Staggy");
      expect(texto).toContain("72 horas");
    });

    test("professor existente: texto de vínculo", async () => {
      prepararBanco({ "prof@escola.com": { id_usuario: 55, tipo_usuario: "PROFESSOR", vinculo_ativo: null } });

      await convidarProfessores(criarReq({ emails: ["prof@escola.com"] }), criarRes(admin));

      const texto: string = falsos.enviarEmail.mock.calls[0][2];
      expect(texto).toContain("para vincular sua conta de professor");
    });

    test("o nome do administrador é escapado no HTML (evita injeção de código)", async () => {
      prepararBanco({}, "<script>alert(1)</script>");

      await convidarProfessores(criarReq({ emails: ["novo@escola.com"] }), criarRes(admin));

      const html: string = falsos.enviarEmail.mock.calls[0][3];
      expect(html).not.toContain("<script>");
      expect(html).toContain("&#60;script&#62;alert(1)&#60;/script&#62;");
    });
  });

  describe("falha ao enviar o e-mail (CU-005 A3)", () => {
    test("o convite que não saiu é INVALIDADO e o resultado avisa", async () => {
      prepararBanco();
      falsos.enviarEmail.mockRejectedValue(new Error("SMTP recusou"));
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["novo@escola.com"] }), res);

      // Invalida o convite que acabou de ser criado (id 100)
      const invalidacao = query.mock.calls.find((c: any[]) =>
        c[0].includes("WHERE id_convite = ?")
      )!;
      expect(invalidacao[0]).toContain("'INVALIDADO'");
      expect(invalidacao[1]).toEqual([100]);

      expect(res.status).toHaveBeenCalledWith(400); // nenhum saiu
      expect(res.json.mock.calls[0][0].resultados).toEqual([
        { email: "novo@escola.com", enviado: false, error: "Não foi possível enviar o convite" },
      ]);
      expect(erroConsole).toHaveBeenCalled();
    });

    test("uma falha não impede os outros e-mails do lote", async () => {
      prepararBanco();
      falsos.enviarEmail
        .mockRejectedValueOnce(new Error("SMTP recusou"))
        .mockResolvedValueOnce(undefined);
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["a@a.com", "b@b.com"] }), res);

      expect(falsos.enviarEmail).toHaveBeenCalledTimes(2);
      expect(res.status).toHaveBeenCalledWith(201); // pelo menos um saiu
      const corpo = res.json.mock.calls[0][0];
      expect(corpo.message).toBe("1 de 2 convite(s) enviado(s)");
      expect(corpo.resultados.map((r: any) => r.enviado)).toEqual([false, true]);
    });
  });

  describe("resposta do lote", () => {
    test("todos enviados: 201 e resultados na ordem da lista", async () => {
      prepararBanco();
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["a@a.com", "b@b.com"] }), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        message: "2 de 2 convite(s) enviado(s)",
        resultados: [
          { email: "a@a.com", tipo: "CRIACAO_CONTA", enviado: true },
          { email: "b@b.com", tipo: "CRIACAO_CONTA", enviado: true },
        ],
      });
    });

    test("nenhum enviado: 400", async () => {
      prepararBanco({ "prof@escola.com": { id_usuario: 55, tipo_usuario: "PROFESSOR", vinculo_ativo: 1 } });
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["prof@escola.com"] }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json.mock.calls[0][0].message).toBe("0 de 1 convite(s) enviado(s)");
    });

    test("erro ao buscar o administrador: 500 e registra no log", async () => {
      query.mockRejectedValueOnce(new Error("banco fora do ar"));
      const res = criarRes(admin);

      await convidarProfessores(criarReq({ emails: ["a@a.com"] }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao enviar os convites" });
      expect(erroConsole).toHaveBeenCalled();
    });
  });
});