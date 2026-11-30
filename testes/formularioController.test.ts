// ===== Testes de src/controllers/formularioController.ts =====
// Lado do professor: ver os formulários de disponibilidade, enviar a resposta e consultar o que enviou (CU-033 e seguintes)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Peças falsas, criadas antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  // "Conexão" usada na transação que grava a resposta
  conexao: {
    beginTransaction: vi.fn(),
    query: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
    release: vi.fn(),
  },
}));

// Banco falso: nenhum teste conversa com o MySQL de verdade
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn(), getConnection: vi.fn() },
}));

import pool from "../src/database/connection";
import {
  listarFormularios,
  formularioAtual,
  dadosDoFormulario,
  enviarResposta,
  verResposta,
  montarDetalhesResposta,
} from "../src/controllers/formularioController";

const query = pool.query as any;
const getConnection = (pool as any).getConnection as any;
const conexao = falsos.conexao;

const ID_PROFESSOR = 7;
const ID_FORMULARIO = 5;
const ID_ADMIN = 3;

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

// Texto SQL da chamada n do banco, com os espaços normalizados
function sqlDe(chamadas: any, n: number): string {
  return String(chamadas.mock.calls[n][0]).replace(/\s+/g, " ");
}

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  getConnection.mockReset();
  conexao.beginTransaction.mockReset();
  conexao.query.mockReset();
  conexao.commit.mockReset();
  conexao.rollback.mockReset();
  conexao.release.mockReset();
  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// =====================================================================
// 1. listarFormularios (formulários abertos do professor)
// =====================================================================
describe("listarFormularios", () => {
  // Linha como o banco devolve: formulário ainda sem resposta
  const linha = (extra: any = {}) => ({
    id_formulario: 5,
    nome: "Disponibilidade 2027/1",
    data_inicio: "2026-12-01T00:00:00.000Z",
    data_fim: "2026-12-20T23:59:59.000Z",
    id_resposta: null,
    status_resposta: null,
    data_envio: null,
    ...extra,
  });

  test("consulta com o id do professor logado (duas vezes: vínculo e resposta)", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes(42);

    await listarFormularios(criarReq(), res);

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([42, 42]);
  });

  test("a consulta só traz formulários ABERTOS, de vínculo ativo e dentro do prazo", async () => {
    query.mockResolvedValueOnce([[]]);

    await listarFormularios(criarReq(), criarRes());

    const sql = sqlDe(query, 0);
    expect(sql).toContain("FROM formulario f");
    expect(sql).toContain("vinculo_professor_admin");
    expect(sql).toContain("v.ativo = TRUE");
    expect(sql).toContain("f.status = 'ABERTO'");
    expect(sql).toContain("f.data_fim IS NULL OR f.data_fim > NOW()");
    expect(sql).toContain("LEFT JOIN resposta_formulario r");
    expect(sql).toContain("r.id_professor = ?");
  });

  test("sem formulários: devolve lista vazia, com status 200 padrão", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await listarFormularios(criarReq(), res);

    expect(res.json).toHaveBeenCalledWith({ formularios: [] });
    expect(res.status).not.toHaveBeenCalled();
  });

  test("formulário ainda sem resposta: respondido=false e podeResponder=true", async () => {
    query.mockResolvedValueOnce([[linha()]]);
    const res = criarRes();

    await listarFormularios(criarReq(), res);

    expect(res.json).toHaveBeenCalledWith({
      formularios: [
        {
          id: 5,
          nome: "Disponibilidade 2027/1",
          dataInicio: "2026-12-01T00:00:00.000Z",
          dataFim: "2026-12-20T23:59:59.000Z",
          respondido: false,
          podeResponder: true,
          dataEnvio: null,
        },
      ],
    });
  });

  test("resposta ENVIADA: respondido=true e podeResponder=false (RF 2.12)", async () => {
    query.mockResolvedValueOnce([
      [linha({ id_resposta: 30, status_resposta: "ENVIADA", data_envio: "2026-12-02T10:00:00.000Z" })],
    ]);
    const res = criarRes();

    await listarFormularios(criarReq(), res);

    const [item] = res.json.mock.calls[0][0].formularios;
    expect(item.respondido).toBe(true);
    expect(item.podeResponder).toBe(false);
    expect(item.dataEnvio).toBe("2026-12-02T10:00:00.000Z");
  });

  test("resposta LIBERADA_PARA_ALTERACAO: respondido=true, mas podeResponder=true", async () => {
    query.mockResolvedValueOnce([
      [linha({ id_resposta: 30, status_resposta: "LIBERADA_PARA_ALTERACAO", data_envio: "2026-12-02T10:00:00.000Z" })],
    ]);
    const res = criarRes();

    await listarFormularios(criarReq(), res);

    const [item] = res.json.mock.calls[0][0].formularios;
    expect(item.respondido).toBe(true);
    expect(item.podeResponder).toBe(true);
  });

  test("id_resposta igual a 0 não conta como 'sem resposta' (só null conta)", async () => {
    query.mockResolvedValueOnce([[linha({ id_resposta: 0, status_resposta: "ENVIADA" })]]);
    const res = criarRes();

    await listarFormularios(criarReq(), res);

    const [item] = res.json.mock.calls[0][0].formularios;
    expect(item.respondido).toBe(true);
    expect(item.podeResponder).toBe(false);
  });

  test("vários formulários: mantém a ordem e mapeia cada um", async () => {
    query.mockResolvedValueOnce([
      [
        linha({ id_formulario: 1, nome: "A" }),
        linha({ id_formulario: 2, nome: "B", id_resposta: 9, status_resposta: "ENVIADA" }),
      ],
    ]);
    const res = criarRes();

    await listarFormularios(criarReq(), res);

    const { formularios } = res.json.mock.calls[0][0];
    expect(formularios.map((f: any) => [f.id, f.nome, f.respondido])).toEqual([
      [1, "A", false],
      [2, "B", true],
    ]);
  });

  test("data_fim nula (sem prazo) é repassada como null", async () => {
    query.mockResolvedValueOnce([[linha({ data_fim: null })]]);
    const res = criarRes();

    await listarFormularios(criarReq(), res);

    expect(res.json.mock.calls[0][0].formularios[0].dataFim).toBeNull();
  });

  test("erro no banco: 500 e registra no console", async () => {
    const falha = new Error("banco caiu");
    query.mockRejectedValueOnce(falha);
    const res = criarRes();

    await listarFormularios(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao listar formulários" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao listar formulários:", falha);
  });
});

