// ===== Testes de src/controllers/turmaController.ts =====
// Turmas de cada semestre: adicionar, alterar o turno e retirar (CU-019)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Banco falso: tudo o que o controller faz passa por pool.query
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

import pool from "../src/database/connection";
import { TURNOS } from "../src/utils/validacoes"; // a lista de turnos válidos é a do próprio projeto
import {
  adicionarTurma,
  alterarTurnoTurma,
  retirarTurma,
} from "../src/controllers/turmaController";

const query = pool.query as any;

// Um turno válido qualquer (o segundo da lista, para não confundir com o padrão 'MANHA') e um que não existe
const TURNO = TURNOS[1];
const TURNO_INVALIDO = "MADRUGADA";

// Letras de A a Z, como o controller usa para nomear as turmas
const LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

// ---------- Ferramentas: requisição e resposta falsas ----------
// params vem da URL (sempre texto); o administrador logado vem de res.locals
function criarReq(params: any = {}, body: any = {}) {
  return { params, body } as any;
}

function criarRes(idAdmin = 10) {
  const res: any = { locals: { usuario: { id: idAdmin } } };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

// Linha de turma como o banco devolve na lista (em_uso vem como 0 ou 1)
const linhaLista = (id: number, nome: string, turno = "MANHA", emUso = 0) => ({
  id_turma: id,
  nome,
  turno,
  em_uso: emUso,
});

// A mesma turma depois de passar pelo controller
const turmaPronta = (id: number, nome: string, turno = "MANHA", emUso = false) => ({
  id,
  nome,
  turno,
  emUso,
});

// Resposta do banco para "esta turma é do administrador?" (turma 5 do semestre 2)
const turmaDoAdmin = (emUso = 0) => [[{ id_turma: 5, id_semestre: 2, em_uso: emUso }]];

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// =====================================================================
// 1. adicionarTurma (CU-019)
// =====================================================================
describe("adicionarTurma", () => {
  // Deixa o banco "dando certo": acha o semestre, devolve as letras já usadas,
  // grava e devolve a lista final
  function bancoOk(letrasUsadas: string[] = [], lista: any[] = []) {
    query
      .mockResolvedValueOnce([[{ id_semestre: 2 }]]) // SELECT semestre do administrador
      .mockResolvedValueOnce([letrasUsadas.map((nome) => ({ nome }))]) // SELECT letras usadas
      .mockResolvedValueOnce([{}]) // INSERT
      .mockResolvedValueOnce([lista]); // lista final (montarTurmas)
  }

  describe("validação do turno", () => {
    test.each([
      ["inválido", TURNO_INVALIDO],
      ["texto vazio", ""],
      ["nulo", null],
      ["número", 1],
      ["lista", [TURNO]],
    ])("turno %s: 400 e não consulta o banco", async (_nome, valor) => {
      const res = criarRes();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: valor }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
      expect(query).not.toHaveBeenCalled();
    });

    test("sem turno no corpo, a turma nasce no turno da MANHA", async () => {
      bancoOk();

      await adicionarTurma(criarReq({ idSemestre: "2" }, {}), criarRes());

      expect(query.mock.calls[2][1]).toEqual([2, "A", "MANHA"]);
    });

    test("sem corpo nenhum (undefined), também usa MANHA", async () => {
      bancoOk();

      await adicionarTurma(criarReq({ idSemestre: "2" }, undefined), criarRes());

      expect(query.mock.calls[2][1]).toEqual([2, "A", "MANHA"]);
    });

    test("aceita o turno em minúsculas e grava em maiúsculas", async () => {
      bancoOk();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO.toLowerCase() }), criarRes());

      expect(query.mock.calls[2][1]).toEqual([2, "A", TURNO]);
    });

    test.each(TURNOS)("turno %s é aceito", async (turno) => {
      bancoOk();
      const res = criarRes();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe("semestre", () => {
    test("procura o semestre só entre os do administrador logado", async () => {
      query.mockResolvedValueOnce([[]]);

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), criarRes(10));

      expect(query.mock.calls[0][0]).toContain("FROM semestre");
      expect(query.mock.calls[0][0]).toContain("id_admin = ?");
      expect(query.mock.calls[0][1]).toEqual([2, 10]);
    });

    test("semestre que não existe (ou é de outro administrador): 404 e não grava", async () => {
      query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Semestre não encontrado" });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test.each(["abc", "1.5", "NaN"])(
      "id '%s' não é número inteiro: procura pelo id 0 e dá 404",
      async (idSemestre) => {
        query.mockResolvedValueOnce([[]]);
        const res = criarRes();

        await adicionarTurma(criarReq({ idSemestre }, { turno: TURNO }), res);

        expect(query.mock.calls[0][1]).toEqual([0, 10]);
        expect(res.status).toHaveBeenCalledWith(404);
      }
    );
  });

  describe("letra da nova turma", () => {
    test("semestre sem turmas: a primeira é a 'A'", async () => {
      bancoOk([]);

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), criarRes());

      expect(query.mock.calls[2][1]).toEqual([2, "A", TURNO]);
    });

    test("com A e B: a próxima é a 'C'", async () => {
      bancoOk(["A", "B"]);

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), criarRes());

      expect(query.mock.calls[2][1]).toEqual([2, "C", TURNO]);
    });

    test("usa a primeira letra livre: com A e C, a nova é a 'B'", async () => {
      bancoOk(["A", "C"]);

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), criarRes());

      expect(query.mock.calls[2][1]).toEqual([2, "B", TURNO]);
    });

    test("não importa a ordem em que o banco devolve as letras", async () => {
      bancoOk(["C", "A", "B"]);

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), criarRes());

      expect(query.mock.calls[2][1][1]).toBe("D");
    });

    test("com 25 turmas (A a Y): a última livre é a 'Z'", async () => {
      bancoOk(LETRAS.slice(0, 25));

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), criarRes());

      expect(query.mock.calls[2][1]).toEqual([2, "Z", TURNO]);
    });

    test("com as 26 turmas (A a Z): 409 e não grava", async () => {
      query
        .mockResolvedValueOnce([[{ id_semestre: 2 }]])
        .mockResolvedValueOnce([LETRAS.map((nome) => ({ nome }))]);
      const res = criarRes();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({ error: "O semestre já tem 26 turmas (A a Z)" });
      expect(query).toHaveBeenCalledTimes(2); // sem INSERT
    });

    test("busca as letras usadas do semestre certo", async () => {
      bancoOk();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), criarRes());

      expect(query.mock.calls[1][0]).toContain("FROM turma");
      expect(query.mock.calls[1][1]).toEqual([2]);
    });
  });

  describe("gravação e resposta", () => {
    test("grava a turma no semestre, com a letra e o turno", async () => {
      bancoOk();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), criarRes());

      expect(query.mock.calls[2][0]).toContain("INSERT INTO turma");
      expect(query.mock.calls[2][1]).toEqual([2, "A", TURNO]);
    });

    test("responde 201 com a mensagem, o semestre e a lista de turmas", async () => {
      bancoOk([], [linhaLista(1, "A", TURNO), linhaLista(2, "B", "MANHA", 1)]);
      const res = criarRes();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        message: "Turma adicionada",
        idSemestre: 2,
        turmas: [turmaPronta(1, "A", TURNO, false), turmaPronta(2, "B", "MANHA", true)],
      });
    });

    test("a lista é pedida ao banco ordenada pelo nome, para o semestre certo e DEPOIS de gravar", async () => {
      bancoOk();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), criarRes());

      expect(query).toHaveBeenCalledTimes(4);
      expect(query.mock.calls[3][0]).toContain("ORDER BY t.nome");
      expect(query.mock.calls[3][1]).toEqual([2]);
    });
  });

  describe("falhas", () => {
    test("duas turmas criadas ao mesmo tempo (chave única): 409 sem registrar erro", async () => {
      query
        .mockResolvedValueOnce([[{ id_semestre: 2 }]])
        .mockResolvedValueOnce([[]])
        .mockRejectedValueOnce({ code: "ER_DUP_ENTRY" });
      const res = criarRes();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Esta turma acabou de ser criada; atualize a lista",
      });
      expect(erroConsole).not.toHaveBeenCalled();
    });

    test("outro erro do banco: 500 e registra o erro", async () => {
      query.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao adicionar a turma" });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro ao gravar, sem código de duplicidade: 500", async () => {
      query
        .mockResolvedValueOnce([[{ id_semestre: 2 }]])
        .mockResolvedValueOnce([[]])
        .mockRejectedValueOnce(Object.assign(new Error("falhou"), { code: "ER_OUTRO" }));
      const res = criarRes();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao montar a lista depois de gravar: 500", async () => {
      query
        .mockResolvedValueOnce([[{ id_semestre: 2 }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{}])
        .mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await adicionarTurma(criarReq({ idSemestre: "2" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao adicionar a turma" });
    });
  });
});

// =====================================================================
// 2. alterarTurnoTurma (CU-019)
// =====================================================================
describe("alterarTurnoTurma", () => {
  describe("validação do turno", () => {
    test.each([
      ["inválido", { turno: TURNO_INVALIDO }],
      ["texto vazio", { turno: "" }],
      ["ausente", {}],
      ["nulo", { turno: null }],
      ["número", { turno: 1 }],
      ["corpo ausente (undefined)", undefined],
    ])("turno %s: 400 e não consulta o banco", async (_nome, corpo) => {
      const res = criarRes();

      await alterarTurnoTurma(criarReq({ idTurma: "5" }, corpo), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
      expect(query).not.toHaveBeenCalled();
    });

    test("o turno inválido é avisado antes de procurar a turma", async () => {
      const res = criarRes();

      await alterarTurnoTurma(criarReq({ idTurma: "999" }, { turno: TURNO_INVALIDO }), res);

      expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
    });
  });

  describe("busca da turma", () => {
    test("procura a turma só entre as dos semestres do administrador logado", async () => {
      query.mockResolvedValueOnce([[]]);

      await alterarTurnoTurma(criarReq({ idTurma: "5" }, { turno: TURNO }), criarRes(10));

      expect(query.mock.calls[0][0]).toContain("JOIN semestre");
      expect(query.mock.calls[0][0]).toContain("id_admin = ?");
      expect(query.mock.calls[0][1]).toEqual([5, 10]);
    });

    test("turma que não existe (ou é de outro administrador): 404", async () => {
      query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await alterarTurnoTurma(criarReq({ idTurma: "5" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Turma não encontrada" });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test.each(["abc", "1.5", "NaN", "Infinity"])(
      "id '%s' não é número inteiro: 404 sem consultar o banco",
      async (idTurma) => {
        const res = criarRes();

        await alterarTurnoTurma(criarReq({ idTurma }, { turno: TURNO }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: "Turma não encontrada" });
        expect(query).not.toHaveBeenCalled();
      }
    );
  });

  describe("turma em uso", () => {
    test("turma usada em horários gerados: 409 e não altera nada", async () => {
      query.mockResolvedValueOnce(turmaDoAdmin(1));
      const res = criarRes();

      await alterarTurnoTurma(criarReq({ idTurma: "5" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Esta turma é usada em horários gerados e não pode mudar de turno",
      });
      expect(query).toHaveBeenCalledTimes(1); // só o SELECT, sem UPDATE
    });
  });

  describe("alteração que dá certo", () => {
    test("atualiza o turno da turma pelo id", async () => {
      query
        .mockResolvedValueOnce(turmaDoAdmin(0))
        .mockResolvedValueOnce([{}])
        .mockResolvedValueOnce([[]]);

      await alterarTurnoTurma(criarReq({ idTurma: "5" }, { turno: TURNO }), criarRes());

      expect(query.mock.calls[1][0]).toContain("UPDATE turma SET turno");
      expect(query.mock.calls[1][1]).toEqual([TURNO, 5]);
    });

    test("aceita o turno em minúsculas e grava em maiúsculas", async () => {
      query
        .mockResolvedValueOnce(turmaDoAdmin(0))
        .mockResolvedValueOnce([{}])
        .mockResolvedValueOnce([[]]);

      await alterarTurnoTurma(criarReq({ idTurma: "5" }, { turno: TURNO.toLowerCase() }), criarRes());

      expect(query.mock.calls[1][1]).toEqual([TURNO, 5]);
    });

    test("responde com a mensagem, o semestre da turma e a lista atualizada", async () => {
      query
        .mockResolvedValueOnce(turmaDoAdmin(0))
        .mockResolvedValueOnce([{}])
        .mockResolvedValueOnce([[linhaLista(5, "A", TURNO), linhaLista(6, "B", "MANHA", 1)]]);
      const res = criarRes();

      await alterarTurnoTurma(criarReq({ idTurma: "5" }, { turno: TURNO }), res);

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({
        message: "Turno da turma alterado",
        idSemestre: 2,
        turmas: [turmaPronta(5, "A", TURNO, false), turmaPronta(6, "B", "MANHA", true)],
      });
      // a lista é do semestre da turma, não de outro
      expect(query.mock.calls[2][1]).toEqual([2]);
    });
  });

  describe("falhas", () => {
    test("erro ao buscar a turma: 500 e registra o erro", async () => {
      query.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await alterarTurnoTurma(criarReq({ idTurma: "5" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao alterar o turno da turma" });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro ao atualizar: 500 e não monta a lista", async () => {
      query
        .mockResolvedValueOnce(turmaDoAdmin(0))
        .mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await alterarTurnoTurma(criarReq({ idTurma: "5" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(query).toHaveBeenCalledTimes(2);
    });

    test("erro ao montar a lista depois de atualizar: 500", async () => {
      query
        .mockResolvedValueOnce(turmaDoAdmin(0))
        .mockResolvedValueOnce([{}])
        .mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await alterarTurnoTurma(criarReq({ idTurma: "5" }, { turno: TURNO }), res);

      expect(res.status).toHaveBeenCalledWith(500);
    });
  });
});

// =====================================================================
// 3. retirarTurma (CU-019)
// =====================================================================
describe("retirarTurma", () => {
  test("procura a turma só entre as dos semestres do administrador logado", async () => {
    query.mockResolvedValueOnce([[]]);

    await retirarTurma(criarReq({ idTurma: "5" }), criarRes(10));

    expect(query.mock.calls[0][0]).toContain("id_admin = ?");
    expect(query.mock.calls[0][1]).toEqual([5, 10]);
  });

  test("turma que não existe (ou é de outro administrador): 404 e nada é apagado", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await retirarTurma(criarReq({ idTurma: "5" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Turma não encontrada" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test.each(["abc", "1.5", "NaN", "Infinity"])(
    "id '%s' não é número inteiro: 404 sem consultar o banco",
    async (idTurma) => {
      const res = criarRes();

      await retirarTurma(criarReq({ idTurma }), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).not.toHaveBeenCalled();
    }
  );

  test("turma usada em horários gerados: 409 e nada é apagado", async () => {
    query.mockResolvedValueOnce(turmaDoAdmin(1));
    const res = criarRes();

    await retirarTurma(criarReq({ idTurma: "5" }), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      error: "Esta turma é usada em horários gerados e não pode ser retirada",
    });
    expect(query).toHaveBeenCalledTimes(1); // só o SELECT, sem DELETE
  });

  test("apaga a turma pelo id", async () => {
    query
      .mockResolvedValueOnce(turmaDoAdmin(0))
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([[]]);

    await retirarTurma(criarReq({ idTurma: "5" }), criarRes());

    expect(query.mock.calls[1][0]).toContain("DELETE FROM turma");
    expect(query.mock.calls[1][1]).toEqual([5]);
  });

  test("responde com a mensagem, o semestre da turma e a lista atualizada (sem renomear as outras)", async () => {
    query
      .mockResolvedValueOnce(turmaDoAdmin(0))
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([[linhaLista(4, "A"), linhaLista(6, "C")]]);
    const res = criarRes();

    await retirarTurma(criarReq({ idTurma: "5" }), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      message: "Turma retirada",
      idSemestre: 2,
      turmas: [turmaPronta(4, "A"), turmaPronta(6, "C")],
    });
    expect(query.mock.calls[2][1]).toEqual([2]);
  });

  test("a lista é montada DEPOIS de apagar", async () => {
    const ordem: string[] = [];
    query
      .mockImplementationOnce(async () => {
        ordem.push("busca");
        return turmaDoAdmin(0);
      })
      .mockImplementationOnce(async () => {
        ordem.push("apaga");
        return [{}];
      })
      .mockImplementationOnce(async () => {
        ordem.push("lista");
        return [[]];
      });

    await retirarTurma(criarReq({ idTurma: "5" }), criarRes());

    expect(ordem).toEqual(["busca", "apaga", "lista"]);
  });

  test("erro ao buscar a turma: 500 e registra o erro", async () => {
    query.mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await retirarTurma(criarReq({ idTurma: "5" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao retirar a turma" });
    expect(erroConsole).toHaveBeenCalled();
  });

  test("erro ao apagar: 500 e não monta a lista", async () => {
    query
      .mockResolvedValueOnce(turmaDoAdmin(0))
      .mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await retirarTurma(criarReq({ idTurma: "5" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(query).toHaveBeenCalledTimes(2);
  });

  test("erro ao montar a lista depois de apagar: 500 (a turma já foi apagada, mas a resposta é de erro)", async () => {
    query
      .mockResolvedValueOnce(turmaDoAdmin(0))
      .mockResolvedValueOnce([{}])
      .mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await retirarTurma(criarReq({ idTurma: "5" }), res);

    expect(query).toHaveBeenCalledTimes(3); // o DELETE aconteceu
    expect(res.status).toHaveBeenCalledWith(500);
  });
});