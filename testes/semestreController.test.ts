// ===== Testes de src/controllers/semestreController.ts =====
// Semestres do administrador: listar, criar o próximo e excluir o último (CU-018)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Peças falsas, criadas antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  montarSemestres: vi.fn(),
  // "Conexão" usada na transação de excluirSemestre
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

// montarSemestres já tem teste próprio (dadosAcademicos.test.ts): aqui só devolvemos o que o teste mandar
vi.mock("../src/utils/dadosAcademicos", () => ({
  montarSemestres: falsos.montarSemestres,
}));

import pool from "../src/database/connection";
import {
  listarSemestres,
  criarSemestre,
  excluirSemestre,
} from "../src/controllers/semestreController";

const query = pool.query as any;
const getConnection = (pool as any).getConnection as any;

// ---------- Ferramentas: requisição e resposta falsas ----------
// idSemestre vem da URL (sempre texto); o administrador logado vem de res.locals
function criarReq(params: any = {}) {
  return { params } as any;
}

function criarRes(idAdmin = 10) {
  const res: any = { locals: { usuario: { id: idAdmin } } };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

// Semestre como o montarSemestres devolve (só os campos que o controller usa)
const semestre = (id: number, numero: number, emUso = false) => ({
  id,
  numero,
  nome: `${numero}º Semestre`,
  emUso,
});

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  getConnection.mockReset();
  falsos.montarSemestres.mockReset();
  Object.values(falsos.conexao).forEach((f) => f.mockReset());

  // Padrões: tudo "dá certo"
  getConnection.mockResolvedValue(falsos.conexao);
  falsos.montarSemestres.mockResolvedValue([]);

  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// =====================================================================
// 1. listarSemestres
// =====================================================================
describe("listarSemestres", () => {
  test("devolve os semestres do administrador logado", async () => {
    const lista = [semestre(1, 1), semestre(2, 2)];
    falsos.montarSemestres.mockResolvedValue(lista);
    const res = criarRes(10);

    await listarSemestres({} as any, res);

    expect(falsos.montarSemestres).toHaveBeenCalledWith(10);
    expect(res.json).toHaveBeenCalledWith({ semestres: lista });
    expect(res.status).not.toHaveBeenCalled(); // 200 é o padrão
  });

  test("sem semestres devolve lista vazia", async () => {
    const res = criarRes();

    await listarSemestres({} as any, res);

    expect(res.json).toHaveBeenCalledWith({ semestres: [] });
  });

  test("erro ao montar a lista: 500 e registra o erro", async () => {
    falsos.montarSemestres.mockRejectedValue(new Error("banco caiu"));
    const res = criarRes();

    await listarSemestres({} as any, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao listar os semestres" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// 2. criarSemestre (CU-018)
// =====================================================================
describe("criarSemestre", () => {
  test("sem nenhum semestre, cria o '1º Semestre' do administrador", async () => {
    query
      .mockResolvedValueOnce([[{ total: 0 }]]) // SELECT COUNT
      .mockResolvedValueOnce([{}]); // INSERT
    const res = criarRes(10);

    await criarSemestre(criarReq(), res);

    // conta só os semestres deste administrador (o SQL filtra e o id vai como parâmetro)
    expect(query.mock.calls[0][0]).toContain("WHERE id_admin = ?");
    expect(query.mock.calls[0][1]).toEqual([10]);
    expect(query.mock.calls[1][0]).toContain("INSERT INTO semestre");
    expect(query.mock.calls[1][1]).toEqual([10, "1º Semestre"]);
  });

  test("o nome é o próximo da sequência: com 2 semestres cria o '3º Semestre'", async () => {
    query
      .mockResolvedValueOnce([[{ total: 2 }]])
      .mockResolvedValueOnce([{}]);

    await criarSemestre(criarReq(), criarRes());

    expect(query.mock.calls[1][1][1]).toBe("3º Semestre");
  });

  test("responde 201 com a mensagem e a lista atualizada", async () => {
    const lista = [semestre(1, 1)];
    query
      .mockResolvedValueOnce([[{ total: 0 }]])
      .mockResolvedValueOnce([{}]);
    falsos.montarSemestres.mockResolvedValue(lista);
    const res = criarRes(10);

    await criarSemestre(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ message: "Semestre criado", semestres: lista });
    expect(falsos.montarSemestres).toHaveBeenCalledWith(10);
  });

  test("a lista devolvida é montada DEPOIS de gravar o novo semestre", async () => {
    const ordem: string[] = [];
    query
      .mockImplementationOnce(async () => {
        ordem.push("conta");
        return [[{ total: 0 }]];
      })
      .mockImplementationOnce(async () => {
        ordem.push("insere");
        return [{}];
      });
    falsos.montarSemestres.mockImplementation(async () => {
      ordem.push("monta");
      return [];
    });

    await criarSemestre(criarReq(), criarRes());

    expect(ordem).toEqual(["conta", "insere", "monta"]);
  });

  test("erro ao contar: 500, nada é inserido", async () => {
    query.mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await criarSemestre(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao criar o semestre" });
    expect(query).toHaveBeenCalledTimes(1);
    expect(erroConsole).toHaveBeenCalled();
  });

  test("erro ao inserir: 500 e não monta a lista", async () => {
    query
      .mockResolvedValueOnce([[{ total: 0 }]])
      .mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await criarSemestre(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(falsos.montarSemestres).not.toHaveBeenCalled();
  });

  test("erro ao montar a lista depois de inserir: 500", async () => {
    query
      .mockResolvedValueOnce([[{ total: 0 }]])
      .mockResolvedValueOnce([{}]);
    falsos.montarSemestres.mockRejectedValue(new Error("falhou"));
    const res = criarRes();

    await criarSemestre(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao criar o semestre" });
  });
});

// =====================================================================
// 3. excluirSemestre (CU-018)
// =====================================================================
describe("excluirSemestre", () => {
  // Dois semestres: o 1 (do meio) e o 2 (o último)
  const doisSemestres = [semestre(1, 1), semestre(2, 2)];

  describe("regras que impedem a exclusão", () => {
    test("semestre que não existe (ou é de outro administrador): 404", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "99" }), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Semestre não encontrado" });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("o semestre só é procurado entre os do administrador logado", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);

      await excluirSemestre(criarReq({ idSemestre: "2" }), criarRes(10));

      expect(falsos.montarSemestres.mock.calls[0]).toEqual([10]);
    });

    test("id que não é número: 404", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "abc" }), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("administrador sem semestres: 404", async () => {
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "1" }), res);

      expect(res.status).toHaveBeenCalledWith(404);
    });

    test("semestre do meio: 409 (excluir renumeraria os outros)", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "1" }), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({ error: "Apenas o último semestre pode ser excluído" });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("último semestre em uso: 409 (matérias, formulários, horários ou turmas)", async () => {
      falsos.montarSemestres.mockResolvedValue([semestre(1, 1), semestre(2, 2, true)]);
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "2" }), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error:
          "Este semestre possui matérias, formulários, horários ou turmas em uso e não pode ser excluído",
      });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("semestre do meio E em uso: a mensagem é a do 'último semestre' (essa regra vem antes)", async () => {
      falsos.montarSemestres.mockResolvedValue([semestre(1, 1, true), semestre(2, 2)]);
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "1" }), res);

      expect(res.json).toHaveBeenCalledWith({ error: "Apenas o último semestre pode ser excluído" });
    });

    test("semestre do meio em uso não impede excluir o último que está livre", async () => {
      // o 1 está em uso, mas o pedido é para o 2 (último e livre)
      falsos.montarSemestres.mockResolvedValue([semestre(1, 1, true), semestre(2, 2, false)]);
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "2" }), res);

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: "Semestre excluído" }));
    });
  });

  describe("exclusão que dá certo", () => {
    test("único semestre (e livre) pode ser excluído", async () => {
      falsos.montarSemestres.mockResolvedValue([semestre(5, 1)]);
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "5" }), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: "Semestre excluído" }));
    });

    test("apaga as turmas e depois o semestre, dentro de uma transação", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);
      const ordem: string[] = [];
      falsos.conexao.beginTransaction.mockImplementation(async () => ordem.push("begin"));
      falsos.conexao.query.mockImplementation(async (sql: string) => {
        ordem.push(sql.includes("turma") ? "apaga turmas" : "apaga semestre");
        return [{}];
      });
      falsos.conexao.commit.mockImplementation(async () => ordem.push("commit"));
      falsos.conexao.release.mockImplementation(() => ordem.push("release"));

      await excluirSemestre(criarReq({ idSemestre: "2" }), criarRes());

      expect(ordem).toEqual(["begin", "apaga turmas", "apaga semestre", "commit", "release"]);
    });

    test("os dois DELETE usam o id do semestre pedido", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);
      falsos.conexao.query.mockResolvedValue([{}]);

      await excluirSemestre(criarReq({ idSemestre: "2" }), criarRes());

      const [primeiro, segundo] = falsos.conexao.query.mock.calls;
      expect(primeiro[0]).toContain("DELETE FROM turma");
      expect(primeiro[1]).toEqual([2]);
      expect(segundo[0]).toContain("DELETE FROM semestre");
      expect(segundo[1]).toEqual([2]);
    });

    test("responde com a mensagem e a lista atualizada, sem fazer rollback", async () => {
      const depois = [semestre(1, 1)];
      falsos.montarSemestres
        .mockResolvedValueOnce(doisSemestres) // antes de apagar
        .mockResolvedValueOnce(depois); // depois de apagar
      falsos.conexao.query.mockResolvedValue([{}]);
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "2" }), res);

      expect(res.json).toHaveBeenCalledWith({ message: "Semestre excluído", semestres: depois });
      expect(res.status).not.toHaveBeenCalled();
      expect(falsos.conexao.rollback).not.toHaveBeenCalled();
      expect(falsos.montarSemestres).toHaveBeenCalledTimes(2);
    });
  });

  describe("falhas durante a exclusão", () => {
    test("erro ao apagar: rollback, devolve a conexão e responde 500", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);
      falsos.conexao.query.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "2" }), res);

      expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao excluir o semestre" });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro só no segundo DELETE (o do semestre): também desfaz tudo", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);
      falsos.conexao.query
        .mockResolvedValueOnce([{}]) // apaga turmas
        .mockRejectedValueOnce(new Error("falhou")); // apaga semestre
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "2" }), res);

      expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.commit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro no commit: rollback, devolve a conexão e 500", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);
      falsos.conexao.query.mockResolvedValue([{}]);
      falsos.conexao.commit.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "2" }), res);

      expect(falsos.conexao.rollback).toHaveBeenCalledTimes(1);
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao abrir a transação: rollback, devolve a conexão e 500", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);
      falsos.conexao.beginTransaction.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "2" }), res);

      expect(falsos.conexao.query).not.toHaveBeenCalled();
      expect(falsos.conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao pegar a conexão: 500", async () => {
      falsos.montarSemestres.mockResolvedValue(doisSemestres);
      getConnection.mockRejectedValue(new Error("sem conexão"));
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "2" }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao excluir o semestre" });
    });

    test("erro ao montar a lista antes de excluir: 500, nada é apagado", async () => {
      falsos.montarSemestres.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "2" }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("erro ao montar a lista DEPOIS de apagar: 500 (o semestre já foi apagado, mas a resposta é de erro)", async () => {
      falsos.montarSemestres
        .mockResolvedValueOnce(doisSemestres)
        .mockRejectedValueOnce(new Error("falhou"));
      falsos.conexao.query.mockResolvedValue([{}]);
      const res = criarRes();

      await excluirSemestre(criarReq({ idSemestre: "2" }), res);

      expect(falsos.conexao.commit).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });
});