// =====================================================================
// 2. formularioAtual (CU-033, RF 2.1)
// =====================================================================
describe("formularioAtual", () => {
  const linha = (extra: any = {}) => ({
    id_formulario: 5,
    nome: "Disponibilidade 2027/1",
    periodo_letivo: "2027/1",
    status: "ABERTO",
    data_inicio: "2026-12-01T00:00:00.000Z",
    data_fim: "2026-12-20T23:59:59.000Z",
    id_resposta: null,
    status_resposta: null,
    data_envio: null,
    ...extra,
  });

  test("consulta com o id do professor logado e pega só o formulário mais recente", async () => {
    query.mockResolvedValueOnce([[]]);

    await formularioAtual(criarReq(), criarRes(42));

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([42, 42]);
    const sql = sqlDe(query, 0);
    expect(sql).toContain("v.ativo = TRUE");
    expect(sql).toContain("ORDER BY f.id_formulario DESC");
    expect(sql).toContain("LIMIT 1");
  });

  test("não filtra por status nem por prazo (mostra NAO_INICIADO e ENCERRADO também)", async () => {
    query.mockResolvedValueOnce([[]]);

    await formularioAtual(criarReq(), criarRes());

    const sql = sqlDe(query, 0);
    expect(sql).not.toMatch(/f\.status\s*=/);
    expect(sql).not.toContain("NOW()");
  });

  test("sem nenhum formulário: devolve { formulario: null }", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await formularioAtual(criarReq(), res);

    expect(res.json).toHaveBeenCalledWith({ formulario: null });
    expect(res.status).not.toHaveBeenCalled();
  });

  test("formulário sem resposta: respondido=false e statusResposta nulo", async () => {
    query.mockResolvedValueOnce([[linha()]]);
    const res = criarRes();

    await formularioAtual(criarReq(), res);

    expect(res.json).toHaveBeenCalledWith({
      formulario: {
        id: 5,
        nome: "Disponibilidade 2027/1",
        periodoLetivo: "2027/1",
        status: "ABERTO",
        dataInicio: "2026-12-01T00:00:00.000Z",
        dataFim: "2026-12-20T23:59:59.000Z",
        respondido: false,
        statusResposta: null,
        dataEnvio: null,
      },
    });
  });

  test("formulário respondido: respondido=true, com statusResposta e dataEnvio", async () => {
    query.mockResolvedValueOnce([
      [linha({ id_resposta: 30, status_resposta: "ENVIADA", data_envio: "2026-12-02T10:00:00.000Z" })],
    ]);
    const res = criarRes();

    await formularioAtual(criarReq(), res);

    const { formulario } = res.json.mock.calls[0][0];
    expect(formulario.respondido).toBe(true);
    expect(formulario.statusResposta).toBe("ENVIADA");
    expect(formulario.dataEnvio).toBe("2026-12-02T10:00:00.000Z");
  });

  test("id_resposta igual a 0 ainda conta como respondido (só null não conta)", async () => {
    query.mockResolvedValueOnce([[linha({ id_resposta: 0, status_resposta: "ENVIADA" })]]);
    const res = criarRes();

    await formularioAtual(criarReq(), res);

    expect(res.json.mock.calls[0][0].formulario.respondido).toBe(true);
  });

  test.each(["NAO_INICIADO", "ABERTO", "ENCERRADO"])("repassa o status %s do formulário", async (status) => {
    query.mockResolvedValueOnce([[linha({ status })]]);
    const res = criarRes();

    await formularioAtual(criarReq(), res);

    expect(res.json.mock.calls[0][0].formulario.status).toBe(status);
  });

  test("se o banco devolver mais de uma linha, usa só a primeira", async () => {
    query.mockResolvedValueOnce([[linha({ id_formulario: 9, nome: "Primeiro" }), linha({ id_formulario: 8, nome: "Segundo" })]]);
    const res = criarRes();

    await formularioAtual(criarReq(), res);

    expect(res.json.mock.calls[0][0].formulario.id).toBe(9);
    expect(res.json.mock.calls[0][0].formulario.nome).toBe("Primeiro");
  });

  test("erro no banco: 500 e registra no console", async () => {
    const falha = new Error("banco caiu");
    query.mockRejectedValueOnce(falha);
    const res = criarRes();

    await formularioAtual(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao buscar o formulário atual" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao buscar o formulário atual:", falha);
  });
});

