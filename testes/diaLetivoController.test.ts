// ===== Testes de src/controllers/diaLetivoController.ts =====
// Dias letivos de cada turno: listar, adicionar e excluir (CU-015)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Peça falsa, criada antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  montarDiasDoTurno: vi.fn(),
}));

// Banco falso
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

// montarDiasDoTurno já tem teste próprio (dadosAcademicos.test.ts): aqui só devolvemos o que o teste mandar
vi.mock("../src/utils/dadosAcademicos", () => ({
  montarDiasDoTurno: falsos.montarDiasDoTurno,
}));

import pool from "../src/database/connection";
import { TURNOS } from "../src/utils/validacoes"; // a lista de turnos válidos é a do próprio projeto
import {
  listarDias,
  adicionarDia,
  excluirDia,
} from "../src/controllers/diaLetivoController";

const query = pool.query as any;

// Um turno válido qualquer (o primeiro da lista do projeto) e um que não existe
const TURNO = TURNOS[0];
const TURNO_INVALIDO = "MADRUGADA";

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

// Dia como o montarDiasDoTurno devolve (só os campos que o controller usa)
const dia = (id: number, emUso = false) => ({ id, emUso });

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  falsos.montarDiasDoTurno.mockReset();

  // Padrão: o turno não tem nenhum dia
  falsos.montarDiasDoTurno.mockResolvedValue([]);

  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// =====================================================================
