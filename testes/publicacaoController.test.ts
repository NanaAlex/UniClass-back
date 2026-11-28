// ===== Testes de src/controllers/formularioController.ts =====
// Formulários de disponibilidade que o administrador lança para os professores (CU-023 a CU-028)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Peças falsas, criadas antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  atualizarStatusFormularios: vi.fn(),
  // "Conexão" usada na transação de lançar o formulário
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

// A rotina que atualiza os status pelo relógio é testada em agendaFormulario.test.ts
vi.mock("../src/utils/agendaFormulario", () => ({
  atualizarStatusFormularios: falsos.atualizarStatusFormularios,
}));

import pool from "../src/database/connection";
import {
  listarFormulariosDoAdmin,
  lancarFormulario,
  editarDatasFormulario,
  abrirFormulario,
  encerrarFormulario,
  listarProfessoresDoFormulario,
} from "../src/controllers/publicacaoController";

const query = pool.query as any;
const getConnection = (pool as any).getConnection as any;
const conexao = falsos.conexao;
const atualizar = falsos.atualizarStatusFormularios;

const ID_ADMIN = 10;

// "Agora" dos testes: 28/11/2026 às 12:00 em Brasília (15:00 em UTC)
const AGORA_UTC = "2026-11-28T15:00:00Z";

// ---------- Ferramentas: requisição e resposta falsas ----------
function criarReq(params: any = {}, body: any = {}, consulta: any = {}) {
  return { params, body, query: consulta } as any;
}

function criarRes(idAdmin = ID_ADMIN) {
  const res: any = { locals: { usuario: { id: idAdmin } } };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

// Linha de formulário como o banco devolve para a lista
const linhaFormulario = (extra: any = {}) => ({
  id_formulario: 5,
  nome: "Disponibilidade 2027.1",
  periodo_letivo: "2027/1",
  status: "ABERTO",
  encerrado_manualmente: 0,
  data_inicio: "2026-11-20",
  data_fim: "2026-12-20",
  inicio: "2026-11-20T08:00",
  fim: "2026-12-20T23:59",
  respostas: "3", // o MySQL devolve a contagem como texto
  professores: "12",
  ...extra,
});

// A mesma linha, já no formato que o front-end recebe
const formularioEsperado = (extra: any = {}) => ({
  id: 5,
  nome: "Disponibilidade 2027.1",
  periodoLetivo: "2027/1",
  status: "ABERTO",
  dataInicio: "2026-11-20",
  dataFim: "2026-12-20",
  inicio: "2026-11-20T08:00",
  fim: "2026-12-20T23:59",
  encerradoManualmente: false,
  respostas: 3,
  professores: 12,
  ...extra,
});

// Linha de formulário como buscarFormularioDoAdmin devolve
const linhaBusca = (extra: any = {}) => ({
  id_formulario: 5,
  status: "ABERTO",
  data_inicio: "2026-11-20",
  inicio_minuto: "2026-11-20 08:00",
  termino_vencido: 0,
  mais_recente: 1,
  ...extra,
});

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  getConnection.mockReset();
  atualizar.mockReset();
  Object.values(conexao).forEach((f) => f.mockReset());

  getConnection.mockResolvedValue(conexao);
  atualizar.mockResolvedValue(undefined);

  // Só a data é falsa: o resto (promessas) continua funcionando normalmente
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA_UTC));

  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// =====================================================================