// =====================================================================
// 3. dadosDoFormulario (dias, aulas e matérias para montar a tela)
// =====================================================================
describe("dadosDoFormulario", () => {
  const params = { idFormulario: "5" };

  // Formulário do administrador com quem o professor tem vínculo (qualquer status)
  const vinculado = (extra: any = {}) => ({
    id_formulario: 5,
    nome: "Disponibilidade 2027/1",
    status: "ABERTO",
    data_inicio: "2026-12-01T00:00:00.000Z",
    data_fim: "2026-12-20T23:59:59.000Z",
    id_admin: ID_ADMIN,
    ...extra,
  });

  const DIAS = [
    { id_dia_letivo: 1, dia_semana: "SEGUNDA", turno: "MANHA" },
    { id_dia_letivo: 2, dia_semana: "TERCA", turno: "TARDE" },
  ];

  const SLOTS = [
    { id_slot: 10, numero_aula: 1, hora_inicio: "07:30", hora_fim: "08:20", turno: "MANHA", ordem_bloco: 1, posicao: "1" },
    { id_slot: 11, numero_aula: 2, hora_inicio: "08:20", hora_fim: "09:10", turno: "MANHA", ordem_bloco: 1, posicao: "2" },
    { id_slot: 12, numero_aula: 1, hora_inicio: "09:30", hora_fim: "10:20", turno: "MANHA", ordem_bloco: 2, posicao: "3" },
  ];

  const MATERIAS = [
    {
      id_materia: 100,
      nome: "Algoritmos",
      qtd_aulas_semana: 4,
      qtd_professores: 2,
      id_semestre: 20,
      semestre: "1º semestre",
      numero_semestre: "1",
    },
    {
      id_materia: 101,
      nome: "Banco de Dados",
      qtd_aulas_semana: 2,
      qtd_professores: 1,
      id_semestre: 21,
      semestre: "2º semestre",
      numero_semestre: "2",
    },
  ];

  function bancoOk(formulario: any = vinculado(), dias: any[] = DIAS, slots: any[] = SLOTS, materias: any[] = MATERIAS) {
    query
      .mockResolvedValueOnce([[formulario]])
      .mockResolvedValueOnce([dias])
      .mockResolvedValueOnce([slots])
      .mockResolvedValueOnce([materias]);
  }

  test("confere o vínculo com o professor logado e o id do formulário (convertido em número)", async () => {
    bancoOk();

    await dadosDoFormulario(criarReq(params), criarRes(42));

    expect(query.mock.calls[0][1]).toEqual([42, 5]);
  });

  test("a verificação do vínculo não exige formulário aberto (dá para ver a resposta depois do prazo)", async () => {
    bancoOk();

    await dadosDoFormulario(criarReq(params), criarRes());

    const sql = sqlDe(query, 0);
    expect(sql).toContain("vinculo_professor_admin");
    expect(sql).toContain("v.ativo = TRUE");
    expect(sql).toContain("WHERE f.id_formulario = ?");
    expect(sql).not.toMatch(/f\.status\s*=/);
    expect(sql).not.toContain("NOW()");
  });

  test("formulário sem vínculo (ou inexistente): 404 e nenhuma outra consulta", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await dadosDoFormulario(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Formulário indisponível" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test("busca dias, aulas e matérias do administrador dono do formulário", async () => {
    bancoOk(vinculado({ id_admin: 77 }));

    await dadosDoFormulario(criarReq(params), criarRes());

    expect(query).toHaveBeenCalledTimes(4);
    expect(query.mock.calls[1][1]).toEqual([77]);
    expect(query.mock.calls[2][1]).toEqual([77]);
    // Matérias (merge com a branch do Prolog, RN-15/RN-36): id_admin e o semestre do formulário,
    // duas vezes; formulário sem semestre (o de hoje) = todos os semestres ativos do administrador
    expect(query.mock.calls[3][1]).toEqual([77, undefined, undefined]);
    expect(sqlDe(query, 1)).toContain("FROM dia_letivo");
    expect(sqlDe(query, 2)).toContain("FROM slot_aula s");
    expect(sqlDe(query, 3)).toContain("FROM materia m");
  });

  test("só traz matérias ativas, de todos os semestres do administrador", async () => {
    bancoOk();

    await dadosDoFormulario(criarReq(params), criarRes());

    const sql = sqlDe(query, 3);
    expect(sql).toContain("s.id_admin = ?");
    expect(sql).toContain("m.ativo = TRUE");
    // Merge com a branch do Prolog (RN-15/RN-36): só semestres ativos; o formulário sem semestre
    // (o de hoje) passa pelo "? IS NULL" e alcança todos os semestres do administrador
    expect(sql).toContain("s.ativo = TRUE");
    expect(sql).toContain("? IS NULL OR m.id_semestre = ?");
    expect(query.mock.calls[3][1].slice(1)).toEqual([undefined, undefined]);
  });

  test("monta a resposta completa: formulário, dias, aulas e matérias", async () => {
    bancoOk();
    const res = criarRes();

    await dadosDoFormulario(criarReq(params), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      formulario: {
        id: 5,
        nome: "Disponibilidade 2027/1",
        status: "ABERTO",
        dataInicio: "2026-12-01T00:00:00.000Z",
        dataFim: "2026-12-20T23:59:59.000Z",
      },
      dias: [
        { id: 1, diaSemana: "SEGUNDA", turno: "MANHA" },
        { id: 2, diaSemana: "TERCA", turno: "TARDE" },
      ],
      slots: [
        { id: 10, turno: "MANHA", bloco: 1, aula: 1, posicao: 1, inicio: "07:30", fim: "08:20" },
        { id: 11, turno: "MANHA", bloco: 1, aula: 2, posicao: 2, inicio: "08:20", fim: "09:10" },
        { id: 12, turno: "MANHA", bloco: 2, aula: 1, posicao: 3, inicio: "09:30", fim: "10:20" },
      ],
      materias: [
        {
          id: 100,
          nome: "Algoritmos",
          aulasPorSemana: 4,
          qtdProfessores: 2,
          idSemestre: 20,
          semestre: "1º semestre",
          numeroSemestre: 1,
        },
        {
          id: 101,
          nome: "Banco de Dados",
          aulasPorSemana: 2,
          qtdProfessores: 1,
          idSemestre: 21,
          semestre: "2º semestre",
          numeroSemestre: 2,
        },
      ],
    });
  });

  test("posicao e numeroSemestre viram número (o MySQL devolve texto nessas contas)", async () => {
    bancoOk();
    const res = criarRes();

    await dadosDoFormulario(criarReq(params), res);

    const corpo = res.json.mock.calls[0][0];
    expect(corpo.slots.every((s: any) => typeof s.posicao === "number")).toBe(true);
    expect(corpo.materias.every((m: any) => typeof m.numeroSemestre === "number")).toBe(true);
  });

  test("formulário ENCERRADO ainda devolve os dados (leitura da resposta, RF 2.14)", async () => {
    bancoOk(vinculado({ status: "ENCERRADO" }));
    const res = criarRes();

    await dadosDoFormulario(criarReq(params), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].formulario.status).toBe("ENCERRADO");
  });

  test("administrador sem dias, aulas ou matérias: listas vazias", async () => {
    bancoOk(vinculado(), [], [], []);
    const res = criarRes();

    await dadosDoFormulario(criarReq(params), res);

    const corpo = res.json.mock.calls[0][0];
    expect(corpo.dias).toEqual([]);
    expect(corpo.slots).toEqual([]);
    expect(corpo.materias).toEqual([]);
  });

  test.each([
    ["a verificação do vínculo", 0],
    ["a consulta dos dias", 1],
    ["a consulta das aulas", 2],
    ["a consulta das matérias", 3],
  ])("erro em %s: 500 e registra no console", async (_nome, posicaoDaFalha) => {
    const falha = new Error("banco caiu");
    const respostas = [[[vinculado()]], [DIAS], [SLOTS], [MATERIAS]];
    respostas.forEach((resposta, i) => {
      if (i === posicaoDaFalha) query.mockRejectedValueOnce(falha);
      else query.mockResolvedValueOnce(resposta);
    });
    const res = criarRes();

    await dadosDoFormulario(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao buscar dados do formulário" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao buscar dados do formulário:", falha);
  });
});