// 1. listarDias
// =====================================================================
describe("listarDias", () => {
  test("devolve o turno e os dias do administrador logado", async () => {
    const lista = [dia(1), dia(2)];
    falsos.montarDiasDoTurno.mockResolvedValue(lista);
    const res = criarRes(10);

    await listarDias(criarReq({ turno: TURNO }), res);

    expect(falsos.montarDiasDoTurno).toHaveBeenCalledWith(10, TURNO);
    expect(res.json).toHaveBeenCalledWith({ turno: TURNO, dias: lista });
    expect(res.status).not.toHaveBeenCalled(); // 200 é o padrão
  });

  test("aceita o turno em minúsculas e responde em maiúsculas", async () => {
    const res = criarRes();

    await listarDias(criarReq({ turno: TURNO.toLowerCase() }), res);

    expect(falsos.montarDiasDoTurno).toHaveBeenCalledWith(10, TURNO);
    expect(res.json).toHaveBeenCalledWith({ turno: TURNO, dias: [] });
  });

  test.each(TURNOS)("turno %s é aceito", async (turno) => {
    const res = criarRes();

    await listarDias(criarReq({ turno }), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(falsos.montarDiasDoTurno).toHaveBeenCalledWith(10, turno);
  });

  test("turno inválido: 400 e não consulta nada", async () => {
    const res = criarRes();

    await listarDias(criarReq({ turno: TURNO_INVALIDO }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
    expect(falsos.montarDiasDoTurno).not.toHaveBeenCalled();
  });

  test("erro ao montar os dias: 500 e registra o erro", async () => {
    falsos.montarDiasDoTurno.mockRejectedValue(new Error("banco caiu"));
    const res = criarRes();

    await listarDias(criarReq({ turno: TURNO }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao listar os dias letivos" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// 2. adicionarDia (CU-015)
// =====================================================================
describe("adicionarDia", () => {
  describe("validação do pedido", () => {
    test("turno inválido: 400 e não grava", async () => {
      const res = criarRes();

      await adicionarDia(criarReq({ turno: TURNO_INVALIDO }, { diaSemana: "SEGUNDA" }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
      expect(query).not.toHaveBeenCalled();
    });

    test("a mensagem de turno inválido vem antes da de dia inválido", async () => {
      const res = criarRes();

      await adicionarDia(criarReq({ turno: TURNO_INVALIDO }, { diaSemana: "DOMINGO" }), res);

      expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
    });

    test("domingo não vale (não há aula aos domingos): 400", async () => {
      const res = criarRes();

      await adicionarDia(criarReq({ turno: TURNO }, { diaSemana: "DOMINGO" }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Dia inválido; use de SEGUNDA a SABADO" });
      expect(query).not.toHaveBeenCalled();
    });

    // Tudo que não for um dos seis dias escritos exatamente como o sistema espera
    test.each([
      ["texto qualquer", "FERIADO"],
      ["texto vazio", ""],
      ["com acento (o sistema usa TERCA e SABADO sem acento)", "TERÇA"],
      ["ausente", undefined],
      ["número", 1],
      ["nulo", null],
      ["lista", ["SEGUNDA"]],
    ])("dia inválido (%s): 400", async (_nome, valor) => {
      const res = criarRes();

      await adicionarDia(criarReq({ turno: TURNO }, { diaSemana: valor }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Dia inválido; use de SEGUNDA a SABADO" });
      expect(query).not.toHaveBeenCalled();
    });
  });

  describe("dias aceitos", () => {
    test.each(["SEGUNDA", "TERCA", "QUARTA", "QUINTA", "SEXTA", "SABADO"])(
      "%s é aceito",
      async (diaSemana) => {
        query.mockResolvedValueOnce([{}]);
        const res = criarRes();

        await adicionarDia(criarReq({ turno: TURNO }, { diaSemana }), res);

        expect(res.status).toHaveBeenCalledWith(201);
      }
    );

    test("aceita o dia em minúsculas e grava em maiúsculas", async () => {
      query.mockResolvedValueOnce([{}]);

      await adicionarDia(criarReq({ turno: TURNO }, { diaSemana: "quarta" }), criarRes());

      expect(query.mock.calls[0][1][1]).toBe("QUARTA");
    });
  });

  describe("gravação", () => {
    test("grava o dia para o administrador logado e o turno (em maiúsculas)", async () => {
      query.mockResolvedValueOnce([{}]);

      await adicionarDia(
        criarReq({ turno: TURNO.toLowerCase() }, { diaSemana: "SEGUNDA" }),
        criarRes(10)
      );

      expect(query).toHaveBeenCalledTimes(1);
      expect(query.mock.calls[0][0]).toContain("INSERT INTO dia_letivo");
      expect(query.mock.calls[0][1]).toEqual([10, "SEGUNDA", TURNO]);
    });

    test("responde 201 com a mensagem, o turno e a lista atualizada", async () => {
      const lista = [dia(1), dia(2)];
      query.mockResolvedValueOnce([{}]);
      falsos.montarDiasDoTurno.mockResolvedValue(lista);
      const res = criarRes(10);

      await adicionarDia(criarReq({ turno: TURNO }, { diaSemana: "SEGUNDA" }), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        message: "Dia letivo adicionado",
        turno: TURNO,
        dias: lista,
      });
      expect(falsos.montarDiasDoTurno).toHaveBeenCalledWith(10, TURNO);
    });

    test("a lista devolvida é montada DEPOIS de gravar o novo dia", async () => {
      const ordem: string[] = [];
      query.mockImplementationOnce(async () => {
        ordem.push("grava");
        return [{}];
      });
      falsos.montarDiasDoTurno.mockImplementation(async () => {
        ordem.push("monta");
        return [];
      });

      await adicionarDia(criarReq({ turno: TURNO }, { diaSemana: "SEGUNDA" }), criarRes());

      expect(ordem).toEqual(["grava", "monta"]);
    });
  });

  describe("falhas ao gravar", () => {
    test("dia que já existe no turno (chave única): 409 sem registrar erro", async () => {
      query.mockRejectedValueOnce({ code: "ER_DUP_ENTRY" });
      const res = criarRes();

      await adicionarDia(criarReq({ turno: TURNO }, { diaSemana: "SEGUNDA" }), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({ error: "Este dia já está cadastrado neste turno" });
      expect(erroConsole).not.toHaveBeenCalled();
      expect(falsos.montarDiasDoTurno).not.toHaveBeenCalled();
    });

    test("outro erro do banco: 500 e registra o erro", async () => {
      query.mockRejectedValueOnce(Object.assign(new Error("falhou"), { code: "ER_OUTRO" }));
      const res = criarRes();

      await adicionarDia(criarReq({ turno: TURNO }, { diaSemana: "SEGUNDA" }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao adicionar o dia letivo" });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro comum, sem código: 500", async () => {
      query.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await adicionarDia(criarReq({ turno: TURNO }, { diaSemana: "SEGUNDA" }), res);

      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao montar a lista depois de gravar: 500", async () => {
      query.mockResolvedValueOnce([{}]);
      falsos.montarDiasDoTurno.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await adicionarDia(criarReq({ turno: TURNO }, { diaSemana: "SEGUNDA" }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao adicionar o dia letivo" });
    });
  });
});

// =====================================================================
// 3. excluirDia (CU-015)
// =====================================================================
describe("excluirDia", () => {
  describe("pedido e busca", () => {
    // O id vem da URL como texto: só número inteiro vale
    test.each(["abc", "1.5", "NaN", "Infinity"])(
      "id '%s' é rejeitado antes de ir ao banco",
      async (idDiaLetivo) => {
        const res = criarRes();

        await excluirDia(criarReq({ idDiaLetivo }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: "Dia letivo não encontrado" });
        expect(query).not.toHaveBeenCalled();
      }
    );

    test("busca o turno do dia só entre os dias do administrador logado", async () => {
      query.mockResolvedValueOnce([[]]);

      await excluirDia(criarReq({ idDiaLetivo: "7" }), criarRes(10));

      expect(query.mock.calls[0][0]).toContain("FROM dia_letivo");
      expect(query.mock.calls[0][0]).toContain("id_admin = ?");
      expect(query.mock.calls[0][1]).toEqual([7, 10]);
    });

    test("dia que não existe (ou é de outro administrador): 404 e nada é apagado", async () => {
      query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await excluirDia(criarReq({ idDiaLetivo: "7" }), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Dia letivo não encontrado" });
      expect(query).toHaveBeenCalledTimes(1);
      expect(falsos.montarDiasDoTurno).not.toHaveBeenCalled();
    });
  });

  describe("dia em uso", () => {
    test("dia usado em respostas de professores ou horários: 409 e nada é apagado", async () => {
      query.mockResolvedValueOnce([[{ turno: TURNO }]]);
      falsos.montarDiasDoTurno.mockResolvedValue([dia(7, true), dia(8, false)]);
      const res = criarRes();

      await excluirDia(criarReq({ idDiaLetivo: "7" }), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error:
          "Este dia já é usado em respostas de professores ou em horários gerados e não pode ser excluído",
      });
      expect(query).toHaveBeenCalledTimes(1); // só o SELECT, sem DELETE
    });

    test("outro dia do mesmo turno em uso não impede excluir este", async () => {
      query
        .mockResolvedValueOnce([[{ turno: TURNO }]])
        .mockResolvedValueOnce([{}]);
      falsos.montarDiasDoTurno.mockResolvedValue([dia(7, false), dia(8, true)]);
      const res = criarRes();

      await excluirDia(criarReq({ idDiaLetivo: "7" }), res);

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: "Dia letivo excluído" }));
    });

    test("verifica o uso com o administrador logado e o turno do próprio dia", async () => {
      const outroTurno = TURNOS[1];
      query
        .mockResolvedValueOnce([[{ turno: outroTurno }]])
        .mockResolvedValueOnce([{}]);

      await excluirDia(criarReq({ idDiaLetivo: "7" }), criarRes(10));

      expect(falsos.montarDiasDoTurno.mock.calls[0]).toEqual([10, outroTurno]);
    });
  });

  describe("exclusão que dá certo", () => {
    test("apaga o dia pelo id", async () => {
      query
        .mockResolvedValueOnce([[{ turno: TURNO }]])
        .mockResolvedValueOnce([{}]);
      falsos.montarDiasDoTurno.mockResolvedValue([dia(7, false)]);

      await excluirDia(criarReq({ idDiaLetivo: "7" }), criarRes());

      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls[1][0]).toContain("DELETE FROM dia_letivo");
      expect(query.mock.calls[1][1]).toEqual([7]);
    });

    test("responde com a mensagem, o turno do dia e a lista atualizada", async () => {
      const depois = [dia(8)];
      query
        .mockResolvedValueOnce([[{ turno: TURNO }]])
        .mockResolvedValueOnce([{}]);
      falsos.montarDiasDoTurno
        .mockResolvedValueOnce([dia(7), dia(8)]) // antes de apagar
        .mockResolvedValueOnce(depois); // depois de apagar
      const res = criarRes();

      await excluirDia(criarReq({ idDiaLetivo: "7" }), res);

      expect(res.json).toHaveBeenCalledWith({
        message: "Dia letivo excluído",
        turno: TURNO,
        dias: depois,
      });
      expect(res.status).not.toHaveBeenCalled();
      expect(falsos.montarDiasDoTurno).toHaveBeenCalledTimes(2);
    });
  });

  describe("falhas do banco", () => {
    test("erro ao buscar o dia: 500 e registra o erro", async () => {
      query.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await excluirDia(criarReq({ idDiaLetivo: "7" }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao excluir o dia letivo" });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro ao verificar se o dia está em uso: 500 e nada é apagado", async () => {
      query.mockResolvedValueOnce([[{ turno: TURNO }]]);
      falsos.montarDiasDoTurno.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await excluirDia(criarReq({ idDiaLetivo: "7" }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(query).toHaveBeenCalledTimes(1);
    });

    test("erro ao apagar: 500 e não monta a lista", async () => {
      query
        .mockResolvedValueOnce([[{ turno: TURNO }]])
        .mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await excluirDia(criarReq({ idDiaLetivo: "7" }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(falsos.montarDiasDoTurno).toHaveBeenCalledTimes(1); // só a de verificação
    });

    test("erro ao montar a lista DEPOIS de apagar: 500 (o dia já foi apagado, mas a resposta é de erro)", async () => {
      query
        .mockResolvedValueOnce([[{ turno: TURNO }]])
        .mockResolvedValueOnce([{}]);
      falsos.montarDiasDoTurno
        .mockResolvedValueOnce([dia(7)])
        .mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await excluirDia(criarReq({ idDiaLetivo: "7" }), res);

      expect(query).toHaveBeenCalledTimes(2); // o DELETE aconteceu
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });
});