// 1. listarFormulariosDoAdmin (CU-026)
// =====================================================================
describe("listarFormulariosDoAdmin", () => {
  test("atualiza os status pelo relógio ANTES de buscar a lista", async () => {
    query.mockResolvedValueOnce([[]]);

    await listarFormulariosDoAdmin(criarReq(), criarRes());

    expect(atualizar).toHaveBeenCalledTimes(1);
    expect(atualizar.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[0]);
  });

  test("busca só os formulários do administrador logado, do mais recente ao mais antigo", async () => {
    query.mockResolvedValueOnce([[]]);

    await listarFormulariosDoAdmin(criarReq(), criarRes());

    const [sql, parametros] = query.mock.calls[0];
    expect(parametros).toEqual([ID_ADMIN]);
    expect(sql).toContain("WHERE f.id_admin = ?");
    expect(sql).toContain("ORDER BY f.id_formulario DESC");
  });

  test("devolve cada formulário com os nomes dos campos do front-end e as contagens como número", async () => {
    query.mockResolvedValueOnce([[linhaFormulario()]]);
    const res = criarRes();

    await listarFormulariosDoAdmin(criarReq(), res);

    expect(res.status).not.toHaveBeenCalled(); // 200 é o padrão
    expect(res.json).toHaveBeenCalledWith({ formularios: [formularioEsperado()] });
    const { respostas, professores } = res.json.mock.calls[0][0].formularios[0];
    expect(typeof respostas).toBe("number");
    expect(typeof professores).toBe("number");
  });

  test.each([
    [1, true],
    [0, false],
    [null, false],
  ])("encerrado_manualmente %s vira encerradoManualmente %s", async (valor, esperado) => {
    query.mockResolvedValueOnce([[linhaFormulario({ encerrado_manualmente: valor })]]);
    const res = criarRes();

    await listarFormulariosDoAdmin(criarReq(), res);

    expect(res.json.mock.calls[0][0].formularios[0].encerradoManualmente).toBe(esperado);
  });

  test("mantém a ordem que o banco devolveu", async () => {
    query.mockResolvedValueOnce([[linhaFormulario({ id_formulario: 9 }), linhaFormulario({ id_formulario: 4 })]]);
    const res = criarRes();

    await listarFormulariosDoAdmin(criarReq(), res);

    expect(res.json.mock.calls[0][0].formularios.map((f: any) => f.id)).toEqual([9, 4]);
  });

  test("sem formulários: lista vazia", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await listarFormulariosDoAdmin(criarReq(), res);

    expect(res.json).toHaveBeenCalledWith({ formularios: [] });
  });

  test("erro ao atualizar os status: 500 e não busca a lista", async () => {
    atualizar.mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await listarFormulariosDoAdmin(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao listar os formulários" });
    expect(query).not.toHaveBeenCalled();
    expect(erroConsole).toHaveBeenCalled();
  });

  test("erro ao buscar a lista: 500", async () => {
    query.mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await listarFormulariosDoAdmin(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao listar os formulários" });
  });
});

// =====================================================================
// 2. lancarFormulario (CU-023 e CU-024)
// =====================================================================
describe("lancarFormulario", () => {
  const corpo = {
    nome: "Disponibilidade 2027.1",
    periodoLetivo: "2027/1",
    dataInicio: "2026-11-28",
    dataFim: "2026-12-15",
  };

  const estadoLivre = { tem_ativo: 0, tem_grade: 1, tem_materia: 1 };

  // Banco do caminho feliz: trava o admin, confere o estado, grava e lista os formulários
  function bancoOk(estado: any = estadoLivre, formularios: any[] = [linhaFormulario()]) {
    conexao.query
      .mockResolvedValueOnce([[{ id_usuario: ID_ADMIN }]]) // trava o administrador
      .mockResolvedValueOnce([[estado]]) // estado atual
      .mockResolvedValueOnce([{}]); // INSERT
    query.mockResolvedValueOnce([formularios]); // montarFormularios
  }

  // Erro de validação: responde 400 e não faz mais nada
  async function esperar400(corpoRuim: any, mensagem: string) {
    const res = criarRes();

    await lancarFormulario(criarReq({}, corpoRuim), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: mensagem });
    expect(atualizar).not.toHaveBeenCalled();
    expect(getConnection).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  }

  describe("validação do nome", () => {
    test.each([
      ["ausente", undefined],
      ["nulo", null],
      ["vazio", ""],
      ["só espaços", "    "],
      ["número", 123],
      ["lista", ["x"]],
    ])("nome %s: 400", async (_nome, nome) => {
      await esperar400({ ...corpo, nome }, "Informe o nome do formulário");
    });

    test("pedido sem corpo nenhum: 400 pedindo o nome (não quebra)", async () => {
      const res = criarRes();

      await lancarFormulario({ params: {}, body: undefined } as any, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Informe o nome do formulário" });
    });

    test("nome com 256 caracteres: 400", async () => {
      await esperar400(
        { ...corpo, nome: "a".repeat(256) },
        "O nome do formulário deve ter no máximo 255 caracteres"
      );
    });

    test("nome com 255 caracteres: aceita", async () => {
      bancoOk();
      const res = criarRes();

      await lancarFormulario(criarReq({}, { ...corpo, nome: "a".repeat(255) }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("espaços nas pontas não contam no limite e são tirados antes de gravar", async () => {
      bancoOk();
      const res = criarRes();

      await lancarFormulario(criarReq({}, { ...corpo, nome: `  ${"a".repeat(255)}  ` }), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(conexao.query.mock.calls[2][1][1]).toBe("a".repeat(255));
    });
  });

  describe("validação do período letivo", () => {
    test.each([
      ["ausente", undefined, null],
      ["nulo", null, null],
      ["vazio", "", null],
      ["só espaços", "   ", null],
      ["2027/1", "2027/1", "2027/1"],
      ["2027/2", "2027/2", "2027/2"],
      ["com espaços nas pontas", " 2027/2 ", "2027/2"],
    ])("período %s: aceita e grava %j", async (_nome, periodoLetivo, gravado) => {
      bancoOk();
      const res = criarRes();

      await lancarFormulario(criarReq({}, { ...corpo, periodoLetivo }), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(conexao.query.mock.calls[2][1][2]).toBe(gravado);
    });

    test.each([
      ["semestre 3", "2027/3"],
      ["semestre 0", "2027/0"],
      ["ano com 2 dígitos", "27/1"],
      ["barra trocada por hífen", "2027-1"],
      ["semestre com 2 dígitos", "2027/12"],
      ["ano com 5 dígitos", "12027/1"],
      ["texto antes do período", "ano 2027/1"],
      ["sem semestre", "2027/"],
      ["texto qualquer", "abc"],
      ["número", 2027],
      ["booleano", true],
      ["objeto", {}],
      ["lista", ["2027/1"]],
    ])("período %s: 400", async (_nome, periodoLetivo) => {
      await esperar400({ ...corpo, periodoLetivo }, "Informe o período letivo no formato AAAA/1 ou AAAA/2");
    });

    test("a ordem das validações é nome, depois período, depois datas", async () => {
      await esperar400(
        { nome: "", periodoLetivo: "x", dataInicio: "x", dataFim: "x" },
        "Informe o nome do formulário"
      );
      await esperar400(
        { nome: "ok", periodoLetivo: "x", dataInicio: "x", dataFim: "x" },
        "Informe o período letivo no formato AAAA/1 ou AAAA/2"
      );
      await esperar400(
        { nome: "ok", periodoLetivo: "2027/1", dataInicio: "x", dataFim: "x" },
        "Informe uma data de início válida (AAAA-MM-DD ou AAAA-MM-DDTHH:MM)"
      );
    });
  });

  describe("validação das datas", () => {
    const MSG_INICIO = "Informe uma data de início válida (AAAA-MM-DD ou AAAA-MM-DDTHH:MM)";
    const MSG_FIM = "Informe uma data de término válida (AAAA-MM-DD ou AAAA-MM-DDTHH:MM)";

    const formatosInvalidos: [string, any][] = [
      ["ausente", undefined],
      ["nula", null],
      ["número", 20261215],
      ["objeto", {}],
      ["vazia", ""],
      ["texto qualquer", "amanhã"],
      ["dia inexistente (30/02)", "2027-02-30"],
      ["dia inexistente (31/04)", "2027-04-31"],
      ["29/02 de ano não bissexto", "2027-02-29"],
      ["mês 13", "2027-13-01"],
      ["mês 00", "2027-00-10"],
      ["dia 00", "2027-01-00"],
      ["hora 24", "2027-01-10T24:00"],
      ["hora 25", "2027-01-10T25:00"],
      ["minuto 60", "2027-01-10T10:60"],
      ["hora com 1 dígito", "2027-01-10T9:00"],
      ["minuto com 1 dígito", "2027-01-10T09:5"],
      ["com segundos", "2027-01-10T10:00:00"],
      ["espaço no lugar do T", "2027-01-10 10:00"],
      ["espaço no começo", " 2027-01-10"],
      ["espaço no fim", "2027-01-10 "],
      ["dia e mês com 1 dígito", "2027-1-5"],
      ["só a hora", "T10:00"],
    ];

    test.each(formatosInvalidos)("data de início %s: 400", async (_nome, dataInicio) => {
      await esperar400({ ...corpo, dataInicio }, MSG_INICIO);
    });

    test.each(formatosInvalidos)("data de término %s: 400", async (_nome, dataFim) => {
      await esperar400({ ...corpo, dataFim }, MSG_FIM);
    });

    test("a data de início é conferida antes da de término", async () => {
      await esperar400({ ...corpo, dataInicio: "x", dataFim: "y" }, MSG_INICIO);
    });

    test("29/02 de ano bissexto existe", async () => {
      bancoOk();
      const res = criarRes();

      await lancarFormulario(criarReq({}, { ...corpo, dataFim: "2028-02-29" }), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(conexao.query.mock.calls[2][1][4]).toBe("2028-02-29 23:59:59");
    });

    test("só o dia: o início vale 00:00:00 e o término vale 23:59:59", async () => {
      bancoOk();

      await lancarFormulario(criarReq({}, { ...corpo, dataInicio: "2026-11-28", dataFim: "2026-12-15" }), criarRes());

      const parametros = conexao.query.mock.calls[2][1];
      expect(parametros[3]).toBe("2026-11-28 00:00:00");
      expect(parametros[4]).toBe("2026-12-15 23:59:59");
    });

    test("com hora: usa a hora e os minutos informados, com segundos 00", async () => {
      bancoOk();

      await lancarFormulario(
        criarReq({}, { ...corpo, dataInicio: "2026-11-30T08:15", dataFim: "2026-12-15T18:30" }),
        criarRes()
      );

      const parametros = conexao.query.mock.calls[2][1];
      expect(parametros[3]).toBe("2026-11-30 08:15:00");
      expect(parametros[4]).toBe("2026-12-15 18:30:00");
    });

    test("aceita 00:00 e 23:59 como horas", async () => {
      bancoOk();
      const res = criarRes();

      await lancarFormulario(
        criarReq({}, { ...corpo, dataInicio: "2026-11-30T00:00", dataFim: "2026-12-15T23:59" }),
        res
      );

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("término igual ao início (com hora): 400", async () => {
      await esperar400(
        { ...corpo, dataInicio: "2026-12-01T10:00", dataFim: "2026-12-01T10:00" },
        "A data de término deve ser posterior à data de início"
      );
    });

    test("término um minuto antes do início: 400", async () => {
      await esperar400(
        { ...corpo, dataInicio: "2026-12-01T10:00", dataFim: "2026-12-01T09:59" },
        "A data de término deve ser posterior à data de início"
      );
    });

    test("término um minuto depois do início: aceita", async () => {
      bancoOk();
      const res = criarRes();

      await lancarFormulario(
        criarReq({}, { ...corpo, dataInicio: "2026-12-01T10:00", dataFim: "2026-12-01T10:01" }),
        res
      );

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("início e término no mesmo dia (só o dia): aceita, porque o término vale 23:59:59", async () => {
      bancoOk();
      const res = criarRes();

      await lancarFormulario(criarReq({}, { ...corpo, dataInicio: "2026-12-01", dataFim: "2026-12-01" }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("término antes do início (só o dia): 400", async () => {
      await esperar400(
        { ...corpo, dataInicio: "2026-12-02", dataFim: "2026-12-01" },
        "A data de término deve ser posterior à data de início"
      );
    });

    test("a regra 'posterior ao início' vem antes da regra 'não pode ser anterior a agora'", async () => {
      await esperar400(
        { ...corpo, dataInicio: "2026-11-27T10:00", dataFim: "2026-11-27T09:00" },
        "A data de término deve ser posterior à data de início"
      );
    });

    test("término ontem: 400 (anterior a agora)", async () => {
      await esperar400(
        { ...corpo, dataInicio: "2026-11-01", dataFim: "2026-11-27" },
        "A data de término não pode ser anterior a agora"
      );
    });

    test("término hoje, só o dia: aceita (vale até 23:59:59)", async () => {
      bancoOk();
      const res = criarRes();

      await lancarFormulario(criarReq({}, { ...corpo, dataInicio: "2026-11-28", dataFim: "2026-11-28" }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("término com hora igual a agora (12:00): 400", async () => {
      await esperar400(
        { ...corpo, dataInicio: "2026-11-28T08:00", dataFim: "2026-11-28T12:00" },
        "A data de término não pode ser anterior a agora"
      );
    });

    test("término com hora um minuto antes de agora: 400", async () => {
      await esperar400(
        { ...corpo, dataInicio: "2026-11-28T08:00", dataFim: "2026-11-28T11:59" },
        "A data de término não pode ser anterior a agora"
      );
    });

    test("término com hora um minuto depois de agora: aceita", async () => {
      bancoOk();
      const res = criarRes();

      await lancarFormulario(
        criarReq({}, { ...corpo, dataInicio: "2026-11-28T08:00", dataFim: "2026-11-28T12:01" }),
        res
      );

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("início no passado é permitido (só o término precisa estar no futuro)", async () => {
      bancoOk();
      const res = criarRes();

      await lancarFormulario(criarReq({}, { ...corpo, dataInicio: "2026-11-01" }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("'agora' é o horário de Brasília, não o de Greenwich", async () => {
      // 29/11 01:30 em UTC = 28/11 22:30 em Brasília
      vi.setSystemTime(new Date("2026-11-29T01:30:00Z"));
      bancoOk();
      const res = criarRes();

      await lancarFormulario(
        criarReq({}, { ...corpo, dataInicio: "2026-11-28T08:00", dataFim: "2026-11-28T23:00" }),
        res
      );

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("à meia-noite em Brasília a hora é 00 (e não 24)", async () => {
      // 28/11 03:00 em UTC = 28/11 00:00 em Brasília
      vi.setSystemTime(new Date("2026-11-28T03:00:00Z"));
      bancoOk();
      const res = criarRes();

      await lancarFormulario(
        criarReq({}, { ...corpo, dataInicio: "2026-11-27T08:00", dataFim: "2026-11-28T00:01" }),
        res
      );

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("os segundos de 'agora' contam: às 23:58:59 o término de hoje (só o dia) ainda vale", async () => {
      // 29/11 02:58:59 em UTC = 28/11 23:58:59 em Brasília; o término de hoje vale 23:59:59
      vi.setSystemTime(new Date("2026-11-29T02:58:59Z"));
      bancoOk();
      const res = criarRes();

      await lancarFormulario(criarReq({}, { ...corpo, dataInicio: "2026-11-28", dataFim: "2026-11-28" }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("os segundos de 'agora' contam: às 23:59:59 o término de hoje (só o dia) já é 'agora': 400", async () => {
      vi.setSystemTime(new Date("2026-11-29T02:59:59Z"));
      await esperar400(
        { ...corpo, dataInicio: "2026-11-28", dataFim: "2026-11-28" },
        "A data de término não pode ser anterior a agora"
      );
    });

    test("à meia-noite em Brasília, término às 00:00 é 'agora': 400", async () => {
      vi.setSystemTime(new Date("2026-11-28T03:00:00Z"));
      await esperar400(
        { ...corpo, dataInicio: "2026-11-27T08:00", dataFim: "2026-11-28T00:00" },
        "A data de término não pode ser anterior a agora"
      );
    });
  });

  describe("regras e gravação", () => {
    test("atualiza os status pelo relógio antes de abrir a transação", async () => {
      bancoOk();

      await lancarFormulario(criarReq({}, corpo), criarRes());

      expect(atualizar).toHaveBeenCalledTimes(1);
      expect(atualizar.mock.invocationCallOrder[0]).toBeLessThan(getConnection.mock.invocationCallOrder[0]);
    });

    test("trava o administrador (FOR UPDATE) para dois cliques não lançarem dois formulários", async () => {
      bancoOk();

      await lancarFormulario(criarReq({}, corpo), criarRes());

      const [sql, parametros] = conexao.query.mock.calls[0];
      expect(sql).toContain("FROM administrador");
      expect(sql).toContain("FOR UPDATE");
      expect(parametros).toEqual([ID_ADMIN]);
    });

    test("o estado é consultado com o id do administrador nas três partes", async () => {
      bancoOk();

      await lancarFormulario(criarReq({}, corpo), criarRes());

      const [sql, parametros] = conexao.query.mock.calls[1];
      expect(parametros).toEqual([ID_ADMIN, ID_ADMIN, ID_ADMIN]);
      expect(sql).toContain("status IN ('NAO_INICIADO', 'ABERTO')");
      expect(sql).toContain("FROM dia_letivo");
      expect(sql).toContain("FROM materia");
      expect(sql).toContain("m.ativo = TRUE");
    });

    test("já existe formulário programado ou aberto: 409 e não grava", async () => {
      bancoOk({ tem_ativo: 1, tem_grade: 1, tem_materia: 1 });
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Já existe um formulário programado ou aberto; encerre-o antes de lançar outro",
      });
      expect(conexao.query.mock.calls.some((c: any[]) => c[0].includes("INSERT INTO formulario"))).toBe(false);
    });

    test("formulário ativo é conferido antes da grade e das disciplinas", async () => {
      bancoOk({ tem_ativo: 1, tem_grade: 0, tem_materia: 0 });
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(res.json).toHaveBeenCalledWith({
        error: "Já existe um formulário programado ou aberto; encerre-o antes de lançar outro",
      });
    });

    test.each([
      ["sem dia letivo com bloco", { tem_ativo: 0, tem_grade: 0, tem_materia: 1 }],
      ["sem disciplina ativa", { tem_ativo: 0, tem_grade: 1, tem_materia: 0 }],
      ["sem nenhum dos dois", { tem_ativo: 0, tem_grade: 0, tem_materia: 0 }],
    ])("%s: 409 e não grava", async (_nome, estado) => {
      bancoOk(estado);
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Cadastre os dias letivos, os blocos de aulas e as disciplinas antes de lançar o formulário",
      });
      expect(conexao.query.mock.calls.some((c: any[]) => c[0].includes("INSERT INTO formulario"))).toBe(false);
    });

    test("nos 409, a transação é fechada (commit) e a conexão devolvida", async () => {
      bancoOk({ tem_ativo: 1, tem_grade: 1, tem_materia: 1 });

      await lancarFormulario(criarReq({}, corpo), criarRes());

      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(conexao.rollback).not.toHaveBeenCalled();
      expect(conexao.release).toHaveBeenCalledTimes(1);
    });

    test("nos 409, não busca a lista de formulários", async () => {
      bancoOk({ tem_ativo: 1, tem_grade: 1, tem_materia: 1 });

      await lancarFormulario(criarReq({}, corpo), criarRes());

      expect(query).not.toHaveBeenCalled();
    });

    test("grava o formulário do administrador, com o status decidido pelo MySQL", async () => {
      bancoOk();

      await lancarFormulario(criarReq({}, corpo), criarRes());

      const [sql, parametros] = conexao.query.mock.calls[2];
      expect(sql).toContain("INSERT INTO formulario");
      expect(sql).toContain("IF(? <= NOW(), 'ABERTO', 'NAO_INICIADO')");
      expect(parametros).toEqual([
        ID_ADMIN,
        "Disponibilidade 2027.1",
        "2027/1",
        "2026-11-28 00:00:00",
        "2026-12-15 23:59:59",
        "2026-11-28 00:00:00", // de novo, para o IF decidir o status
      ]);
    });

    test("tudo acontece numa transação: começa, grava, confirma e devolve a conexão", async () => {
      const ordem: string[] = [];
      conexao.beginTransaction.mockImplementation(async () => ordem.push("begin"));
      conexao.commit.mockImplementation(async () => ordem.push("commit"));
      conexao.release.mockImplementation(() => ordem.push("release"));
      conexao.query
        .mockImplementationOnce(async () => (ordem.push("trava"), [[{}]]))
        .mockImplementationOnce(async () => (ordem.push("estado"), [[estadoLivre]]))
        .mockImplementationOnce(async () => (ordem.push("insert"), [{}]));
      query.mockResolvedValueOnce([[linhaFormulario()]]);

      await lancarFormulario(criarReq({}, corpo), criarRes());

      expect(ordem).toEqual(["begin", "trava", "estado", "insert", "commit", "release"]);
    });

    test("formulário que abre agora: 201 'lançado e aberto' com a lista atualizada", async () => {
      bancoOk(estadoLivre, [linhaFormulario({ status: "ABERTO" })]);
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        message: "Formulário lançado e aberto para respostas",
        formularios: [formularioEsperado({ status: "ABERTO" })],
      });
    });

    test("formulário com início futuro: 201 'programado'", async () => {
      bancoOk(estadoLivre, [linhaFormulario({ status: "NAO_INICIADO" })]);
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        message: "Formulário programado",
        formularios: [formularioEsperado({ status: "NAO_INICIADO" })],
      });
    });

    test("a mensagem olha o formulário mais recente (o primeiro da lista)", async () => {
      bancoOk(estadoLivre, [
        linhaFormulario({ id_formulario: 6, status: "NAO_INICIADO" }),
        linhaFormulario({ id_formulario: 5, status: "ABERTO" }),
      ]);
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(res.json.mock.calls[0][0].message).toBe("Formulário programado");
    });
  });

  describe("falhas", () => {
    const MSG_500 = { error: "Erro interno ao lançar o formulário" };

    test("erro ao atualizar os status: 500 e não abre a transação", async () => {
      atualizar.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(MSG_500);
      expect(getConnection).not.toHaveBeenCalled();
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro ao pegar a conexão: 500", async () => {
      getConnection.mockRejectedValueOnce(new Error("sem conexão"));
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(MSG_500);
    });

    test("erro dentro da transação: desfaz (rollback), devolve a conexão e responde 500", async () => {
      conexao.query.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(MSG_500);
    });

    test("erro ao gravar o formulário: desfaz tudo", async () => {
      conexao.query
        .mockResolvedValueOnce([[{}]])
        .mockResolvedValueOnce([[estadoLivre]])
        .mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao confirmar (commit): desfaz, devolve a conexão e responde 500", async () => {
      bancoOk();
      conexao.commit.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao montar a lista depois de confirmar: 500 (o formulário já foi gravado)", async () => {
      conexao.query
        .mockResolvedValueOnce([[{}]])
        .mockResolvedValueOnce([[estadoLivre]])
        .mockResolvedValueOnce([{}]);
      query.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await lancarFormulario(criarReq({}, corpo), res);

      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(MSG_500);
    });
  });
});

// =====================================================================
// 3. editarDatasFormulario (CU-024)
// =====================================================================
describe("editarDatasFormulario", () => {
  const params = { idFormulario: "5" };
  const corpo = { dataInicio: "2026-11-20", dataFim: "2026-12-20" };

  // Banco: acha o formulário, aceita o UPDATE e lista os formulários
  function bancoOk(formulario: any = linhaBusca()) {
    query
      .mockResolvedValueOnce([[formulario]]) // buscarFormularioDoAdmin
      .mockResolvedValueOnce([{}]) // UPDATE
      .mockResolvedValueOnce([[linhaFormulario()]]); // montarFormularios
  }

  describe("validação das datas", () => {
    test.each([
      ["início inválido", { dataInicio: "x", dataFim: "2026-12-20" }, "Informe uma data de início válida (AAAA-MM-DD ou AAAA-MM-DDTHH:MM)"],
      ["término inválido", { dataInicio: "2026-11-20", dataFim: "x" }, "Informe uma data de término válida (AAAA-MM-DD ou AAAA-MM-DDTHH:MM)"],
      ["término antes do início", { dataInicio: "2026-12-20", dataFim: "2026-12-19" }, "A data de término deve ser posterior à data de início"],
      ["término já passado", { dataInicio: "2026-11-01", dataFim: "2026-11-27" }, "A data de término não pode ser anterior a agora"],
    ])("%s: 400 e não consulta o banco", async (_nome, corpoRuim, mensagem) => {
      const res = criarRes();

      await editarDatasFormulario(criarReq(params, corpoRuim), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: mensagem });
      expect(atualizar).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
    });

    test("pedido sem corpo nenhum: 400 (não quebra)", async () => {
      const res = criarRes();

      await editarDatasFormulario({ params, body: undefined } as any, res);

      expect(res.status).toHaveBeenCalledWith(400);
    });

    test("término hoje com hora igual a agora: 400", async () => {
      const res = criarRes();

      await editarDatasFormulario(
        criarReq(params, { dataInicio: "2026-11-20", dataFim: "2026-11-28T12:00" }),
        res
      );

      expect(res.status).toHaveBeenCalledWith(400);
    });
  });

  describe("busca do formulário", () => {
    test("atualiza os status pelo relógio antes de buscar o formulário", async () => {
      bancoOk(linhaBusca({ status: "NAO_INICIADO" }));

      await editarDatasFormulario(criarReq(params, corpo), criarRes());

      expect(atualizar.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[0]);
    });

    test("procura o formulário só entre os do administrador logado", async () => {
      bancoOk(linhaBusca({ status: "NAO_INICIADO" }));

      await editarDatasFormulario(criarReq(params, corpo), criarRes());

      const [sql, parametros] = query.mock.calls[0];
      expect(parametros).toEqual([5, ID_ADMIN]);
      expect(sql).toContain("f.id_admin = ?");
      expect(sql).toContain("f.id_formulario = ?");
    });

    test("formulário que não existe (ou é de outro administrador): 404", async () => {
      query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await editarDatasFormulario(criarReq(params, corpo), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Formulário não encontrado" });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test.each(["abc", "1.5", "NaN"])("id '%s' não é número inteiro: 404 sem consultar o banco", async (idFormulario) => {
      const res = criarRes();

      await editarDatasFormulario(criarReq({ idFormulario }, corpo), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).not.toHaveBeenCalled();
    });
  });

  describe("formulário ainda não iniciado (programado)", () => {
    test("troca início e término e atualiza os status de novo (início de hoje abre na hora)", async () => {
      bancoOk(linhaBusca({ status: "NAO_INICIADO" }));
      const res = criarRes();

      await editarDatasFormulario(
        criarReq(params, { dataInicio: "2026-12-01T08:00", dataFim: "2026-12-20" }),
        res
      );

      const [sql, parametros] = query.mock.calls[1];
      expect(sql).toContain("UPDATE formulario SET data_inicio = ?, data_fim = ?");
      expect(parametros).toEqual(["2026-12-01 08:00:00", "2026-12-20 23:59:59", 5]);
      expect(atualizar).toHaveBeenCalledTimes(2); // antes de buscar e depois de gravar
      expect(atualizar.mock.invocationCallOrder[1]).toBeGreaterThan(query.mock.invocationCallOrder[1]);
      expect(atualizar.mock.invocationCallOrder[1]).toBeLessThan(query.mock.invocationCallOrder[2]);
      expect(res.json).toHaveBeenCalledWith({
        message: "Datas do formulário atualizadas",
        formularios: [formularioEsperado()],
      });
      expect(res.status).not.toHaveBeenCalled();
    });

    test("pode mudar o início para qualquer data", async () => {
      bancoOk(linhaBusca({ status: "NAO_INICIADO", data_inicio: "2026-12-05" }));
      const res = criarRes();

      await editarDatasFormulario(criarReq(params, { dataInicio: "2026-12-10", dataFim: "2026-12-20" }), res);

      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe("formulário já aberto ou encerrado", () => {
    test.each(["ABERTO", "ENCERRADO"])("%s com o mesmo dia de início: muda só o término", async (status) => {
      bancoOk(linhaBusca({ status }));
      const res = criarRes();

      await editarDatasFormulario(criarReq(params, corpo), res);

      const [sql, parametros] = query.mock.calls[1];
      expect(sql).toContain("UPDATE formulario SET data_fim = ?");
      expect(sql).not.toContain("data_inicio");
      expect(parametros).toEqual(["2026-12-20 23:59:59", 5]);
      expect(atualizar).toHaveBeenCalledTimes(1); // não repete a atualização
      expect(res.json).toHaveBeenCalledWith({
        message: "Datas do formulário atualizadas",
        formularios: [formularioEsperado()],
      });
    });

    test("só o dia, com outro dia de início: 409 e não grava", async () => {
      query.mockResolvedValueOnce([[linhaBusca({ status: "ABERTO" })]]);
      const res = criarRes();

      await editarDatasFormulario(criarReq(params, { dataInicio: "2026-11-21", dataFim: "2026-12-20" }), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "O formulário já foi aberto; a data de início não pode mudar",
      });
      expect(query).toHaveBeenCalledTimes(1); // só a busca
    });

    test("só o dia: compara o dia, mesmo que a hora original seja outra", async () => {
      // O formulário abriu às 08:00 do dia 20; o administrador reenvia só o dia 20
      bancoOk(linhaBusca({ status: "ABERTO", data_inicio: "2026-11-20", inicio_minuto: "2026-11-20 08:00" }));
      const res = criarRes();

      await editarDatasFormulario(criarReq(params, { dataInicio: "2026-11-20", dataFim: "2026-12-20" }), res);

      expect(res.status).not.toHaveBeenCalled();
    });

    test("com hora, mesmo minuto de início: muda só o término", async () => {
      bancoOk(linhaBusca({ status: "ABERTO", inicio_minuto: "2026-11-20 08:00" }));
      const res = criarRes();

      await editarDatasFormulario(
        criarReq(params, { dataInicio: "2026-11-20T08:00", dataFim: "2026-12-20T18:00" }),
        res
      );

      expect(res.status).not.toHaveBeenCalled();
      expect(query.mock.calls[1][1]).toEqual(["2026-12-20 18:00:00", 5]);
    });

    test("com hora, um minuto de diferença no início: 409", async () => {
      query.mockResolvedValueOnce([[linhaBusca({ status: "ABERTO", inicio_minuto: "2026-11-20 08:00" })]]);
      const res = criarRes();

      await editarDatasFormulario(
        criarReq(params, { dataInicio: "2026-11-20T08:01", dataFim: "2026-12-20T18:00" }),
        res
      );

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "O formulário já foi aberto; a data de início não pode mudar",
      });
    });

    test("com hora, mesmo dia mas outra hora: 409", async () => {
      query.mockResolvedValueOnce([[linhaBusca({ status: "ABERTO", inicio_minuto: "2026-11-20 08:00" })]]);
      const res = criarRes();

      await editarDatasFormulario(
        criarReq(params, { dataInicio: "2026-11-20T09:00", dataFim: "2026-12-20T18:00" }),
        res
      );

      expect(res.status).toHaveBeenCalledWith(409);
    });
  });

  describe("falhas", () => {
    const MSG_500 = { error: "Erro interno ao editar as datas do formulário" };

    test.each([
      ["ao atualizar os status", 0],
      ["ao buscar o formulário", 1],
      ["ao gravar as datas", 2],
      ["ao montar a lista", 3],
    ])("erro %s: 500 e registra o erro", async (_nome, passoQueFalha) => {
      if (passoQueFalha === 0) {
        atualizar.mockRejectedValueOnce(new Error("falhou"));
      } else {
        const passos = [[[linhaBusca({ status: "NAO_INICIADO" })]], [{}], [[linhaFormulario()]]];
        passos.forEach((retorno, indice) => {
          if (indice + 1 === passoQueFalha) query.mockRejectedValueOnce(new Error("falhou"));
          else query.mockResolvedValueOnce(retorno);
        });
      }
      const res = criarRes();

      await editarDatasFormulario(criarReq(params, corpo), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(MSG_500);
      expect(erroConsole).toHaveBeenCalled();
    });
  });
});

// =====================================================================
// 4. abrirFormulario (CU-023)
// =====================================================================
describe("abrirFormulario", () => {
  const params = { idFormulario: "5" };

  // Banco: acha o formulário, aceita o UPDATE e lista os formulários
  function bancoOk(formulario: any) {
    query
      .mockResolvedValueOnce([[formulario]])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([[linhaFormulario()]]);
  }

  test("atualiza os status pelo relógio antes de buscar o formulário", async () => {
    query.mockResolvedValueOnce([[]]);

    await abrirFormulario(criarReq(params), criarRes());

    expect(atualizar.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[0]);
  });

  test("procura o formulário só entre os do administrador logado", async () => {
    query.mockResolvedValueOnce([[]]);

    await abrirFormulario(criarReq(params), criarRes());

    expect(query.mock.calls[0][1]).toEqual([5, ID_ADMIN]);
  });

  test("formulário que não existe: 404", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await abrirFormulario(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Formulário não encontrado" });
  });

  test("id que não é número inteiro: 404 sem consultar o banco", async () => {
    const res = criarRes();

    await abrirFormulario(criarReq({ idFormulario: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(query).not.toHaveBeenCalled();
  });

  test("já aberto: 409 e não grava", async () => {
    query.mockResolvedValueOnce([[linhaBusca({ status: "ABERTO" })]]);
    const res = criarRes();

    await abrirFormulario(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: "O período de respostas já está em andamento" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  describe("formulário programado", () => {
    test("abre agora: status ABERTO, início = agora e marcado como aberto na mão", async () => {
      bancoOk(linhaBusca({ status: "NAO_INICIADO" }));
      const res = criarRes();

      await abrirFormulario(criarReq(params), res);

      const [sql, parametros] = query.mock.calls[1];
      expect(sql).toContain("status = 'ABERTO'");
      expect(sql).toContain("data_inicio = DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:00')");
      expect(sql).toContain("iniciado_manualmente = TRUE");
      expect(parametros).toEqual([5]);
      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({
        message: "Formulário aberto",
        formularios: [formularioEsperado()],
      });
    });

    test("um programado abre mesmo que não seja o mais recente", async () => {
      bancoOk(linhaBusca({ status: "NAO_INICIADO", mais_recente: 0 }));
      const res = criarRes();

      await abrirFormulario(criarReq(params), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: "Formulário aberto" }));
    });
  });

  describe("formulário encerrado (reabrir)", () => {
    test("só o mais recente pode ser reaberto: 409 e não grava", async () => {
      query.mockResolvedValueOnce([[linhaBusca({ status: "ENCERRADO", mais_recente: 0 })]]);
      const res = criarRes();

      await abrirFormulario(criarReq(params), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({ error: "Apenas o formulário mais recente pode ser reaberto" });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test("término já vencido: 409 pedindo para editar a data antes", async () => {
      query.mockResolvedValueOnce([[linhaBusca({ status: "ENCERRADO", termino_vencido: 1 })]]);
      const res = criarRes();

      await abrirFormulario(criarReq(params), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "A data de término já passou; edite a data antes de reabrir",
      });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test("'mais recente' é conferido antes do término vencido", async () => {
      query.mockResolvedValueOnce([[linhaBusca({ status: "ENCERRADO", mais_recente: 0, termino_vencido: 1 })]]);
      const res = criarRes();

      await abrirFormulario(criarReq(params), res);

      expect(res.json).toHaveBeenCalledWith({ error: "Apenas o formulário mais recente pode ser reaberto" });
    });

    test.each([0, null])("término não vencido (%s): reabre", async (terminoVencido) => {
      bancoOk(linhaBusca({ status: "ENCERRADO", termino_vencido: terminoVencido }));
      const res = criarRes();

      await abrirFormulario(criarReq(params), res);

      const [sql, parametros] = query.mock.calls[1];
      expect(sql).toContain("status = 'ABERTO'");
      expect(sql).toContain("iniciado_manualmente = TRUE");
      expect(sql).toContain("encerrado_manualmente = FALSE");
      expect(parametros).toEqual([5]);
      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({
        message: "Formulário reaberto",
        formularios: [formularioEsperado()],
      });
    });

    test("reabrir não muda a data de início", async () => {
      bancoOk(linhaBusca({ status: "ENCERRADO" }));

      await abrirFormulario(criarReq(params), criarRes());

      expect(query.mock.calls[1][0]).not.toContain("data_inicio");
    });
  });

  describe("falhas", () => {
    test.each([
      ["ao atualizar os status", 0],
      ["ao buscar o formulário", 1],
      ["ao gravar", 2],
      ["ao montar a lista", 3],
    ])("erro %s: 500 e registra o erro", async (_nome, passoQueFalha) => {
      if (passoQueFalha === 0) {
        atualizar.mockRejectedValueOnce(new Error("falhou"));
      } else {
        const passos = [[[linhaBusca({ status: "NAO_INICIADO" })]], [{}], [[linhaFormulario()]]];
        passos.forEach((retorno, indice) => {
          if (indice + 1 === passoQueFalha) query.mockRejectedValueOnce(new Error("falhou"));
          else query.mockResolvedValueOnce(retorno);
        });
      }
      const res = criarRes();

      await abrirFormulario(criarReq(params), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao abrir o formulário" });
      expect(erroConsole).toHaveBeenCalled();
    });
  });
});

// =====================================================================
// 5. encerrarFormulario (CU-025)
// =====================================================================
describe("encerrarFormulario", () => {
  const params = { idFormulario: "5" };

  test("atualiza os status pelo relógio antes de buscar o formulário", async () => {
    query.mockResolvedValueOnce([[]]);

    await encerrarFormulario(criarReq(params), criarRes());

    expect(atualizar.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[0]);
  });

  test("formulário que não existe (ou é de outro administrador): 404", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await encerrarFormulario(criarReq(params), res);

    expect(query.mock.calls[0][1]).toEqual([5, ID_ADMIN]);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Formulário não encontrado" });
  });

  test("id que não é número inteiro: 404 sem consultar o banco", async () => {
    const res = criarRes();

    await encerrarFormulario(criarReq({ idFormulario: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(query).not.toHaveBeenCalled();
  });

  test("já encerrado: 409 e não grava", async () => {
    query.mockResolvedValueOnce([[linhaBusca({ status: "ENCERRADO" })]]);
    const res = criarRes();

    await encerrarFormulario(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: "O formulário já está encerrado" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test("ainda não aberto (programado): 409 e não grava", async () => {
    query.mockResolvedValueOnce([[linhaBusca({ status: "NAO_INICIADO" })]]);
    const res = criarRes();

    await encerrarFormulario(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: "O formulário ainda não foi aberto" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test("aberto: encerra na mão (status ENCERRADO e encerrado_manualmente) e devolve a lista", async () => {
    query
      .mockResolvedValueOnce([[linhaBusca({ status: "ABERTO" })]])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([[linhaFormulario({ status: "ENCERRADO", encerrado_manualmente: 1 })]]);
    const res = criarRes();

    await encerrarFormulario(criarReq(params), res);

    const [sql, parametros] = query.mock.calls[1];
    expect(sql).toContain("status = 'ENCERRADO'");
    expect(sql).toContain("encerrado_manualmente = TRUE");
    expect(parametros).toEqual([5]);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      message: "Formulário encerrado",
      formularios: [formularioEsperado({ status: "ENCERRADO", encerradoManualmente: true })],
    });
  });

  test.each([
    ["ao atualizar os status", 0],
    ["ao buscar o formulário", 1],
    ["ao gravar", 2],
    ["ao montar a lista", 3],
  ])("erro %s: 500 e registra o erro", async (_nome, passoQueFalha) => {
    if (passoQueFalha === 0) {
      atualizar.mockRejectedValueOnce(new Error("falhou"));
    } else {
      const passos = [[[linhaBusca({ status: "ABERTO" })]], [{}], [[linhaFormulario()]]];
      passos.forEach((retorno, indice) => {
        if (indice + 1 === passoQueFalha) query.mockRejectedValueOnce(new Error("falhou"));
        else query.mockResolvedValueOnce(retorno);
      });
    }
    const res = criarRes();

    await encerrarFormulario(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao encerrar o formulário" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// 6. listarProfessoresDoFormulario (CU-027 e CU-028)
// =====================================================================
describe("listarProfessoresDoFormulario", () => {
  const params = { idFormulario: "5" };

  // Linha de professor como o banco devolve
  const linhaProfessor = (id: number, nome: string, status: string | null, envio: string | null = null) => ({
    id_usuario: id,
    nome,
    status_resposta: status,
    data_envio: envio,
  });

  describe("filtro de situação", () => {
    test.each([
      ["texto qualquer", "todos"],
      ["vazio", ""],
      ["nome de propriedade do objeto", "constructor"],
      ["outra propriedade herdada", "toString"],
      ["__proto__", "__proto__"],
      ["com letra maiúscula", "Responderam"],
      ["lista", ["responderam"]],
      ["número", 1],
    ])("%s: 400 e não consulta o banco", async (_nome, situacao) => {
      const res = criarRes();

      await listarProfessoresDoFormulario(criarReq(params, {}, { situacao }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "Filtro de situação inválido; use responderam ou pendentes",
      });
      expect(query).not.toHaveBeenCalled();
    });

    test("responderam: só quem já enviou resposta", async () => {
      query.mockResolvedValueOnce([[linhaBusca()]]).mockResolvedValueOnce([[]]);

      await listarProfessoresDoFormulario(criarReq(params, {}, { situacao: "responderam" }), criarRes());

      expect(query.mock.calls[1][0]).toContain("AND r.id_resposta IS NOT NULL");
    });

    test("pendentes: só quem ainda não enviou resposta", async () => {
      query.mockResolvedValueOnce([[linhaBusca()]]).mockResolvedValueOnce([[]]);

      await listarProfessoresDoFormulario(criarReq(params, {}, { situacao: "pendentes" }), criarRes());

      const sql = query.mock.calls[1][0];
      expect(sql).toContain("AND r.id_resposta IS NULL");
      expect(sql).not.toContain("IS NOT NULL");
    });

    test("sem filtro: lista todos, sem condição de resposta", async () => {
      query.mockResolvedValueOnce([[linhaBusca()]]).mockResolvedValueOnce([[]]);

      await listarProfessoresDoFormulario(criarReq(params), criarRes());

      const sql = query.mock.calls[1][0];
      expect(sql).not.toContain("AND r.id_resposta");
    });
  });

  describe("busca e resposta", () => {
    test("formulário que não existe (ou é de outro administrador): 404", async () => {
      query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await listarProfessoresDoFormulario(criarReq(params), res);

      expect(query.mock.calls[0][1]).toEqual([5, ID_ADMIN]);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Formulário não encontrado" });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test("id que não é número inteiro: 404 sem consultar o banco", async () => {
      const res = criarRes();

      await listarProfessoresDoFormulario(criarReq({ idFormulario: "abc" }), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).not.toHaveBeenCalled();
    });

    test("lista os professores vinculados ao administrador e quem respondeu e foi desvinculado, por nome", async () => {
      query.mockResolvedValueOnce([[linhaBusca()]]).mockResolvedValueOnce([[]]);

      await listarProfessoresDoFormulario(criarReq(params), criarRes());

      const [sql, parametros] = query.mock.calls[1];
      expect(parametros).toEqual([ID_ADMIN, 5, 5]);
      expect(sql).toContain("v.id_admin = ? AND v.ativo = TRUE");
      expect(sql).toContain("UNION");
      expect(sql).toContain("rf.id_formulario = ?");
      expect(sql).toContain("LEFT JOIN resposta_formulario r");
      expect(sql).toContain("ORDER BY u.nome");
    });

    test("devolve cada professor com a situação da resposta", async () => {
      query
        .mockResolvedValueOnce([[linhaBusca()]])
        .mockResolvedValueOnce([
          [
            linhaProfessor(1, "Ana", "ENVIADA", "2026-11-21T09:30:00"),
            linhaProfessor(2, "Bruno", null),
            linhaProfessor(3, "Carla", "LIBERADA_PARA_ALTERACAO", "2026-11-22T10:00:00"),
          ],
        ]);
      const res = criarRes();

      await listarProfessoresDoFormulario(criarReq(params), res);

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({
        idFormulario: 5,
        situacao: "todos",
        professores: [
          { id: 1, nome: "Ana", respondeu: true, dataEnvio: "2026-11-21T09:30:00", statusResposta: "ENVIADA" },
          { id: 2, nome: "Bruno", respondeu: false, dataEnvio: null, statusResposta: null },
          {
            id: 3,
            nome: "Carla",
            respondeu: true,
            dataEnvio: "2026-11-22T10:00:00",
            statusResposta: "LIBERADA_PARA_ALTERACAO",
          },
        ],
      });
    });

    test.each(["responderam", "pendentes"])("devolve o filtro '%s' na resposta", async (situacao) => {
      query.mockResolvedValueOnce([[linhaBusca()]]).mockResolvedValueOnce([[]]);
      const res = criarRes();

      await listarProfessoresDoFormulario(criarReq(params, {}, { situacao }), res);

      expect(res.json).toHaveBeenCalledWith({ idFormulario: 5, situacao, professores: [] });
    });

    test("sem filtro, a situação devolvida é 'todos'", async () => {
      query.mockResolvedValueOnce([[linhaBusca()]]).mockResolvedValueOnce([[]]);
      const res = criarRes();

      await listarProfessoresDoFormulario(criarReq(params), res);

      expect(res.json.mock.calls[0][0].situacao).toBe("todos");
    });

    test("não precisa atualizar os status pelo relógio para listar", async () => {
      query.mockResolvedValueOnce([[linhaBusca()]]).mockResolvedValueOnce([[]]);

      await listarProfessoresDoFormulario(criarReq(params), criarRes());

      expect(atualizar).not.toHaveBeenCalled();
    });
  });

  describe("falhas", () => {
    test.each([
      ["ao buscar o formulário", 0],
      ["ao buscar os professores", 1],
    ])("erro %s: 500 e registra o erro", async (_nome, passoQueFalha) => {
      const passos = [[[linhaBusca()]], [[]]];
      passos.forEach((retorno, indice) => {
        if (indice === passoQueFalha) query.mockRejectedValueOnce(new Error("falhou"));
        else query.mockResolvedValueOnce(retorno);
      });
      const res = criarRes();

      await listarProfessoresDoFormulario(criarReq(params), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao listar os professores do formulário" });
      expect(erroConsole).toHaveBeenCalled();
    });
  });
});