// =====================================================================
// 4. enviarResposta (CU-034: o professor envia a disponibilidade)
// =====================================================================
describe("enviarResposta", () => {
  const params = { idFormulario: "5" };

  // ---------- Dados do banco falso ----------
  const FORMULARIO_ACESSIVEL = { id_formulario: 5, nome: "Disponibilidade 2027/1", data_fim: null, id_admin: ID_ADMIN, id_semestre: null };
  const DIAS = [
    { id_dia_letivo: 1, turno: "MANHA" },
    { id_dia_letivo: 2, turno: "TARDE" },
  ];
  const SLOTS = [
    { id_slot: 10, turno: "MANHA" },
    { id_slot: 11, turno: "MANHA" },
    { id_slot: 20, turno: "TARDE" },
  ];
  const MATERIAS = [{ id_materia: 100 }, { id_materia: 101 }];

  // Corpo válido; "extra" troca campos para os testes de erro
  function corpoValido(extra: any = {}) {
    return {
      disponibilidades: [
        { idDiaLetivo: 1, idSlot: 10, disponivel: true },
        { idDiaLetivo: 1, idSlot: 11, disponivel: false },
      ],
      preferenciasTurno: [
        { idDiaLetivo: 1, nota: 5 },
        { idDiaLetivo: 2, nota: 3 },
      ],
      interesses: [
        { idMateria: 100, nota: 4 },
        { idMateria: 101, nota: 1 },
      ],
      ...extra,
    };
  }

  // Banco: formulário acessível, resposta existente (ou não) e as listas de ids válidos
  function bancoAteATransacao(respostaExistente: any = null) {
    query
      .mockResolvedValueOnce([[FORMULARIO_ACESSIVEL]])
      .mockResolvedValueOnce([respostaExistente ? [respostaExistente] : []])
      .mockResolvedValueOnce([DIAS])
      .mockResolvedValueOnce([SLOTS])
      .mockResolvedValueOnce([MATERIAS]);
  }

  // Conexão da transação: tudo certo, e o INSERT da resposta devolve o id informado
  function conexaoOk(idInserido = 55) {
    getConnection.mockResolvedValue(conexao);
    conexao.query.mockResolvedValue([{ insertId: idInserido }]);
  }

  // Faz a consulta de número "n" da transação falhar
  function conexaoFalhaNaConsulta(n: number, falha: Error) {
    getConnection.mockResolvedValue(conexao);
    let chamada = 0;
    conexao.query.mockImplementation(async () => {
      if (chamada++ === n) throw falha;
      return [{ insertId: 55 }];
    });
  }

  async function enviar(body: any, res = criarRes()) {
    await enviarResposta(criarReq(params, body), res);
    return res;
  }

  // -------------------------------------------------------------------
  // 4.1 Validação do corpo (acontece antes de qualquer consulta)
  // -------------------------------------------------------------------
  describe("validação do corpo", () => {
    const campos = [
      ["disponibilidades", "Informe sua disponibilidade"],
      ["preferenciasTurno", "Informe a prioridade dos turnos"],
      ["interesses", "Selecione pelo menos uma matéria"],
    ] as const;

    describe.each(campos)("campo %s", (campo, mensagem) => {
      test.each([
        ["ausente", undefined],
        ["nulo", null],
        ["texto", "abc"],
        ["número", 5],
        ["objeto", {}],
        ["lista vazia", []],
      ])("%s: 400", async (_nome, valor) => {
        const res = await enviar(corpoValido({ [campo]: valor }));

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: mensagem });
        expect(query).not.toHaveBeenCalled();
        expect(getConnection).not.toHaveBeenCalled();
      });
    });

    test("tudo vazio: a primeira mensagem é a da disponibilidade", async () => {
      const res = await enviar({ disponibilidades: [], preferenciasTurno: [], interesses: [] });

      expect(res.json).toHaveBeenCalledWith({ error: "Informe sua disponibilidade" });
    });

    test("disponibilidade ok, turnos e matérias vazios: a mensagem é a dos turnos", async () => {
      const res = await enviar(corpoValido({ preferenciasTurno: [], interesses: [] }));

      expect(res.json).toHaveBeenCalledWith({ error: "Informe a prioridade dos turnos" });
    });

    test("lista de turnos ok e matérias vazias, mesmo com nota de turno inválida: a mensagem é a das matérias", async () => {
      const res = await enviar(
        corpoValido({ preferenciasTurno: [{ idDiaLetivo: 1, nota: 9 }], interesses: [] })
      );

      expect(res.json).toHaveBeenCalledWith({ error: "Selecione pelo menos uma matéria" });
    });

    // Valores que não são nota de 1 a 5
    const notasInvalidas: [string, any][] = [
      ["zero", 0],
      ["seis", 6],
      ["negativa", -1],
      ["decimal", 1.5],
      ["texto", "3"],
      ["nula", null],
      ["ausente", undefined],
      ["NaN", NaN],
      ["infinito", Infinity],
      ["booleana", true],
    ];

    describe("nota dos turnos", () => {
      test.each(notasInvalidas)("nota %s: 400", async (_nome, nota) => {
        const res = await enviar(corpoValido({ preferenciasTurno: [{ idDiaLetivo: 1, nota }] }));

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: "As notas dos turnos devem ser de 1 a 5" });
        expect(query).not.toHaveBeenCalled();
      });

      test("basta o segundo item ter nota inválida", async () => {
        const res = await enviar(
          corpoValido({
            preferenciasTurno: [
              { idDiaLetivo: 1, nota: 5 },
              { idDiaLetivo: 2, nota: 6 },
            ],
          })
        );

        expect(res.json).toHaveBeenCalledWith({ error: "As notas dos turnos devem ser de 1 a 5" });
      });

      test.each([1, 2, 3, 4, 5])("nota %i é aceita (passa para a consulta do formulário)", async (nota) => {
        query.mockResolvedValueOnce([[]]); // formulário indisponível: prova que a validação passou
        const res = await enviar(corpoValido({ preferenciasTurno: [{ idDiaLetivo: 1, nota }] }));

        expect(res.status).toHaveBeenCalledWith(404);
        expect(query).toHaveBeenCalledTimes(1);
      });
    });

    describe("nota das matérias", () => {
      test.each(notasInvalidas)("nota %s: 400", async (_nome, nota) => {
        const res = await enviar(corpoValido({ interesses: [{ idMateria: 100, nota }] }));

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: "As notas das matérias devem ser de 1 a 5" });
        expect(query).not.toHaveBeenCalled();
      });

      test("basta o segundo item ter nota inválida", async () => {
        const res = await enviar(
          corpoValido({
            interesses: [
              { idMateria: 100, nota: 5 },
              { idMateria: 101, nota: 0 },
            ],
          })
        );

        expect(res.json).toHaveBeenCalledWith({ error: "As notas das matérias devem ser de 1 a 5" });
      });

      test.each([1, 2, 3, 4, 5])("nota %i é aceita (passa para a consulta do formulário)", async (nota) => {
        query.mockResolvedValueOnce([[]]);
        const res = await enviar(corpoValido({ interesses: [{ idMateria: 100, nota }] }));

        expect(res.status).toHaveBeenCalledWith(404);
        expect(query).toHaveBeenCalledTimes(1);
      });
    });

    describe("campo disponivel", () => {
      test.each([
        ["número 1", 1],
        ["número 0", 0],
        ["texto 'true'", "true"],
        ["nulo", null],
        ["ausente", undefined],
      ])("%s no lugar de true/false: 400", async (_nome, disponivel) => {
        const res = await enviar(
          corpoValido({ disponibilidades: [{ idDiaLetivo: 1, idSlot: 10, disponivel }] })
        );

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: "Disponibilidade inválida" });
        expect(query).not.toHaveBeenCalled();
      });

      test("basta o segundo item ter disponivel inválido", async () => {
        const res = await enviar(
          corpoValido({
            disponibilidades: [
              { idDiaLetivo: 1, idSlot: 10, disponivel: true },
              { idDiaLetivo: 1, idSlot: 11, disponivel: "sim" },
            ],
          })
        );

        expect(res.json).toHaveBeenCalledWith({ error: "Disponibilidade inválida" });
      });

      test("true e false são aceitos (passa para a consulta do formulário)", async () => {
        query.mockResolvedValueOnce([[]]);
        const res = await enviar(
          corpoValido({
            disponibilidades: [
              { idDiaLetivo: 1, idSlot: 10, disponivel: true },
              { idDiaLetivo: 1, idSlot: 11, disponivel: false },
            ],
          })
        );

        expect(res.status).toHaveBeenCalledWith(404);
      });
    });

    describe("ordem das validações", () => {
      test("nota de turno inválida e nota de matéria inválida: vale a mensagem dos turnos", async () => {
        const res = await enviar(
          corpoValido({
            preferenciasTurno: [{ idDiaLetivo: 1, nota: 0 }],
            interesses: [{ idMateria: 100, nota: 0 }],
          })
        );

        expect(res.json).toHaveBeenCalledWith({ error: "As notas dos turnos devem ser de 1 a 5" });
      });

      test("nota de matéria inválida e disponivel inválido: vale a mensagem das matérias", async () => {
        const res = await enviar(
          corpoValido({
            disponibilidades: [{ idDiaLetivo: 1, idSlot: 10, disponivel: "sim" }],
            interesses: [{ idMateria: 100, nota: 0 }],
          })
        );

        expect(res.json).toHaveBeenCalledWith({ error: "As notas das matérias devem ser de 1 a 5" });
      });

      test("nota de turno inválida e disponivel inválido: vale a mensagem dos turnos", async () => {
        const res = await enviar(
          corpoValido({
            disponibilidades: [{ idDiaLetivo: 1, idSlot: 10, disponivel: "sim" }],
            preferenciasTurno: [{ idDiaLetivo: 1, nota: 7 }],
          })
        );

        expect(res.json).toHaveBeenCalledWith({ error: "As notas dos turnos devem ser de 1 a 5" });
      });
    });
  });

  // -------------------------------------------------------------------
  // 4.2 Acesso ao formulário e resposta já existente
  // -------------------------------------------------------------------
  describe("acesso ao formulário", () => {
    test("confere o vínculo e o formulário aberto com o professor logado e o id numérico", async () => {
      query.mockResolvedValueOnce([[]]);

      await enviarResposta(criarReq(params, corpoValido()), criarRes(42));

      expect(query.mock.calls[0][1]).toEqual([42, 5]);
      const sql = sqlDe(query, 0);
      expect(sql).toContain("vinculo_professor_admin");
      expect(sql).toContain("v.ativo = TRUE");
      expect(sql).toContain("f.status = 'ABERTO'");
      expect(sql).toContain("f.data_fim IS NULL OR f.data_fim > NOW()");
    });

    test("formulário fechado, vencido ou sem vínculo: 404 e nada mais é consultado", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await enviar(corpoValido());

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Formulário indisponível" });
      expect(query).toHaveBeenCalledTimes(1);
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("procura a resposta existente por formulário e professor", async () => {
      bancoAteATransacao();
      conexaoOk();

      await enviarResposta(criarReq(params, corpoValido()), criarRes(42));

      expect(query.mock.calls[1][1]).toEqual([5, 42]);
      expect(sqlDe(query, 1)).toContain("FROM resposta_formulario");
    });

    test("já respondeu e não foi liberado: 409 e nada é gravado", async () => {
      bancoAteATransacao({ id_resposta: 30, status: "ENVIADA" });

      const res = await enviar(corpoValido());

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Você já respondeu este formulário. Para alterar, envie uma solicitação.",
      });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("o 409 vem antes da checagem dos ids (nem consulta dias, aulas e matérias)", async () => {
      query
        .mockResolvedValueOnce([[FORMULARIO_ACESSIVEL]])
        .mockResolvedValueOnce([[{ id_resposta: 30, status: "ENVIADA" }]]);

      await enviar(corpoValido());

      expect(query).toHaveBeenCalledTimes(2);
    });

    test("qualquer status diferente de LIBERADA_PARA_ALTERACAO também dá 409", async () => {
      bancoAteATransacao({ id_resposta: 30, status: "OUTRO_STATUS" });

      const res = await enviar(corpoValido());

      expect(res.status).toHaveBeenCalledWith(409);
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("consulta os dias, as aulas e as matérias do administrador dono do formulário", async () => {
      query
        .mockResolvedValueOnce([[{ ...FORMULARIO_ACESSIVEL, id_admin: 77 }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([DIAS])
        .mockResolvedValueOnce([SLOTS])
        .mockResolvedValueOnce([MATERIAS]);
      conexaoOk();

      await enviar(corpoValido());

      expect(query).toHaveBeenCalledTimes(5);
      expect(query.mock.calls[2][1]).toEqual([77]);
      expect(query.mock.calls[3][1]).toEqual([77]);
      // Matérias válidas (merge com a branch do Prolog, RN-15/RN-36): id_admin e o semestre do formulário (null = todos)
      expect(query.mock.calls[4][1]).toEqual([77, null, null]);
      expect(sqlDe(query, 2)).toContain("FROM dia_letivo");
      expect(sqlDe(query, 3)).toContain("FROM slot_aula s");
      expect(sqlDe(query, 4)).toContain("FROM materia m");
      expect(sqlDe(query, 4)).toContain("m.ativo = TRUE");
    });

    test.each([
      ["a consulta do formulário", 0],
      ["a consulta da resposta existente", 1],
      ["a consulta dos dias", 2],
      ["a consulta das aulas", 3],
      ["a consulta das matérias", 4],
    ])("erro em %s: 500 sem abrir transação", async (_nome, posicaoDaFalha) => {
      const falha = new Error("banco caiu");
      const respostas = [[[FORMULARIO_ACESSIVEL]], [[]], [DIAS], [SLOTS], [MATERIAS]];
      respostas.forEach((resposta, i) => {
        if (i === posicaoDaFalha) query.mockRejectedValueOnce(falha);
        else query.mockResolvedValueOnce(resposta);
      });

      const res = await enviar(corpoValido());

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao enviar resposta" });
      expect(erroConsole).toHaveBeenCalledWith("Erro ao enviar resposta:", falha);
      expect(getConnection).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------
  // 4.3 Os ids da resposta precisam pertencer ao formulário
  // -------------------------------------------------------------------
  describe("ids que não pertencem ao formulário", () => {
    const MENSAGEM = "A resposta contém dias, horários ou matérias que não pertencem a este formulário";

    test.each([
      ["dia letivo da disponibilidade desconhecido", { disponibilidades: [{ idDiaLetivo: 99, idSlot: 10, disponivel: true }] }],
      ["aula (slot) da disponibilidade desconhecida", { disponibilidades: [{ idDiaLetivo: 1, idSlot: 99, disponivel: true }] }],
      ["aula de um turno diferente do dia", { disponibilidades: [{ idDiaLetivo: 1, idSlot: 20, disponivel: true }] }],
      ["dia da preferência de turno desconhecido", { preferenciasTurno: [{ idDiaLetivo: 99, nota: 3 }] }],
      ["matéria de interesse desconhecida", { interesses: [{ idMateria: 999, nota: 3 }] }],
      ["ids em texto em vez de número (disponibilidade)", { disponibilidades: [{ idDiaLetivo: "1", idSlot: "10", disponivel: true }] }],
      ["id de dia em texto (preferência)", { preferenciasTurno: [{ idDiaLetivo: "1", nota: 3 }] }],
      ["id de matéria em texto (interesse)", { interesses: [{ idMateria: "100", nota: 3 }] }],
      [
        "só o segundo item da disponibilidade é inválido",
        {
          disponibilidades: [
            { idDiaLetivo: 1, idSlot: 10, disponivel: true },
            { idDiaLetivo: 2, idSlot: 10, disponivel: true },
          ],
        },
      ],
      [
        "só o segundo item da preferência é inválido",
        {
          preferenciasTurno: [
            { idDiaLetivo: 1, nota: 3 },
            { idDiaLetivo: 99, nota: 3 },
          ],
        },
      ],
      [
        "só o segundo item do interesse é inválido",
        {
          interesses: [
            { idMateria: 100, nota: 3 },
            { idMateria: 999, nota: 3 },
          ],
        },
      ],
    ])("%s: 400 e nada é gravado", async (_nome, extra) => {
      bancoAteATransacao();
      conexaoOk();

      const res = await enviar(corpoValido(extra));

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: MENSAGEM });
      expect(getConnection).not.toHaveBeenCalled();
      expect(conexao.query).not.toHaveBeenCalled();
    });

    test("aula de turno diferente do dia é recusada, mas a mesma aula no dia do turno certo é aceita", async () => {
      bancoAteATransacao();
      conexaoOk();

      const res = await enviar(
        corpoValido({ disponibilidades: [{ idDiaLetivo: 2, idSlot: 20, disponivel: true }] })
      );

      expect(res.status).toHaveBeenCalledWith(201);
    });

    // Merge com a branch do Prolog (RN-17, RN-22, CA-27): o dia/turno com aula marcada exige a sua
    // nota; uma nota de outro dia (sem aulas marcadas) continua aceita. A versão anterior deste teste
    // enviava o dia 1 marcado sem nota e esperava 201, o que a CA-27 proíbe.
    test("a preferência de turno pode ser de um dia de turno diferente das aulas marcadas", async () => {
      bancoAteATransacao();
      conexaoOk();

      const res = await enviar(
        corpoValido({
          disponibilidades: [{ idDiaLetivo: 1, idSlot: 10, disponivel: true }],
          preferenciasTurno: [{ idDiaLetivo: 1, nota: 4 }, { idDiaLetivo: 2, nota: 2 }],
        })
      );

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("campos extras nos itens são ignorados", async () => {
      bancoAteATransacao();
      conexaoOk();

      const res = await enviar(
        corpoValido({ interesses: [{ idMateria: 100, nota: 4, observacao: "qualquer coisa" }] })
      );

      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  // -------------------------------------------------------------------
  // 4.4 Gravação: primeiro envio
  // -------------------------------------------------------------------
  describe("primeiro envio", () => {
    test("grava a resposta e responde 201 com o id criado", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      const res = await enviar(corpoValido());

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ message: "Resposta enviada com sucesso", idResposta: 55 });
    });

    test("faz 4 gravações, na ordem: resposta, disponibilidades, turnos, matérias", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      await enviar(corpoValido());

      expect(conexao.query).toHaveBeenCalledTimes(4);
      expect(sqlDe(conexao.query, 0)).toContain("INSERT INTO resposta_formulario");
      expect(sqlDe(conexao.query, 1)).toContain("INSERT INTO disponibilidade_horario");
      expect(sqlDe(conexao.query, 2)).toContain("INSERT INTO preferencia_turno");
      expect(sqlDe(conexao.query, 3)).toContain("INSERT INTO interesse_materia");
    });

    test("a resposta nasce ENVIADA, com a data do banco, para o formulário e o professor certos", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      await enviarResposta(criarReq(params, corpoValido()), criarRes(42));

      const sql = sqlDe(conexao.query, 0);
      expect(sql).toContain("'ENVIADA'");
      expect(sql).toContain("NOW()");
      expect(conexao.query.mock.calls[0][1]).toEqual([5, 42]);
    });

    test("não há UPDATE nem DELETE no primeiro envio", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      await enviar(corpoValido());

      const todos = conexao.query.mock.calls.map((c: any) => String(c[0]));
      expect(todos.some((s: string) => /UPDATE|DELETE/.test(s))).toBe(false);
    });

    test("as disponibilidades vão em lote, com o id da resposta nova", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      await enviar(corpoValido());

      expect(conexao.query.mock.calls[1][1]).toEqual([
        [
          [55, 1, 10, true],
          [55, 1, 11, false],
        ],
      ]);
    });

    test("as preferências de turno vão em lote, com a nota de cada dia", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      await enviar(corpoValido());

      expect(conexao.query.mock.calls[2][1]).toEqual([
        [
          [55, 1, 5],
          [55, 2, 3],
        ],
      ]);
    });

    test("os interesses em matérias vão em lote, com a nota de cada matéria", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      await enviar(corpoValido());

      expect(conexao.query.mock.calls[3][1]).toEqual([
        [
          [55, 100, 4],
          [55, 101, 1],
        ],
      ]);
    });

    test("disponivel=false também é gravado (tudo indisponível é uma resposta válida)", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      const res = await enviar(
        corpoValido({ disponibilidades: [{ idDiaLetivo: 1, idSlot: 10, disponivel: false }] })
      );

      expect(res.status).toHaveBeenCalledWith(201);
      expect(conexao.query.mock.calls[1][1]).toEqual([[[55, 1, 10, false]]]);
    });

    test("a conexão só é pedida depois de todas as consultas de conferência", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      await enviar(corpoValido());

      expect(getConnection).toHaveBeenCalledTimes(1);
      const ultimaConsulta = Math.max(...query.mock.invocationCallOrder);
      expect(getConnection.mock.invocationCallOrder[0]).toBeGreaterThan(ultimaConsulta);
    });

    test("transação: begin → gravações → commit → release, sem rollback", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      await enviar(corpoValido());

      const ordemBegin = conexao.beginTransaction.mock.invocationCallOrder[0];
      const ordemPrimeira = Math.min(...conexao.query.mock.invocationCallOrder);
      const ordemUltima = Math.max(...conexao.query.mock.invocationCallOrder);
      const ordemCommit = conexao.commit.mock.invocationCallOrder[0];
      const ordemRelease = conexao.release.mock.invocationCallOrder[0];

      expect(conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.rollback).not.toHaveBeenCalled();
      expect(ordemBegin).toBeLessThan(ordemPrimeira);
      expect(ordemUltima).toBeLessThan(ordemCommit);
      expect(ordemCommit).toBeLessThan(ordemRelease);
    });

    test("o pool.query comum não é usado para gravar (só a conexão da transação)", async () => {
      bancoAteATransacao();
      conexaoOk(55);

      await enviar(corpoValido());

      const sqls = query.mock.calls.map((c: any) => String(c[0]));
      expect(sqls.some((s: string) => /INSERT|UPDATE|DELETE/.test(s))).toBe(false);
    });
  });

  // -------------------------------------------------------------------
  // 4.5 Gravação: reenvio liberado pelo administrador
  // -------------------------------------------------------------------
  describe("reenvio liberado para alteração", () => {
    const liberada = { id_resposta: 40, status: "LIBERADA_PARA_ALTERACAO" };

    test("regrava a resposta existente e responde 201 com o id dela", async () => {
      bancoAteATransacao(liberada);
      conexaoOk(999);

      const res = await enviar(corpoValido());

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ message: "Resposta enviada com sucesso", idResposta: 40 });
    });

    test("faz 7 gravações, na ordem: UPDATE, 3 DELETE e 3 INSERT", async () => {
      bancoAteATransacao(liberada);
      conexaoOk(999);

      await enviar(corpoValido());

      expect(conexao.query).toHaveBeenCalledTimes(7);
      expect(sqlDe(conexao.query, 0)).toContain("UPDATE resposta_formulario");
      expect(sqlDe(conexao.query, 1)).toContain("DELETE FROM disponibilidade_horario");
      expect(sqlDe(conexao.query, 2)).toContain("DELETE FROM preferencia_turno");
      expect(sqlDe(conexao.query, 3)).toContain("DELETE FROM interesse_materia");
      expect(sqlDe(conexao.query, 4)).toContain("INSERT INTO disponibilidade_horario");
      expect(sqlDe(conexao.query, 5)).toContain("INSERT INTO preferencia_turno");
      expect(sqlDe(conexao.query, 6)).toContain("INSERT INTO interesse_materia");
    });

    test("o UPDATE volta o status para ENVIADA e renova a data de envio", async () => {
      bancoAteATransacao(liberada);
      conexaoOk(999);

      await enviar(corpoValido());

      const sql = sqlDe(conexao.query, 0);
      expect(sql).toContain("SET status = 'ENVIADA'");
      expect(sql).toContain("data_envio = NOW()");
      expect(sql).toContain("WHERE id_resposta = ?");
      expect(conexao.query.mock.calls[0][1]).toEqual([40]);
    });

    test("apaga as respostas antigas só da resposta existente", async () => {
      bancoAteATransacao(liberada);
      conexaoOk(999);

      await enviar(corpoValido());

      expect(conexao.query.mock.calls[1][1]).toEqual([40]);
      expect(conexao.query.mock.calls[2][1]).toEqual([40]);
      expect(conexao.query.mock.calls[3][1]).toEqual([40]);
    });

    test("os novos registros usam o id da resposta existente (não o insertId)", async () => {
      bancoAteATransacao(liberada);
      conexaoOk(999);

      await enviar(corpoValido());

      expect(conexao.query.mock.calls[4][1]).toEqual([
        [
          [40, 1, 10, true],
          [40, 1, 11, false],
        ],
      ]);
      expect(conexao.query.mock.calls[5][1]).toEqual([
        [
          [40, 1, 5],
          [40, 2, 3],
        ],
      ]);
      expect(conexao.query.mock.calls[6][1]).toEqual([
        [
          [40, 100, 4],
          [40, 101, 1],
        ],
      ]);
    });

    test("não cria uma segunda linha em resposta_formulario", async () => {
      bancoAteATransacao(liberada);
      conexaoOk(999);

      await enviar(corpoValido());

      const todos = conexao.query.mock.calls.map((c: any) => String(c[0]));
      expect(todos.some((s: string) => s.includes("INSERT INTO resposta_formulario"))).toBe(false);
    });

    test("transação: begin → gravações → commit → release, sem rollback", async () => {
      bancoAteATransacao(liberada);
      conexaoOk(999);

      await enviar(corpoValido());

      expect(conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.rollback).not.toHaveBeenCalled();
      expect(Math.max(...conexao.query.mock.invocationCallOrder)).toBeLessThan(
        conexao.commit.mock.invocationCallOrder[0]
      );
    });
  });

  // -------------------------------------------------------------------
  // 4.6 Falhas durante a transação
  // -------------------------------------------------------------------
  describe("falhas durante a transação", () => {
    test.each([
      ["INSERT da resposta", 0],
      ["INSERT das disponibilidades", 1],
      ["INSERT das preferências de turno", 2],
      ["INSERT dos interesses", 3],
    ])("erro no %s (primeiro envio): rollback, release, nenhum commit e 500", async (_nome, posicao) => {
      const falha = new Error("falha na gravação");
      bancoAteATransacao();
      conexaoFalhaNaConsulta(posicao, falha);

      const res = await enviar(corpoValido());

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao enviar resposta" });
      expect(erroConsole).toHaveBeenCalledWith("Erro ao enviar resposta:", falha);
    });

    test.each([
      ["UPDATE", 0],
      ["DELETE das disponibilidades", 1],
      ["DELETE das preferências", 2],
      ["DELETE dos interesses", 3],
      ["INSERT das disponibilidades", 4],
      ["INSERT das preferências", 5],
      ["INSERT dos interesses", 6],
    ])("erro no %s (reenvio): rollback, release, nenhum commit e 500", async (_nome, posicao) => {
      const falha = new Error("falha na gravação");
      bancoAteATransacao({ id_resposta: 40, status: "LIBERADA_PARA_ALTERACAO" });
      conexaoFalhaNaConsulta(posicao, falha);

      const res = await enviar(corpoValido());

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao enviar resposta" });
    });

    test("erro no commit: rollback, release e 500 (sem responder 201)", async () => {
      const falha = new Error("commit falhou");
      bancoAteATransacao();
      conexaoOk(55);
      conexao.commit.mockRejectedValueOnce(falha);

      const res = await enviar(corpoValido());

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.status).not.toHaveBeenCalledWith(201);
      expect(erroConsole).toHaveBeenCalledWith("Erro ao enviar resposta:", falha);
    });

    test("erro ao iniciar a transação: rollback, release e 500", async () => {
      bancoAteATransacao();
      conexaoOk(55);
      conexao.beginTransaction.mockRejectedValueOnce(new Error("sem transação"));

      const res = await enviar(corpoValido());

      expect(conexao.query).not.toHaveBeenCalled();
      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("se o próprio rollback falhar, a conexão ainda é liberada e a resposta é 500", async () => {
      bancoAteATransacao();
      conexaoFalhaNaConsulta(1, new Error("falha na gravação"));
      conexao.rollback.mockRejectedValueOnce(new Error("rollback falhou"));

      const res = await enviar(corpoValido());

      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao enviar resposta" });
    });

    test("erro ao pegar a conexão: 500 e nada para liberar", async () => {
      const falha = new Error("sem conexões");
      bancoAteATransacao();
      getConnection.mockRejectedValueOnce(falha);

      const res = await enviar(corpoValido());

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao enviar resposta" });
      expect(erroConsole).toHaveBeenCalledWith("Erro ao enviar resposta:", falha);
      expect(conexao.beginTransaction).not.toHaveBeenCalled();
      expect(conexao.release).not.toHaveBeenCalled();
    });
  });
});

