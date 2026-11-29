// ===== Testes de src/controllers/solicitacaoController.ts =====
// Pedidos do professor: alterar a resposta de um formulário e alterar a prévia do horário (CU-053, CU-054)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Banco falso: nenhum teste conversa com o MySQL de verdade
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

import pool from "../src/database/connection";
import {
  solicitarAlteracaoFormulario,
  listarSolicitacoesFormulario,
  solicitarAlteracaoHorario,
  listarSolicitacoesHorario,
} from "../src/controllers/solicitacaoController";

const query = pool.query as any;

const ID_PROFESSOR = 7;

// ---------- Ferramentas: requisição e resposta falsas ----------
function criarReq(params: any = {}, body: any = {}) {
  return { params, body } as any;
}

function criarRes(idProfessor = ID_PROFESSOR) {
  const res: any = { locals: { usuario: { id: idProfessor } } };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// =====================================================================
// 1. solicitarAlteracaoFormulario
// =====================================================================
describe("solicitarAlteracaoFormulario", () => {
  const params = { idFormulario: "5" };
  const corpo = { motivo: "Errei um horário" };

  // Resposta já enviada pelo professor, como o banco devolve
  const respostaEnviada = (status = "ENVIADA") => ({ id_resposta: 30, status });

  // Banco: acha a resposta, não há pedido pendente e o INSERT devolve o id 99
  function bancoOk(status = "ENVIADA") {
    query
      .mockResolvedValueOnce([[respostaEnviada(status)]]) // resposta do professor
      .mockResolvedValueOnce([[]]) // pedidos pendentes
      .mockResolvedValueOnce([{ insertId: 99 }]); // INSERT
  }

  describe("validação do motivo", () => {
    test.each([
      ["ausente", undefined],
      ["nulo", null],
      ["vazio", ""],
      ["só espaços", "   "],
      ["só quebras de linha", "\n\t "],
      ["número", 123],
      ["objeto", { texto: "x" }],
      ["lista", ["x"]],
    ])("motivo %s: 400 e não consulta o banco", async (_nome, motivo) => {
      const res = criarRes();

      await solicitarAlteracaoFormulario(criarReq(params, { motivo }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Descreva o motivo da alteração" });
      expect(query).not.toHaveBeenCalled();
    });

    test("motivo com 501 caracteres: 400 e não consulta o banco", async () => {
      const res = criarRes();

      await solicitarAlteracaoFormulario(criarReq(params, { motivo: "a".repeat(501) }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "O motivo deve ter no máximo 500 caracteres" });
      expect(query).not.toHaveBeenCalled();
    });

    test("motivo com exatamente 500 caracteres: aceita", async () => {
      bancoOk();
      const res = criarRes();

      await solicitarAlteracaoFormulario(criarReq(params, { motivo: "a".repeat(500) }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("motivo com 1 caractere: aceita", async () => {
      bancoOk();
      const res = criarRes();

      await solicitarAlteracaoFormulario(criarReq(params, { motivo: "a" }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe("regras", () => {
    test("procura a resposta do próprio professor, no formulário informado, ainda aberto", async () => {
      bancoOk();

      await solicitarAlteracaoFormulario(criarReq(params, corpo), criarRes());

      const [sql, parametros] = query.mock.calls[0];
      expect(parametros).toEqual([5, ID_PROFESSOR]); // o id do formulário vira número
      expect(sql).toContain("r.id_formulario = ?");
      expect(sql).toContain("r.id_professor = ?");
      expect(sql).toContain("f.status = 'ABERTO'");
      expect(sql).toContain("f.data_fim IS NULL OR f.data_fim > NOW()");
    });

    test("sem resposta enviada (ou prazo encerrado): 404 e não grava nada", async () => {
      query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await solicitarAlteracaoFormulario(criarReq(params, corpo), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({
        error: "Não há resposta enviada para este formulário, ou o prazo já terminou",
      });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test("resposta já liberada para alteração: 409 e não grava nada", async () => {
      query.mockResolvedValueOnce([[respostaEnviada("LIBERADA_PARA_ALTERACAO")]]);
      const res = criarRes();

      await solicitarAlteracaoFormulario(criarReq(params, corpo), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({ error: "Sua resposta já está liberada para alteração" });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test("usa a primeira resposta encontrada para conferir os pedidos pendentes", async () => {
      query
        .mockResolvedValueOnce([[{ id_resposta: 30, status: "ENVIADA" }, { id_resposta: 31, status: "ENVIADA" }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ insertId: 99 }]);

      await solicitarAlteracaoFormulario(criarReq(params, corpo), criarRes());

      expect(query.mock.calls[1][1]).toEqual([30]);
      expect(query.mock.calls[2][1][0]).toBe(30);
    });

    test("confere os pedidos PENDENTES da resposta", async () => {
      bancoOk();

      await solicitarAlteracaoFormulario(criarReq(params, corpo), criarRes());

      const [sql, parametros] = query.mock.calls[1];
      expect(sql).toContain("FROM solicitacao_alteracao_resposta");
      expect(sql).toContain("status = 'PENDENTE'");
      expect(parametros).toEqual([30]);
    });

    test("já existe pedido pendente: 409 e não grava de novo", async () => {
      query
        .mockResolvedValueOnce([[respostaEnviada()]])
        .mockResolvedValueOnce([[{ id_solicitacao: 1 }]]);
      const res = criarRes();

      await solicitarAlteracaoFormulario(criarReq(params, corpo), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Você já tem uma solicitação pendente para este formulário",
      });
      expect(query).toHaveBeenCalledTimes(2); // nenhum INSERT
    });
  });

  describe("gravação", () => {
    test("grava o pedido como PENDENTE, com o motivo sem espaços nas pontas", async () => {
      bancoOk();

      await solicitarAlteracaoFormulario(criarReq(params, { motivo: "  Errei um horário  " }), criarRes());

      const [sql, parametros] = query.mock.calls[2];
      expect(sql).toContain("INSERT INTO solicitacao_alteracao_resposta");
      expect(sql).toContain("'PENDENTE'");
      expect(parametros).toEqual([30, "Errei um horário"]);
    });

    test("responde 201 com a mensagem e o id do pedido", async () => {
      bancoOk();
      const res = criarRes();

      await solicitarAlteracaoFormulario(criarReq(params, corpo), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ message: "Solicitação enviada com sucesso", idSolicitacao: 99 });
    });
  });

  describe("falhas", () => {
    test.each([
      ["ao buscar a resposta", 0],
      ["ao buscar pedidos pendentes", 1],
      ["ao gravar o pedido", 2],
    ])("erro %s: 500 e registra o erro", async (_nome, passoQueFalha) => {
      const passos = [[[respostaEnviada()]], [[]], [{ insertId: 99 }]];
      passos.forEach((retorno, indice) => {
        if (indice === passoQueFalha) query.mockRejectedValueOnce(new Error("falhou"));
        else query.mockResolvedValueOnce(retorno);
      });
      const res = criarRes();

      await solicitarAlteracaoFormulario(criarReq(params, corpo), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao enviar solicitação" });
      expect(erroConsole).toHaveBeenCalled();
    });
  });
});

// =====================================================================
// 2. listarSolicitacoesFormulario
// =====================================================================
describe("listarSolicitacoesFormulario", () => {
  const linha = (id: number, status = "PENDENTE") => ({
    id_solicitacao: id,
    motivo: `motivo ${id}`,
    status,
    data_solicitacao: "2026-11-01T10:00:00.000Z",
    data_analise: null,
    id_formulario: 5,
    nome_formulario: "Disponibilidade 2026.2",
  });

  test("busca só os pedidos do professor logado, do mais novo para o mais antigo", async () => {
    query.mockResolvedValueOnce([[]]);

    await listarSolicitacoesFormulario(criarReq(), criarRes());

    const [sql, parametros] = query.mock.calls[0];
    expect(parametros).toEqual([ID_PROFESSOR]);
    expect(sql).toContain("WHERE r.id_professor = ?");
    expect(sql).toContain("ORDER BY s.data_solicitacao DESC");
  });

  test("devolve cada pedido com os nomes dos campos do front-end", async () => {
    const analisada = { ...linha(2, "APROVADA"), data_analise: "2026-11-02T09:00:00.000Z" };
    query.mockResolvedValueOnce([[linha(1), analisada]]);
    const res = criarRes();

    await listarSolicitacoesFormulario(criarReq(), res);

    expect(res.status).not.toHaveBeenCalled(); // 200 é o padrão
    expect(res.json).toHaveBeenCalledWith({
      solicitacoes: [
        {
          id: 1,
          idFormulario: 5,
          formulario: "Disponibilidade 2026.2",
          motivo: "motivo 1",
          status: "PENDENTE",
          dataSolicitacao: "2026-11-01T10:00:00.000Z",
          dataAnalise: null,
        },
        {
          id: 2,
          idFormulario: 5,
          formulario: "Disponibilidade 2026.2",
          motivo: "motivo 2",
          status: "APROVADA",
          dataSolicitacao: "2026-11-01T10:00:00.000Z",
          dataAnalise: "2026-11-02T09:00:00.000Z",
        },
      ],
    });
  });

  test("mantém a ordem que o banco devolveu", async () => {
    query.mockResolvedValueOnce([[linha(3), linha(1), linha(2)]]);
    const res = criarRes();

    await listarSolicitacoesFormulario(criarReq(), res);

    const { solicitacoes } = res.json.mock.calls[0][0];
    expect(solicitacoes.map((s: any) => s.id)).toEqual([3, 1, 2]);
  });

  test("sem pedidos: lista vazia", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await listarSolicitacoesFormulario(criarReq(), res);

    expect(res.json).toHaveBeenCalledWith({ solicitacoes: [] });
  });

  test("erro no banco: 500 e registra o erro", async () => {
    query.mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await listarSolicitacoesFormulario(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao listar solicitações" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// 3. solicitarAlteracaoHorario (CU-053)
// =====================================================================
describe("solicitarAlteracaoHorario", () => {
  const corpo = { idGeracao: 3, idAula: 12, motivo: "Preciso trocar esta aula" };

  // Banco do caminho feliz: prévia liberada, aula do professor, sem pedido igual pendente, INSERT id 77
  function bancoOk(comAula = true) {
    query.mockResolvedValueOnce([[{ id_geracao: 3 }]]); // prévia
    if (comAula) query.mockResolvedValueOnce([[{ id_aula: 12 }]]); // aula do professor
    query.mockResolvedValueOnce([[]]); // pedidos pendentes
    query.mockResolvedValueOnce([{ insertId: 77 }]); // INSERT
  }

  describe("validação do pedido", () => {
    test.each([
      ["ausente", undefined],
      ["nulo", null],
      ["número", 123],
      ["vazio", ""],
      ["só espaços", "   "],
    ])("motivo %s: 400 e não consulta o banco", async (_nome, motivo) => {
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, { ...corpo, motivo }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Informe o motivo da solicitação" });
      expect(query).not.toHaveBeenCalled();
    });

    test("motivo com 501 caracteres: 400 e não consulta o banco", async () => {
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, { ...corpo, motivo: "a".repeat(501) }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "O motivo pode ter no máximo 500 caracteres" });
      expect(query).not.toHaveBeenCalled();
    });

    test("motivo com exatamente 500 caracteres: aceita", async () => {
      bancoOk();
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, { ...corpo, motivo: "a".repeat(500) }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("espaços nas pontas não contam no limite de 500 caracteres", async () => {
      bancoOk();
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, { ...corpo, motivo: `  ${"a".repeat(500)}  ` }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test.each([
      ["ausente", undefined],
      ["nulo", null],
      ["texto", "3"],
      ["decimal", 3.5],
      ["NaN", NaN],
    ])("idGeracao %s: 400 e não consulta o banco", async (_nome, idGeracao) => {
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, { ...corpo, idGeracao }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Informe o horário (idGeracao) da solicitação" });
      expect(query).not.toHaveBeenCalled();
    });

    test.each([
      ["texto", "12"],
      ["decimal", 1.5],
      ["NaN", NaN],
      ["booleano", true],
    ])("idAula %s: 400 e não consulta o banco", async (_nome, idAula) => {
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, { ...corpo, idAula }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "A aula informada é inválida" });
      expect(query).not.toHaveBeenCalled();
    });

    test("a ordem das validações é motivo, depois idGeracao, depois idAula", async () => {
      const res1 = criarRes();
      await solicitarAlteracaoHorario(criarReq({}, { idGeracao: "x", idAula: "y", motivo: "" }), res1);
      expect(res1.json).toHaveBeenCalledWith({ error: "Informe o motivo da solicitação" });

      const res2 = criarRes();
      await solicitarAlteracaoHorario(criarReq({}, { idGeracao: "x", idAula: "y", motivo: "ok" }), res2);
      expect(res2.json).toHaveBeenCalledWith({ error: "Informe o horário (idGeracao) da solicitação" });

      const res3 = criarRes();
      await solicitarAlteracaoHorario(criarReq({}, { idGeracao: 3, idAula: "y", motivo: "ok" }), res3);
      expect(res3.json).toHaveBeenCalledWith({ error: "A aula informada é inválida" });
    });
  });

  describe("regras", () => {
    test("só vale prévia liberada, de semestre ativo, de administrador ao qual o professor está vinculado", async () => {
      bancoOk();

      await solicitarAlteracaoHorario(criarReq({}, corpo), criarRes());

      const [sql, parametros] = query.mock.calls[0];
      expect(parametros).toEqual([3, ID_PROFESSOR]);
      expect(sql).toContain("g.id_geracao = ?");
      expect(sql).toContain("g.status = 'PREVIA'");
      expect(sql).toContain("s.ativo = 1");
      expect(sql).toContain("s.previas_visiveis = 1");
      expect(sql).toContain("v.id_professor = ?");
      expect(sql).toContain("v.ativo = 1");
    });

    test("prévia não encontrada ou não liberada: 404 e não consulta mais nada", async () => {
      query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Prévia de horário não encontrada ou não liberada" });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test("com aula informada: confere se a aula é do professor, nesta prévia", async () => {
      bancoOk();

      await solicitarAlteracaoHorario(criarReq({}, corpo), criarRes());

      const [sql, parametros] = query.mock.calls[1];
      expect(sql).toContain("FROM aula_alocada");
      expect(sql).toContain("id_aula = ?");
      expect(sql).toContain("id_geracao = ?");
      expect(sql).toContain("id_professor = ?");
      expect(parametros).toEqual([12, 3, ID_PROFESSOR]);
    });

    test("aula que não é do professor nesta prévia: 400 e não grava", async () => {
      query.mockResolvedValueOnce([[{ id_geracao: 3 }]]).mockResolvedValueOnce([[]]);
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "A aula informada não pertence ao seu horário nesta prévia",
      });
      expect(query).toHaveBeenCalledTimes(2);
    });

    test("idAula 0 é um número válido: não é tratado como 'sem aula'", async () => {
      query.mockResolvedValueOnce([[{ id_geracao: 3 }]]).mockResolvedValueOnce([[]]);
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, { ...corpo, idAula: 0 }), res);

      expect(query.mock.calls[1][1]).toEqual([0, 3, ID_PROFESSOR]);
      expect(res.status).toHaveBeenCalledWith(400);
    });

    test.each([
      ["ausente", undefined],
      ["nula", null],
    ])("idAula %s: pedido sobre o horário todo, sem consultar aula", async (_nome, idAula) => {
      bancoOk(false);
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, { ...corpo, idAula }), res);

      expect(query).toHaveBeenCalledTimes(3); // prévia, pendentes, INSERT
      expect(query.mock.calls.some((c: any[]) => c[0].includes("FROM aula_alocada"))).toBe(false);
      expect(query.mock.calls[1][1]).toEqual([ID_PROFESSOR, 3, null]);
      expect(query.mock.calls[2][1]).toEqual([ID_PROFESSOR, 3, null, "Preciso trocar esta aula"]);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("confere se já existe pedido PENDENTE igual (mesma prévia e mesma aula)", async () => {
      bancoOk();

      await solicitarAlteracaoHorario(criarReq({}, corpo), criarRes());

      const [sql, parametros] = query.mock.calls[2];
      expect(sql).toContain("FROM solicitacao_alteracao_horario");
      expect(sql).toContain("id_aula <=> ?"); // compara certo também quando a aula é nula
      expect(sql).toContain("status = 'PENDENTE'");
      expect(sql).toContain("data_leitura IS NULL"); // pedido já lido pelo admin não bloqueia um novo
      expect(parametros).toEqual([ID_PROFESSOR, 3, 12]);
    });

    test("já existe pedido pendente igual: 409 e não grava de novo", async () => {
      query
        .mockResolvedValueOnce([[{ id_geracao: 3 }]])
        .mockResolvedValueOnce([[{ id_aula: 12 }]])
        .mockResolvedValueOnce([[{ id_solicitacao: 1 }]]);
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({ error: "Você já tem uma solicitação pendente igual a esta" });
      expect(query).toHaveBeenCalledTimes(3); // nenhum INSERT
    });
  });

  describe("gravação", () => {
    test("grava o pedido como PENDENTE, com o motivo sem espaços nas pontas", async () => {
      bancoOk();

      await solicitarAlteracaoHorario(criarReq({}, { ...corpo, motivo: "  Preciso trocar  " }), criarRes());

      const [sql, parametros] = query.mock.calls[3];
      expect(sql).toContain("INSERT INTO solicitacao_alteracao_horario");
      expect(sql).toContain("'PENDENTE'");
      expect(parametros).toEqual([ID_PROFESSOR, 3, 12, "Preciso trocar"]);
    });

    test("responde 201 com a mensagem e o id do pedido", async () => {
      bancoOk();
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ message: "Solicitação enviada com sucesso", idSolicitacao: 77 });
    });

    test("usa o id do professor logado, não um id vindo do corpo do pedido", async () => {
      bancoOk();

      await solicitarAlteracaoHorario(criarReq({}, { ...corpo, id: 999, idProfessor: 999 }), criarRes(ID_PROFESSOR));

      query.mock.calls.forEach((c: any[]) => expect(c[1]).not.toContain(999));
    });
  });

  describe("falhas", () => {
    test.each([
      ["ao buscar a prévia", 0],
      ["ao buscar a aula", 1],
      ["ao buscar pedidos pendentes", 2],
      ["ao gravar o pedido", 3],
    ])("erro %s: 500 e registra o erro", async (_nome, passoQueFalha) => {
      const passos = [[[{ id_geracao: 3 }]], [[{ id_aula: 12 }]], [[]], [{ insertId: 77 }]];
      passos.forEach((retorno, indice) => {
        if (indice === passoQueFalha) query.mockRejectedValueOnce(new Error("falhou"));
        else query.mockResolvedValueOnce(retorno);
      });
      const res = criarRes();

      await solicitarAlteracaoHorario(criarReq({}, corpo), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao solicitar alteração do horário" });
      expect(erroConsole).toHaveBeenCalled();
    });
  });
});

// =====================================================================
// 4. listarSolicitacoesHorario (CU-054)
// =====================================================================
describe("listarSolicitacoesHorario", () => {
  // Pedido sobre uma aula específica, como o banco devolve
  const linhaComAula = (id: number, extra: any = {}) => ({
    id_solicitacao: id,
    id_geracao: 3,
    numero_versao: 2,
    semestre: "1º Semestre",
    id_aula: 12,
    materia: "Matemática",
    turma: "A",
    dia_semana: "SEGUNDA",
    numero_aula: 2,
    posicao: "4", // o MySQL devolve a soma como texto
    motivo: "Preciso trocar",
    status: "PENDENTE",
    data_envio: "2026-11-10T08:00:00.000Z",
    ...extra,
  });

  // Pedido sobre o horário todo: o LEFT JOIN deixa os dados da aula nulos
  const linhaSemAula = (id: number) => ({
    id_solicitacao: id,
    id_geracao: 3,
    numero_versao: 2,
    semestre: "1º Semestre",
    id_aula: null,
    materia: null,
    turma: null,
    dia_semana: null,
    numero_aula: null,
    posicao: null,
    motivo: "Quero rever o horário todo",
    status: "APROVADA",
    data_envio: "2026-11-11T08:00:00.000Z",
  });

  test("busca só os pedidos do professor logado, do mais novo para o mais antigo", async () => {
    query.mockResolvedValueOnce([[]]);

    await listarSolicitacoesHorario(criarReq(), criarRes());

    const [sql, parametros] = query.mock.calls[0];
    expect(parametros).toEqual([ID_PROFESSOR]);
    expect(sql).toContain("WHERE sh.id_professor = ?");
    expect(sql).toContain("ORDER BY sh.data_envio DESC");
  });

  test("a aula é buscada com LEFT JOIN, para não perder os pedidos sem aula", async () => {
    query.mockResolvedValueOnce([[]]);

    await listarSolicitacoesHorario(criarReq(), criarRes());

    const sql = query.mock.calls[0][0];
    expect(sql).toContain("LEFT JOIN aula_alocada");
    expect(sql).toContain("LEFT JOIN slot_aula");
    expect(sql).toContain("LEFT JOIN bloco_aula");
  });

  test("pedido com aula: devolve a aula com a posição como número", async () => {
    query.mockResolvedValueOnce([[linhaComAula(1)]]);
    const res = criarRes();

    await listarSolicitacoesHorario(criarReq(), res);

    expect(res.status).not.toHaveBeenCalled(); // 200 é o padrão
    expect(res.json).toHaveBeenCalledWith({
      solicitacoes: [
        {
          id: 1,
          idGeracao: 3,
          versao: 2,
          semestre: "1º Semestre",
          aula: {
            idAula: 12,
            materia: "Matemática",
            turma: "A",
            dia: "SEGUNDA",
            aula: 2,
            posicao: 4,
          },
          motivo: "Preciso trocar",
          status: "PENDENTE",
          dataEnvio: "2026-11-10T08:00:00.000Z",
        },
      ],
    });
    expect(typeof res.json.mock.calls[0][0].solicitacoes[0].aula.posicao).toBe("number");
  });

  test("pedido sem aula (id_aula nulo): aula é null", async () => {
    query.mockResolvedValueOnce([[linhaSemAula(2)]]);
    const res = criarRes();

    await listarSolicitacoesHorario(criarReq(), res);

    expect(res.json).toHaveBeenCalledWith({
      solicitacoes: [
        {
          id: 2,
          idGeracao: 3,
          versao: 2,
          semestre: "1º Semestre",
          aula: null,
          motivo: "Quero rever o horário todo",
          status: "APROVADA",
          dataEnvio: "2026-11-11T08:00:00.000Z",
        },
      ],
    });
  });

  test("busca a leitura e a resposta do admin (RF 9.5)", async () => {
    query.mockResolvedValueOnce([[]]);

    await listarSolicitacoesHorario(criarReq(), criarRes());

    const sql = query.mock.calls[0][0];
    expect(sql).toContain("sh.data_leitura");
    expect(sql).toContain("sh.resposta");
  });

  test("pedido lido: devolve dataLeitura e a resposta do admin; não lido: os dois null", async () => {
    query.mockResolvedValueOnce([[
      linhaComAula(1, { data_leitura: "2026-11-12T10:00:00.000Z", resposta: "Vou ajustar na próxima prévia" }),
      linhaComAula(2, { data_leitura: null, resposta: null }),
    ]]);
    const res = criarRes();

    await listarSolicitacoesHorario(criarReq(), res);

    const [lido, naoLido] = res.json.mock.calls[0][0].solicitacoes;
    expect(lido.dataLeitura).toBe("2026-11-12T10:00:00.000Z");
    expect(lido.resposta).toBe("Vou ajustar na próxima prévia");
    expect(naoLido.dataLeitura).toBeNull();
    expect(naoLido.resposta).toBeNull();
  });

  test("id_aula 0 não é 'sem aula': só o nulo vira aula null", async () => {
    query.mockResolvedValueOnce([[linhaComAula(1, { id_aula: 0 })]]);
    const res = criarRes();

    await listarSolicitacoesHorario(criarReq(), res);

    expect(res.json.mock.calls[0][0].solicitacoes[0].aula).not.toBeNull();
    expect(res.json.mock.calls[0][0].solicitacoes[0].aula.idAula).toBe(0);
  });

  test("mistura de pedidos com e sem aula, na ordem do banco", async () => {
    query.mockResolvedValueOnce([[linhaSemAula(5), linhaComAula(4), linhaComAula(3)]]);
    const res = criarRes();

    await listarSolicitacoesHorario(criarReq(), res);

    const { solicitacoes } = res.json.mock.calls[0][0];
    expect(solicitacoes.map((s: any) => s.id)).toEqual([5, 4, 3]);
    expect(solicitacoes[0].aula).toBeNull();
    expect(solicitacoes[1].aula).not.toBeNull();
  });

  test("sem pedidos: lista vazia", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await listarSolicitacoesHorario(criarReq(), res);

    expect(res.json).toHaveBeenCalledWith({ solicitacoes: [] });
  });

  test("erro no banco: 500 e registra o erro", async () => {
    query.mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await listarSolicitacoesHorario(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao listar solicitações do horário" });
    expect(erroConsole).toHaveBeenCalled();
  });
});