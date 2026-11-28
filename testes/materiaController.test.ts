// ===== Testes de src/controllers/materiaController.ts =====
// Disciplinas (matérias) de cada semestre: listar, criar, editar e excluir (CU-020, RN-11)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Peças falsas, criadas antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  montarMaterias: vi.fn(),
}));

// Banco falso: tudo o que o controller faz passa por pool.query
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

// montarMaterias já tem teste próprio (dadosAcademicos.test.ts).
// MATERIA_EM_USO é um trecho de SQL: aqui usamos um marcador fácil de achar na consulta.
vi.mock("../src/utils/dadosAcademicos", () => ({
  MATERIA_EM_USO: "(MARCADOR_EM_USO)",
  montarMaterias: falsos.montarMaterias,
}));

import pool from "../src/database/connection";
import {
  listarMaterias,
  criarMateria,
  editarMateria,
  excluirMateria,
} from "../src/controllers/materiaController";

const query = pool.query as any;

// ---------- Ferramentas: requisição e resposta falsas ----------
// params e query vêm da URL (sempre texto); o administrador logado vem de res.locals
function criarReq(params: any = {}, body: any = {}, queryString: any = {}) {
  return { params, body, query: queryString } as any;
}

function criarRes(idAdmin = 10) {
  const res: any = { locals: { usuario: { id: idAdmin } } };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

// Corpo correto de cadastro/edição (a base dos testes de validação)
const corpoValido = {
  nome: "Matemática",
  qtdAulasSemana: 4,
  qtdProfessores: 1,
  idSemestre: 2,
};

// Respostas do banco
const achouSemestre = [[{ 1: 1 }]]; // "este semestre é do administrador"
const naoAchouSemestre = [[]];
const materiaDoAdmin = (emUso = 0) => [[{ id_materia: 5, em_uso: emUso }]];

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  falsos.montarMaterias.mockReset();

  // Padrão: nenhuma disciplina na lista
  falsos.montarMaterias.mockResolvedValue([]);

  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// =====================================================================
// 1. listarMaterias
// =====================================================================
describe("listarMaterias", () => {
  test("sem filtro: lista todas as disciplinas do administrador logado", async () => {
    const lista = [{ id: 1, nome: "Matemática" }];
    falsos.montarMaterias.mockResolvedValue(lista);
    const res = criarRes(10);

    await listarMaterias(criarReq({}, {}, {}), res);

    expect(falsos.montarMaterias).toHaveBeenCalledWith(10, null);
    expect(res.json).toHaveBeenCalledWith({ materias: lista });
    expect(res.status).not.toHaveBeenCalled(); // 200 é o padrão
  });

  test("filtro com um semestre", async () => {
    await listarMaterias(criarReq({}, {}, { semestres: "2" }), criarRes(10));

    expect(falsos.montarMaterias).toHaveBeenCalledWith(10, [2]);
  });

  test("filtro com vários semestres vira uma lista de números", async () => {
    await listarMaterias(criarReq({}, {}, { semestres: "1,3,12" }), criarRes(10));

    expect(falsos.montarMaterias).toHaveBeenCalledWith(10, [1, 3, 12]);
  });

  test.each([
    ["letras", "abc"],
    ["texto vazio", ""],
    ["vírgula no fim", "1,"],
    ["vírgula no começo", ",1"],
    ["vírgulas seguidas", "1,,2"],
    ["espaço", "1 2"],
    ["negativo", "-1"],
    ["decimal", "1.5"],
    ["repetido na URL (vira lista)", ["1", "2"]],
  ])("filtro inválido (%s): 400 e não consulta nada", async (_nome, filtro) => {
    const res = criarRes();

    await listarMaterias(criarReq({}, {}, { semestres: filtro }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: "Filtro de semestres inválido" });
    expect(falsos.montarMaterias).not.toHaveBeenCalled();
  });

  test("erro ao montar a lista: 500 e registra o erro", async () => {
    falsos.montarMaterias.mockRejectedValue(new Error("banco caiu"));
    const res = criarRes();

    await listarMaterias(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao listar as disciplinas" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// 2. Validação do corpo (vale para criar e para editar)
// =====================================================================
describe.each([
  ["criarMateria", criarMateria],
  ["editarMateria", editarMateria],
])("%s: validação do corpo", (_nome, funcao) => {
  // Cada corpo ruim tem que dar 400 com a mensagem certa e NÃO tocar no banco
  const MSG_NOME = "Informe o nome da disciplina";
  const MSG_NOME_LONGO = "O nome da disciplina deve ter no máximo 255 caracteres";
  const MSG_AULAS = "A quantidade de aulas por semana deve ser um número inteiro de 1 a 99";
  const MSG_PROFESSORES = "A quantidade de professores deve ser um número inteiro de 1 a 99";
  const MSG_SEMESTRE = "Informe o semestre";

  test.each([
    ["nome ausente", { ...corpoValido, nome: undefined }, MSG_NOME],
    ["nome vazio", { ...corpoValido, nome: "" }, MSG_NOME],
    ["nome só com espaços", { ...corpoValido, nome: "   " }, MSG_NOME],
    ["nome que não é texto", { ...corpoValido, nome: 123 }, MSG_NOME],
    ["corpo ausente (undefined)", undefined, MSG_NOME],
    ["corpo nulo", null, MSG_NOME],
    ["nome com 256 caracteres", { ...corpoValido, nome: "a".repeat(256) }, MSG_NOME_LONGO],
    ["aulas por semana = 0", { ...corpoValido, qtdAulasSemana: 0 }, MSG_AULAS],
    ["aulas por semana = 100", { ...corpoValido, qtdAulasSemana: 100 }, MSG_AULAS],
    ["aulas por semana decimal", { ...corpoValido, qtdAulasSemana: 1.5 }, MSG_AULAS],
    ["aulas por semana em texto", { ...corpoValido, qtdAulasSemana: "4" }, MSG_AULAS],
    ["aulas por semana nulo", { ...corpoValido, qtdAulasSemana: null }, MSG_AULAS],
    ["aulas por semana ausente", { ...corpoValido, qtdAulasSemana: undefined }, MSG_AULAS],
    ["professores = 0", { ...corpoValido, qtdProfessores: 0 }, MSG_PROFESSORES],
    ["professores = 100", { ...corpoValido, qtdProfessores: 100 }, MSG_PROFESSORES],
    ["professores decimal", { ...corpoValido, qtdProfessores: 2.5 }, MSG_PROFESSORES],
    ["professores em texto", { ...corpoValido, qtdProfessores: "1" }, MSG_PROFESSORES],
    ["professores ausente", { ...corpoValido, qtdProfessores: undefined }, MSG_PROFESSORES],
    ["semestre ausente", { ...corpoValido, idSemestre: undefined }, MSG_SEMESTRE],
    ["semestre = 0", { ...corpoValido, idSemestre: 0 }, MSG_SEMESTRE],
    ["semestre negativo", { ...corpoValido, idSemestre: -1 }, MSG_SEMESTRE],
    ["semestre decimal", { ...corpoValido, idSemestre: 1.5 }, MSG_SEMESTRE],
    ["semestre em texto", { ...corpoValido, idSemestre: "2" }, MSG_SEMESTRE],
  ])("%s: 400 e não consulta o banco", async (_descricao, corpo, mensagem) => {
    const res = criarRes();

    await funcao(criarReq({ idMateria: "5" }, corpo), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: mensagem });
    expect(query).not.toHaveBeenCalled();
  });

  test("a validação confere o nome antes das quantidades e do semestre", async () => {
    const res = criarRes();

    await funcao(
      criarReq({ idMateria: "5" }, { nome: "", qtdAulasSemana: 0, qtdProfessores: 0, idSemestre: 0 }),
      res
    );

    expect(res.json).toHaveBeenCalledWith({ error: MSG_NOME });
  });

  test("as aulas por semana são conferidas antes dos professores e do semestre", async () => {
    const res = criarRes();

    await funcao(
      criarReq({ idMateria: "5" }, { ...corpoValido, qtdAulasSemana: 0, qtdProfessores: 0, idSemestre: 0 }),
      res
    );

    expect(res.json).toHaveBeenCalledWith({ error: MSG_AULAS });
  });

  test("os professores são conferidos antes do semestre", async () => {
    const res = criarRes();

    await funcao(
      criarReq({ idMateria: "5" }, { ...corpoValido, qtdProfessores: 0, idSemestre: 0 }),
      res
    );

    expect(res.json).toHaveBeenCalledWith({ error: MSG_PROFESSORES });
  });

  // Limites aceitos: não devem dar 400 de validação
  test.each([
    ["nome com 255 caracteres", { ...corpoValido, nome: "a".repeat(255) }],
    ["aulas por semana = 1", { ...corpoValido, qtdAulasSemana: 1 }],
    ["aulas por semana = 99", { ...corpoValido, qtdAulasSemana: 99 }],
    ["professores = 1", { ...corpoValido, qtdProfessores: 1 }],
    ["professores = 99", { ...corpoValido, qtdProfessores: 99 }],
    ["semestre = 1", { ...corpoValido, idSemestre: 1 }],
  ])("%s passa da validação", async (_descricao, corpo) => {
    // Banco devolvendo "tudo certo" para criar e para editar
    query
      .mockResolvedValueOnce(materiaDoAdmin(0)) // usado só na edição
      .mockResolvedValue(achouSemestre);
    const res = criarRes();

    await funcao(criarReq({ idMateria: "5" }, corpo), res);

    // passou da validação: não houve resposta de erro 400
    expect(res.status).not.toHaveBeenCalledWith(400);
  });
});

// =====================================================================
// 3. criarMateria (CU-020)
// =====================================================================
describe("criarMateria", () => {
  test("confere se o semestre é do administrador logado", async () => {
    query.mockResolvedValueOnce(naoAchouSemestre);

    await criarMateria(criarReq({}, corpoValido), criarRes(10));

    expect(query.mock.calls[0][0]).toContain("FROM semestre");
    expect(query.mock.calls[0][0]).toContain("id_admin = ?");
    expect(query.mock.calls[0][1]).toEqual([2, 10]);
  });

  test("semestre de outro administrador (ou que não existe): 400 e não grava", async () => {
    query.mockResolvedValueOnce(naoAchouSemestre);
    const res = criarRes();

    await criarMateria(criarReq({}, corpoValido), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: "Semestre inválido" });
    expect(query).toHaveBeenCalledTimes(1); // sem INSERT
  });

  test("grava a disciplina com os dados do corpo (nome sem espaços nas pontas)", async () => {
    query
      .mockResolvedValueOnce(achouSemestre)
      .mockResolvedValueOnce([{}]);

    await criarMateria(
      criarReq({}, { ...corpoValido, nome: "  Matemática  ", qtdAulasSemana: 5, qtdProfessores: 2 }),
      criarRes()
    );

    expect(query.mock.calls[1][0]).toContain("INSERT INTO materia");
    expect(query.mock.calls[1][1]).toEqual([2, "Matemática", 5, 2]);
  });

  test("responde 201 com a mensagem e a lista atualizada do administrador", async () => {
    const lista = [{ id: 1, nome: "Matemática" }];
    query
      .mockResolvedValueOnce(achouSemestre)
      .mockResolvedValueOnce([{}]);
    falsos.montarMaterias.mockResolvedValue(lista);
    const res = criarRes(10);

    await criarMateria(criarReq({}, corpoValido), res);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ message: "Disciplina cadastrada", materias: lista });
    expect(falsos.montarMaterias).toHaveBeenCalledWith(10);
  });

  test("a lista é montada DEPOIS de gravar", async () => {
    const ordem: string[] = [];
    query
      .mockImplementationOnce(async () => {
        ordem.push("confere semestre");
        return achouSemestre;
      })
      .mockImplementationOnce(async () => {
        ordem.push("grava");
        return [{}];
      });
    falsos.montarMaterias.mockImplementation(async () => {
      ordem.push("monta");
      return [];
    });

    await criarMateria(criarReq({}, corpoValido), criarRes());

    expect(ordem).toEqual(["confere semestre", "grava", "monta"]);
  });

  test("nome repetido no mesmo semestre (chave única): 409 sem registrar erro", async () => {
    query
      .mockResolvedValueOnce(achouSemestre)
      .mockRejectedValueOnce({ code: "ER_DUP_ENTRY" });
    const res = criarRes();

    await criarMateria(criarReq({}, corpoValido), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      error: "Já existe uma disciplina com este nome neste semestre",
    });
    expect(erroConsole).not.toHaveBeenCalled();
  });

  test("outro erro do banco ao gravar: 500 e registra o erro", async () => {
    query
      .mockResolvedValueOnce(achouSemestre)
      .mockRejectedValueOnce(Object.assign(new Error("falhou"), { code: "ER_OUTRO" }));
    const res = criarRes();

    await criarMateria(criarReq({}, corpoValido), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao cadastrar a disciplina" });
    expect(erroConsole).toHaveBeenCalled();
  });

  test("erro ao conferir o semestre: 500", async () => {
    query.mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await criarMateria(criarReq({}, corpoValido), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(query).toHaveBeenCalledTimes(1);
  });

  test("erro ao montar a lista depois de gravar: 500", async () => {
    query
      .mockResolvedValueOnce(achouSemestre)
      .mockResolvedValueOnce([{}]);
    falsos.montarMaterias.mockRejectedValue(new Error("falhou"));
    const res = criarRes();

    await criarMateria(criarReq({}, corpoValido), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao cadastrar a disciplina" });
  });
});

// =====================================================================
// 4. editarMateria (CU-020, RN-11)
// =====================================================================
describe("editarMateria", () => {
  describe("busca da disciplina", () => {
    test("procura a disciplina só entre as dos semestres do administrador logado", async () => {
      query.mockResolvedValueOnce([[]]);

      await editarMateria(criarReq({ idMateria: "5" }, corpoValido), criarRes(10));

      expect(query.mock.calls[0][0]).toContain("JOIN semestre");
      expect(query.mock.calls[0][0]).toContain("id_admin = ?");
      expect(query.mock.calls[0][0]).toContain("MARCADOR_EM_USO"); // a regra de "em uso" entra na consulta
      expect(query.mock.calls[0][1]).toEqual([5, 10]);
    });

    test("disciplina que não existe (ou é de outro administrador): 404", async () => {
      query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await editarMateria(criarReq({ idMateria: "5" }, corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Disciplina não encontrada" });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test.each(["abc", "1.5", "NaN", "Infinity"])(
      "id '%s' não é número inteiro: 404 sem consultar o banco",
      async (idMateria) => {
        const res = criarRes();

        await editarMateria(criarReq({ idMateria }, corpoValido), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: "Disciplina não encontrada" });
        expect(query).not.toHaveBeenCalled();
      }
    );
  });

  describe("regras", () => {
    test("RN-11: disciplina usada em respostas de professores ou horários: 409 e não altera", async () => {
      query.mockResolvedValueOnce(materiaDoAdmin(1));
      const res = criarRes();

      await editarMateria(criarReq({ idMateria: "5" }, corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error:
          "Esta disciplina já é usada em respostas de professores ou em horários e não pode ser alterada",
      });
      expect(query).toHaveBeenCalledTimes(1); // só o SELECT da disciplina
    });

    test("a regra de 'em uso' vem antes de conferir o semestre", async () => {
      query.mockResolvedValueOnce(materiaDoAdmin(1));
      const res = criarRes();

      await editarMateria(criarReq({ idMateria: "5" }, corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(409);
    });

    test("semestre novo de outro administrador (ou que não existe): 400 e não altera", async () => {
      query
        .mockResolvedValueOnce(materiaDoAdmin(0))
        .mockResolvedValueOnce(naoAchouSemestre);
      const res = criarRes(10);

      await editarMateria(criarReq({ idMateria: "5" }, corpoValido), res);

      expect(query.mock.calls[1][1]).toEqual([2, 10]); // confere o semestre do corpo
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Semestre inválido" });
      expect(query).toHaveBeenCalledTimes(2); // sem UPDATE
    });
  });

  describe("alteração que dá certo", () => {
    test("atualiza todos os campos da disciplina pelo id", async () => {
      query
        .mockResolvedValueOnce(materiaDoAdmin(0))
        .mockResolvedValueOnce(achouSemestre)
        .mockResolvedValueOnce([{}]);

      await editarMateria(
        criarReq(
          { idMateria: "5" },
          { nome: "  Física  ", qtdAulasSemana: 3, qtdProfessores: 2, idSemestre: 4 }
        ),
        criarRes()
      );

      expect(query.mock.calls[2][0]).toContain("UPDATE materia");
      expect(query.mock.calls[2][1]).toEqual(["Física", 3, 2, 4, 5]);
    });

    test("responde com a mensagem e a lista atualizada do administrador", async () => {
      const lista = [{ id: 5, nome: "Física" }];
      query
        .mockResolvedValueOnce(materiaDoAdmin(0))
        .mockResolvedValueOnce(achouSemestre)
        .mockResolvedValueOnce([{}]);
      falsos.montarMaterias.mockResolvedValue(lista);
      const res = criarRes(10);

      await editarMateria(criarReq({ idMateria: "5" }, corpoValido), res);

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({ message: "Disciplina atualizada", materias: lista });
      expect(falsos.montarMaterias).toHaveBeenCalledWith(10);
    });
  });

  describe("falhas", () => {
    test("nome repetido no mesmo semestre (chave única): 409 sem registrar erro", async () => {
      query
        .mockResolvedValueOnce(materiaDoAdmin(0))
        .mockResolvedValueOnce(achouSemestre)
        .mockRejectedValueOnce({ code: "ER_DUP_ENTRY" });
      const res = criarRes();

      await editarMateria(criarReq({ idMateria: "5" }, corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Já existe uma disciplina com este nome neste semestre",
      });
      expect(erroConsole).not.toHaveBeenCalled();
    });

    test("outro erro do banco: 500 e registra o erro", async () => {
      query
        .mockResolvedValueOnce(materiaDoAdmin(0))
        .mockResolvedValueOnce(achouSemestre)
        .mockRejectedValueOnce(Object.assign(new Error("falhou"), { code: "ER_OUTRO" }));
      const res = criarRes();

      await editarMateria(criarReq({ idMateria: "5" }, corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao editar a disciplina" });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro ao buscar a disciplina: 500", async () => {
      query.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await editarMateria(criarReq({ idMateria: "5" }, corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao montar a lista depois de atualizar: 500", async () => {
      query
        .mockResolvedValueOnce(materiaDoAdmin(0))
        .mockResolvedValueOnce(achouSemestre)
        .mockResolvedValueOnce([{}]);
      falsos.montarMaterias.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await editarMateria(criarReq({ idMateria: "5" }, corpoValido), res);

      expect(res.status).toHaveBeenCalledWith(500);
    });
  });
});

// =====================================================================
// 5. excluirMateria
// =====================================================================
describe("excluirMateria", () => {
  test("procura a disciplina só entre as dos semestres do administrador logado", async () => {
    query.mockResolvedValueOnce([[]]);

    await excluirMateria(criarReq({ idMateria: "5" }), criarRes(10));

    expect(query.mock.calls[0][0]).toContain("id_admin = ?");
    expect(query.mock.calls[0][1]).toEqual([5, 10]);
  });

  test("disciplina que não existe (ou é de outro administrador): 404 e nada é apagado", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await excluirMateria(criarReq({ idMateria: "5" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Disciplina não encontrada" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test.each(["abc", "1.5", "NaN", "Infinity"])(
    "id '%s' não é número inteiro: 404 sem consultar o banco",
    async (idMateria) => {
      const res = criarRes();

      await excluirMateria(criarReq({ idMateria }), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).not.toHaveBeenCalled();
    }
  );

  test("disciplina em uso: 409 e nada é apagado", async () => {
    query.mockResolvedValueOnce(materiaDoAdmin(1));
    const res = criarRes();

    await excluirMateria(criarReq({ idMateria: "5" }), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      error:
        "Esta disciplina já é usada em respostas de professores ou em horários e não pode ser excluída",
    });
    expect(query).toHaveBeenCalledTimes(1); // só o SELECT, sem DELETE
  });

  test("apaga a disciplina pelo id", async () => {
    query
      .mockResolvedValueOnce(materiaDoAdmin(0))
      .mockResolvedValueOnce([{}]);

    await excluirMateria(criarReq({ idMateria: "5" }), criarRes());

    expect(query.mock.calls[1][0]).toContain("DELETE FROM materia");
    expect(query.mock.calls[1][1]).toEqual([5]);
  });

  test("responde com a mensagem e a lista atualizada do administrador", async () => {
    const lista = [{ id: 6, nome: "Química" }];
    query
      .mockResolvedValueOnce(materiaDoAdmin(0))
      .mockResolvedValueOnce([{}]);
    falsos.montarMaterias.mockResolvedValue(lista);
    const res = criarRes(10);

    await excluirMateria(criarReq({ idMateria: "5" }), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ message: "Disciplina excluída", materias: lista });
    expect(falsos.montarMaterias).toHaveBeenCalledWith(10);
  });

  test("erro ao buscar a disciplina: 500 e registra o erro", async () => {
    query.mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await excluirMateria(criarReq({ idMateria: "5" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao excluir a disciplina" });
    expect(erroConsole).toHaveBeenCalled();
  });

  test("erro ao apagar: 500 e não monta a lista", async () => {
    query
      .mockResolvedValueOnce(materiaDoAdmin(0))
      .mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await excluirMateria(criarReq({ idMateria: "5" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(falsos.montarMaterias).not.toHaveBeenCalled();
  });

  test("erro ao montar a lista depois de apagar: 500 (a disciplina já foi apagada, mas a resposta é de erro)", async () => {
    query
      .mockResolvedValueOnce(materiaDoAdmin(0))
      .mockResolvedValueOnce([{}]);
    falsos.montarMaterias.mockRejectedValue(new Error("falhou"));
    const res = criarRes();

    await excluirMateria(criarReq({ idMateria: "5" }), res);

    expect(query).toHaveBeenCalledTimes(2); // o DELETE aconteceu
    expect(res.status).toHaveBeenCalledWith(500);
  });
});