// =====================================================================
// 5. verResposta (o professor consulta o que enviou)
// =====================================================================
describe("verResposta", () => {
  const params = { idFormulario: "5" };

  const respostaDoBanco = (extra: any = {}) => ({
    id_resposta: 30,
    status: "ENVIADA",
    data_envio: "2026-12-02T10:00:00.000Z",
    nome_formulario: "Disponibilidade 2027/1",
    ...extra,
  });

  // Depois da resposta, as três consultas de detalhes (disponibilidades, turnos, matérias)
  function bancoOk(resposta: any = respostaDoBanco(), disp: any[] = [], pref: any[] = [], interesses: any[] = []) {
    query
      .mockResolvedValueOnce([[resposta]])
      .mockResolvedValueOnce([disp])
      .mockResolvedValueOnce([pref])
      .mockResolvedValueOnce([interesses]);
  }

  test("procura a resposta pelo formulário (número) e pelo professor logado", async () => {
    bancoOk();

    await verResposta(criarReq(params), criarRes(42));

    expect(query.mock.calls[0][1]).toEqual([5, 42]);
    const sql = sqlDe(query, 0);
    expect(sql).toContain("FROM resposta_formulario r");
    expect(sql).toContain("r.id_formulario = ? AND r.id_professor = ?");
  });

  test("sem resposta enviada: 404 e nenhuma consulta de detalhes", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await verResposta(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Você ainda não enviou resposta para este formulário" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test("com resposta: devolve nome do formulário, status, data de envio e os detalhes", async () => {
    bancoOk(
      respostaDoBanco(),
      [
        {
          dia_semana: "SEGUNDA",
          turno: "MANHA",
          bloco: 1,
          numero_aula: 1,
          posicao: "1",
          hora_inicio: "07:30:00",
          hora_fim: "08:20:00",
          disponivel: 1,
        },
      ],
      [{ dia_semana: "SEGUNDA", turno: "MANHA", nota: 5 }],
      [{ id_materia: 100, nome: "Algoritmos", nota_interesse: 4 }]
    );
    const res = criarRes();

    await verResposta(criarReq(params), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      formulario: "Disponibilidade 2027/1",
      status: "ENVIADA",
      dataEnvio: "2026-12-02T10:00:00.000Z",
      disponibilidades: [
        {
          diaSemana: "SEGUNDA",
          turno: "MANHA",
          bloco: 1,
          aula: 1,
          posicao: 1,
          inicio: "07:30:00",
          fim: "08:20:00",
          disponivel: true,
        },
      ],
      preferenciasTurno: [{ diaSemana: "SEGUNDA", turno: "MANHA", nota: 5 }],
      interesses: [{ idMateria: 100, materia: "Algoritmos", nota: 4 }],
    });
  });

  test("os detalhes são buscados pelo id da resposta encontrada", async () => {
    bancoOk(respostaDoBanco({ id_resposta: 321 }));

    await verResposta(criarReq(params), criarRes());

    expect(query).toHaveBeenCalledTimes(4);
    expect(query.mock.calls[1][1]).toEqual([321]);
    expect(query.mock.calls[2][1]).toEqual([321]);
    expect(query.mock.calls[3][1]).toEqual([321]);
  });

  test("resposta LIBERADA_PARA_ALTERACAO também pode ser consultada, com o status dela", async () => {
    bancoOk(respostaDoBanco({ status: "LIBERADA_PARA_ALTERACAO" }));
    const res = criarRes();

    await verResposta(criarReq(params), res);

    expect(res.json.mock.calls[0][0].status).toBe("LIBERADA_PARA_ALTERACAO");
  });

  test("resposta sem nenhum detalhe: listas vazias", async () => {
    bancoOk();
    const res = criarRes();

    await verResposta(criarReq(params), res);

    const corpo = res.json.mock.calls[0][0];
    expect(corpo.disponibilidades).toEqual([]);
    expect(corpo.preferenciasTurno).toEqual([]);
    expect(corpo.interesses).toEqual([]);
  });

  test("erro ao buscar a resposta: 500 e registra no console", async () => {
    const falha = new Error("banco caiu");
    query.mockRejectedValueOnce(falha);
    const res = criarRes();

    await verResposta(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao buscar resposta" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao buscar resposta:", falha);
  });

  test.each([
    ["disponibilidades", 1],
    ["preferências de turno", 2],
    ["interesses", 3],
  ])("erro na consulta de %s: 500 (nada é devolvido pela metade)", async (_nome, posicaoDaFalha) => {
    const respostas = [[[respostaDoBanco()]], [[]], [[]], [[]]];
    respostas.forEach((resposta, i) => {
      if (i === posicaoDaFalha) query.mockRejectedValueOnce(new Error("banco caiu"));
      else query.mockResolvedValueOnce(resposta);
    });
    const res = criarRes();

    await verResposta(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao buscar resposta" });
  });
});

// =====================================================================
// 6. montarDetalhesResposta (usada pelo professor e pelo administrador)
// =====================================================================
describe("montarDetalhesResposta", () => {
  const disponibilidadeDoBanco = (extra: any = {}) => ({
    dia_semana: "TERCA",
    turno: "TARDE",
    bloco: 2,
    numero_aula: 3,
    posicao: "5",
    hora_inicio: "14:00:00",
    hora_fim: "14:50:00",
    disponivel: 1,
    ...extra,
  });

  test("faz 3 consultas, nesta ordem: disponibilidades, turnos e interesses, todas pelo id da resposta", async () => {
    query.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);

    await montarDetalhesResposta(77);

    expect(query).toHaveBeenCalledTimes(3);
    expect(sqlDe(query, 0)).toContain("FROM disponibilidade_horario d");
    expect(sqlDe(query, 1)).toContain("FROM preferencia_turno p");
    expect(sqlDe(query, 2)).toContain("FROM interesse_materia i");
    expect(query.mock.calls[0][1]).toEqual([77]);
    expect(query.mock.calls[1][1]).toEqual([77]);
    expect(query.mock.calls[2][1]).toEqual([77]);
  });

  test("cada consulta filtra pela resposta certa", async () => {
    query.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);

    await montarDetalhesResposta(77);

    expect(sqlDe(query, 0)).toContain("WHERE d.id_resposta = ?");
    expect(sqlDe(query, 1)).toContain("WHERE p.id_resposta = ?");
    expect(sqlDe(query, 2)).toContain("WHERE i.id_resposta = ?");
  });

  test("sem registros: três listas vazias", async () => {
    query.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);

    const detalhes = await montarDetalhesResposta(77);

    expect(detalhes).toEqual({ disponibilidades: [], preferenciasTurno: [], interesses: [] });
  });

  test("traduz as colunas do banco para os nomes da API", async () => {
    query
      .mockResolvedValueOnce([[disponibilidadeDoBanco()]])
      .mockResolvedValueOnce([[{ dia_semana: "TERCA", turno: "TARDE", nota: 2 }]])
      .mockResolvedValueOnce([[{ id_materia: 101, nome: "Banco de Dados", nota_interesse: 5 }]]);

    const detalhes = await montarDetalhesResposta(77);

    expect(detalhes).toEqual({
      disponibilidades: [
        {
          diaSemana: "TERCA",
          turno: "TARDE",
          bloco: 2,
          aula: 3,
          posicao: 5,
          inicio: "14:00:00",
          fim: "14:50:00",
          disponivel: true,
        },
      ],
      preferenciasTurno: [{ diaSemana: "TERCA", turno: "TARDE", nota: 2 }],
      interesses: [{ idMateria: 101, materia: "Banco de Dados", nota: 5 }],
    });
  });

  test("disponivel: 1 vira true e 0 vira false", async () => {
    query
      .mockResolvedValueOnce([[disponibilidadeDoBanco({ disponivel: 1 }), disponibilidadeDoBanco({ disponivel: 0 })]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]]);

    const { disponibilidades } = await montarDetalhesResposta(77);

    expect(disponibilidades.map((d: any) => d.disponivel)).toEqual([true, false]);
  });

  test("posicao vira número", async () => {
    query
      .mockResolvedValueOnce([[disponibilidadeDoBanco({ posicao: "12" })]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]]);

    const { disponibilidades } = await montarDetalhesResposta(77);

    expect(disponibilidades[0].posicao).toBe(12);
  });

  test("mantém a ordem devolvida pelo banco em cada lista", async () => {
    query
      .mockResolvedValueOnce([[disponibilidadeDoBanco({ numero_aula: 1 }), disponibilidadeDoBanco({ numero_aula: 2 })]])
      .mockResolvedValueOnce([
        [
          { dia_semana: "SEGUNDA", turno: "MANHA", nota: 5 },
          { dia_semana: "TERCA", turno: "MANHA", nota: 1 },
        ],
      ])
      .mockResolvedValueOnce([
        [
          { id_materia: 2, nome: "B", nota_interesse: 5 },
          { id_materia: 1, nome: "A", nota_interesse: 5 },
        ],
      ]);

    const detalhes = await montarDetalhesResposta(77);

    expect(detalhes.disponibilidades.map((d: any) => d.aula)).toEqual([1, 2]);
    expect(detalhes.preferenciasTurno.map((p: any) => p.diaSemana)).toEqual(["SEGUNDA", "TERCA"]);
    expect(detalhes.interesses.map((i: any) => i.idMateria)).toEqual([2, 1]);
  });

  test.each([
    ["disponibilidades", 0],
    ["preferências de turno", 1],
    ["interesses", 2],
  ])("erro na consulta de %s: a função não captura, a promessa é rejeitada", async (_nome, posicaoDaFalha) => {
    const falha = new Error("banco caiu");
    const respostas = [[[]], [[]], [[]]];
    respostas.forEach((resposta, i) => {
      if (i === posicaoDaFalha) query.mockRejectedValueOnce(falha);
      else query.mockResolvedValueOnce(resposta);
    });

    await expect(montarDetalhesResposta(77)).rejects.toBe(falha);
  });
});