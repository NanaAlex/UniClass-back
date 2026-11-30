// ===== Testes de src/controllers/gestaoProfessorController.ts =====
// Lado do administrador: listar e buscar professores, ver resposta e horário, decidir pedidos de alteração e ativar/desativar contas (CU-008 a CU-013, CU-037, CU-056)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Peças falsas, criadas antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  montarDetalhesResposta: vi.fn(),
  buscarAulasDoProfessor: vi.fn(),
  // "Conexão" usada nas transações (decidir pedido e alterar status da conta)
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

// Essas duas funções vêm de outros controllers, que têm os próprios testes
vi.mock("../src/controllers/formularioController", () => ({
  montarDetalhesResposta: falsos.montarDetalhesResposta,
}));
vi.mock("../src/controllers/horarioController", () => ({
  buscarAulasDoProfessor: falsos.buscarAulasDoProfessor,
}));

import pool from "../src/database/connection";
import {
  listarProfessores,
  dadosProfessor,
  verRespostaProfessor,
  verHorarioProfessor,
  listarSolicitacoesProfessor,
  verSolicitacaoFormulario,
  decidirSolicitacaoFormulario,
  marcarSolicitacaoHorarioComoLida,
  alterarStatusConta,
} from "../src/controllers/gestaoProfessorController";

const query = pool.query as any;
const getConnection = (pool as any).getConnection as any;
const conexao = falsos.conexao;
const montarDetalhesResposta = falsos.montarDetalhesResposta;
const buscarAulasDoProfessor = falsos.buscarAulasDoProfessor;

const ID_ADMIN = 3;

// ---------- Ferramentas: requisição e resposta falsas ----------
function criarReq(params: any = {}, body: any = {}, queryString: any = {}) {
  return { params, body, query: queryString } as any;
}

function criarRes(idAdmin = ID_ADMIN) {
  const res: any = { locals: { usuario: { id: idAdmin } } };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

// Texto SQL da chamada n do banco, com os espaços normalizados
function sqlDe(chamadas: any, n: number): string {
  return String(chamadas.mock.calls[n][0]).replace(/\s+/g, " ");
}

// Professor como o banco devolve na conferência de vínculo
const professorDoBanco = (extra: any = {}) => ({
  id_usuario: 9,
  nome: "Maria Souza",
  email: "maria@escola.com",
  ativo: 1,
  carga_horaria_semanal: "20.00",
  titulacao: "Mestre",
  data_vinculo: "2026-03-01T00:00:00.000Z",
  resposta_pendente: 0,
  alteracao_formulario: 0,
  alteracao_horario: 0,
  ...extra,
});

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  getConnection.mockReset();
  montarDetalhesResposta.mockReset();
  buscarAulasDoProfessor.mockReset();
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
// 1. listarProfessores (CU-009, CU-010, CU-028)
// =====================================================================
describe("listarProfessores", () => {
  // Linha como o banco devolve na listagem
  const linha = (extra: any = {}) => ({
    id_usuario: 9,
    nome: "Maria Souza",
    email: "maria@escola.com",
    ativo: 1,
    resposta_pendente: 0,
    alteracao_formulario: 0,
    alteracao_horario: 0,
    ...extra,
  });

  async function listar(queryString: any = {}, idAdmin = ID_ADMIN) {
    const res = criarRes(idAdmin);
    await listarProfessores(criarReq({}, {}, queryString), res);
    return res;
  }

  // Sem filtro, a listagem faz uma 2a consulta (convites pendentes, RF 6.4): por padrao, nenhum convite
  beforeEach(() => {
    query.mockResolvedValue([[]]);
  });

  describe("consulta ao banco", () => {
    test("usa o id do administrador logado e o padrão de busca para nome e e-mail", async () => {
      query.mockResolvedValueOnce([[]]);

      await listar({ nome: "ana" }, 42);

      // professores e, sem filtro, os convites pendentes (busca pelo e-mail convidado)
      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls[0][1]).toEqual([42, "%ana%", "%ana%"]);
      expect(query.mock.calls[1][1]).toEqual([42, "%ana%"]);
    });

    test("só traz professores com vínculo ativo com o administrador, ordenados por nome", async () => {
      query.mockResolvedValueOnce([[]]);

      await listar();

      const sql = sqlDe(query, 0);
      expect(sql).toContain("FROM vinculo_professor_admin v");
      expect(sql).toContain("v.id_admin = ?");
      expect(sql).toContain("v.ativo = TRUE");
      expect(sql).toContain("u.nome LIKE ?");
      expect(sql).toContain("u.email LIKE ?");
      expect(sql).toContain("ORDER BY u.nome");
    });

    test("sem filtro, a consulta não tem HAVING", async () => {
      query.mockResolvedValueOnce([[]]);

      await listar();

      expect(sqlDe(query, 0)).not.toContain("HAVING");
    });

    test("as etiquetas (indicadores) são calculadas na consulta", async () => {
      query.mockResolvedValueOnce([[]]);

      await listar();

      const sql = sqlDe(query, 0);
      expect(sql).toContain("AS resposta_pendente");
      expect(sql).toContain("AS alteracao_formulario");
      expect(sql).toContain("AS alteracao_horario");
      // pendente: formulário aberto, dentro do prazo e sem resposta do professor
      expect(sql).toContain("f.status = 'ABERTO'");
      expect(sql).toContain("f.data_fim IS NULL OR f.data_fim > NOW()");
      expect(sql).toContain("NOT EXISTS (SELECT 1 FROM resposta_formulario r");
      // pedidos pendentes de alteração
      expect(sql).toContain("FROM solicitacao_alteracao_resposta sr");
      expect(sql).toContain("sr.status = 'PENDENTE'");
      expect(sql).toContain("FROM solicitacao_alteracao_horario sh");
      expect(sql).toContain("g.status = 'PREVIA'");
      expect(sql).toContain("sh.status = 'PENDENTE'");
    });

    test("cada etiqueta olha só o professor da linha e o administrador logado", async () => {
      query.mockResolvedValueOnce([[]]);

      await listar();

      const sql = sqlDe(query, 0);
      // as duas primeiras etiquetas usam formulario/resposta; a terceira usa geracao/solicitacao de horario
      expect(sql.match(/f\.id_admin = v\.id_admin/g)).toHaveLength(2);
      // +1: a data da resposta ao formulario mais recente (dataResposta) tambem olha o professor da linha
      expect(sql.match(/r\.id_professor = u\.id_usuario/g)).toHaveLength(3);
      expect(sql.match(/g\.id_admin = v\.id_admin/g)).toHaveLength(1);
      expect(sql.match(/sh\.id_professor = u\.id_usuario/g)).toHaveLength(1);
    });

    test("a busca vale para o nome OU para o e-mail", async () => {
      query.mockResolvedValueOnce([[]]);

      await listar({ nome: "ana" });

      expect(sqlDe(query, 0)).toContain("(u.nome LIKE ? OR u.email LIKE ?)");
    });
  });

  describe("busca por nome ou e-mail", () => {
    test.each([
      ["texto simples", "ana", "%ana%"],
      ["com espaços nas pontas (são cortados)", "  ana  ", "%ana%"],
      ["só espaços (vira busca vazia)", "   ", "%%"],
      ["vazio", "", "%%"],
      ["com espaço no meio (é mantido)", "ana maria", "%ana maria%"],
      ["com % digitado (vale como texto)", "50%", "%50\\%%"],
      ["com _ digitado (vale como texto)", "a_b", "%a\\_b%"],
      ["com barra invertida (vale como texto)", "a\\b", "%a\\\\b%"],
      ["vários caracteres especiais", "%_\\", "%\\%\\_\\\\%"],
    ])("%s", async (_nome, digitado, padraoEsperado) => {
      query.mockResolvedValueOnce([[]]);

      await listar({ nome: digitado });

      expect(query.mock.calls[0][1]).toEqual([ID_ADMIN, padraoEsperado, padraoEsperado]);
    });

    test("sem o parâmetro nome, a busca é vazia", async () => {
      query.mockResolvedValueOnce([[]]);

      await listar({});

      expect(query.mock.calls[0][1]).toEqual([ID_ADMIN, "%%", "%%"]);
    });

    test.each([
      ["lista (?nome=a&nome=b)", ["a", "b"]],
      ["número", 5],
      ["objeto", { a: 1 }],
    ])("nome que não é texto (%s) é ignorado", async (_nome, valor) => {
      query.mockResolvedValueOnce([[]]);

      await listar({ nome: valor });

      expect(query.mock.calls[0][1]).toEqual([ID_ADMIN, "%%", "%%"]);
    });
  });

  describe("filtros", () => {
    const filtros = [
      ["resposta-pendente", "HAVING resposta_pendente = 1"],
      ["alteracao-formulario", "HAVING alteracao_formulario = 1"],
      ["alteracao-horario", "HAVING alteracao_horario = 1"],
    ] as const;

    test.each(filtros)("filtro %s acrescenta só a sua cláusula HAVING", async (filtro, clausula) => {
      query.mockResolvedValueOnce([[]]);

      await listar({ filtro });

      const sql = sqlDe(query, 0);
      expect(sql).toContain(clausula);
      expect(sql.match(/HAVING/g)).toHaveLength(1);
    });

    test.each(filtros)("filtro %s vem antes do ORDER BY", async (filtro) => {
      query.mockResolvedValueOnce([[]]);

      await listar({ filtro });

      const sql = sqlDe(query, 0);
      expect(sql.indexOf("HAVING")).toBeGreaterThan(-1);
      expect(sql.indexOf("HAVING")).toBeLessThan(sql.indexOf("ORDER BY"));
    });

    test.each([
      ["desconhecido", "qualquer-coisa"],
      ["com letras maiúsculas", "RESPOSTA-PENDENTE"],
      ["com espaço", "resposta-pendente "],
      ["número (texto)", "1"],
    ])("filtro %s: 400 e nenhuma consulta", async (_nome, filtro) => {
      const res = await listar({ filtro });

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "Filtro inválido; use resposta-pendente, alteracao-formulario ou alteracao-horario",
      });
      expect(query).not.toHaveBeenCalled();
    });

    test.each([
      ["lista (?filtro=a&filtro=b)", ["resposta-pendente", "alteracao-horario"]],
      ["número", 5],
    ])("filtro que não é texto (%s) é ignorado, como se não houvesse filtro", async (_nome, valor) => {
      query.mockResolvedValueOnce([[]]);

      const res = await listar({ filtro: valor });

      expect(res.status).not.toHaveBeenCalled();
      expect(sqlDe(query, 0)).not.toContain("HAVING");
    });

    test("filtro vazio é aceito e não filtra nada", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await listar({ filtro: "" });

      expect(res.status).not.toHaveBeenCalled();
      expect(sqlDe(query, 0)).not.toContain("HAVING");
    });
  });

  describe("resposta", () => {
    test("monta cada professor com as três etiquetas", async () => {
      query.mockResolvedValueOnce([
        [linha({ resposta_pendente: 1, alteracao_formulario: 0, alteracao_horario: 1 })],
      ]);

      const res = await listar();

      expect(res.json).toHaveBeenCalledWith({
        professores: [
          {
            id: 9,
            nome: "Maria Souza",
            email: "maria@escola.com",
            ativo: true,
            respostaPendente: true,
            solicitouAlteracaoFormulario: false,
            solicitouAlteracaoHorario: true,
          },
        ],
        convites: [],
      });
      expect(res.status).not.toHaveBeenCalled();
    });

    test.each([
      ["resposta_pendente", "respostaPendente"],
      ["alteracao_formulario", "solicitouAlteracaoFormulario"],
      ["alteracao_horario", "solicitouAlteracaoHorario"],
    ])("a coluna %s liga só a etiqueta %s", async (coluna, etiqueta) => {
      query.mockResolvedValueOnce([[linha({ [coluna]: 1 })]]);

      const res = await listar();

      const [professor] = res.json.mock.calls[0][0].professores;
      const etiquetas = {
        respostaPendente: professor.respostaPendente,
        solicitouAlteracaoFormulario: professor.solicitouAlteracaoFormulario,
        solicitouAlteracaoHorario: professor.solicitouAlteracaoHorario,
      };
      expect(etiquetas).toEqual({
        respostaPendente: false,
        solicitouAlteracaoFormulario: false,
        solicitouAlteracaoHorario: false,
        [etiqueta]: true,
      });
    });

    test("ativo: 1 vira true e 0 vira false", async () => {
      query.mockResolvedValueOnce([[linha({ ativo: 1 }), linha({ id_usuario: 10, ativo: 0 })]]);

      const res = await listar();

      expect(res.json.mock.calls[0][0].professores.map((p: any) => p.ativo)).toEqual([true, false]);
    });

    test("com resultados, não há campo message", async () => {
      query.mockResolvedValueOnce([[linha()]]);

      const res = await listar({ nome: "maria" });

      expect(res.json.mock.calls[0][0]).not.toHaveProperty("message");
    });

    test("mantém a ordem devolvida pelo banco", async () => {
      query.mockResolvedValueOnce([
        [linha({ id_usuario: 1, nome: "Ana" }), linha({ id_usuario: 2, nome: "Bia" }), linha({ id_usuario: 3, nome: "Caio" })],
      ]);

      const res = await listar();

      expect(res.json.mock.calls[0][0].professores.map((p: any) => p.id)).toEqual([1, 2, 3]);
    });
  });

  describe("lista vazia (RF 8.5)", () => {
    test("sem busca e sem filtro: 'Nenhum professor vinculado'", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await listar();

      expect(res.json).toHaveBeenCalledWith({ professores: [], convites: [], message: "Nenhum professor vinculado" });
      expect(res.status).not.toHaveBeenCalled();
    });

    test("busca só com espaços conta como sem busca: 'Nenhum professor vinculado'", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await listar({ nome: "   " });

      expect(res.json).toHaveBeenCalledWith({ professores: [], convites: [], message: "Nenhum professor vinculado" });
    });

    test("com busca: 'Nenhum professor encontrado'", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await listar({ nome: "zzz" });

      expect(res.json).toHaveBeenCalledWith({ professores: [], convites: [], message: "Nenhum professor encontrado" });
    });

    test("com filtro: 'Nenhum professor encontrado'", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await listar({ filtro: "resposta-pendente" });

      expect(res.json).toHaveBeenCalledWith({ professores: [], convites: [], message: "Nenhum professor encontrado" });
    });

    test("com busca e filtro: 'Nenhum professor encontrado'", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await listar({ nome: "zzz", filtro: "alteracao-horario" });

      expect(res.json).toHaveBeenCalledWith({ professores: [], convites: [], message: "Nenhum professor encontrado" });
    });
  });

  describe("convites pendentes (RF 6.4, RN-37)", () => {
    const convite = (extra: any = {}) => ({
      id_convite: 40,
      email_destino: "novo@escola.com",
      tipo_convite: "EMAIL",
      data_envio: "2026-11-20T10:00:00",
      data_expiracao: "2026-11-27T10:00:00",
      ...extra,
    });

    test("só convites PENDENTES, no prazo, do administrador e de quem ainda não tem vínculo ativo", async () => {
      await listar({}, 42);

      const sql = sqlDe(query, 1);
      expect(sql).toContain("FROM convite_professor c");
      expect(sql).toContain("c.id_admin = ?");
      expect(sql).toContain("c.status = 'PENDENTE'");
      expect(sql).toContain("c.data_expiracao > NOW()");
      expect(sql).toContain("c.email_destino LIKE ?");
      expect(sql).toContain("NOT EXISTS (SELECT 1 FROM vinculo_professor_admin v");
    });

    test("monta cada convite sem o nome do convidado", async () => {
      query.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[convite()]]);

      const res = await listar();

      expect(res.json).toHaveBeenCalledWith({
        professores: [],
        convites: [
          {
            idConvite: 40,
            email: "novo@escola.com",
            tipo: "EMAIL",
            dataEnvio: "2026-11-20T10:00:00",
            dataExpiracao: "2026-11-27T10:00:00",
          },
        ],
      });
    });

    test("com convite e sem professor, não há campo message", async () => {
      query.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[convite()]]);

      const res = await listar();

      expect(res.json.mock.calls[0][0]).not.toHaveProperty("message");
    });

    test("com filtro, os convites não são consultados (convidado não deve resposta nem tem pedido)", async () => {
      const res = await listar({ filtro: "resposta-pendente" });

      expect(query).toHaveBeenCalledTimes(1);
      expect(res.json.mock.calls[0][0].convites).toEqual([]);
    });

    test("erro ao buscar os convites: 500", async () => {
      const falha = new Error("banco caiu");
      query.mockResolvedValueOnce([[]]).mockRejectedValueOnce(falha);

      const res = await listar();

      expect(res.status).toHaveBeenCalledWith(500);
      expect(erroConsole).toHaveBeenCalledWith("Erro ao listar professores:", falha);
    });
  });

  test("erro no banco: 500 e registra no console", async () => {
    const falha = new Error("banco caiu");
    query.mockRejectedValueOnce(falha);

    const res = await listar();

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao listar os professores" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao listar professores:", falha);
  });
});

// =====================================================================
// 2. dadosProfessor (CU-011)
// =====================================================================
describe("dadosProfessor", () => {
  const params = { idProfessor: "9" };

  const formularioDoBanco = (extra: any = {}) => ({
    id_formulario: 5,
    nome: "Disponibilidade 2027/1",
    status: "ABERTO",
    data_inicio: "2026-12-01T00:00:00.000Z",
    data_fim: "2026-12-20T23:59:59.000Z",
    id_resposta: null,
    status_resposta: null,
    data_envio: null,
    ...extra,
  });

  test("confere o vínculo com o administrador logado e o id do professor (convertido em número)", async () => {
    query.mockResolvedValueOnce([[]]);

    await dadosProfessor(criarReq(params), criarRes(42));

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([42, 9]);
    const sql = sqlDe(query, 0);
    expect(sql).toContain("FROM vinculo_professor_admin v");
    expect(sql).toContain("v.id_admin = ?");
    expect(sql).toContain("v.id_professor = ?");
    expect(sql).toContain("v.ativo = TRUE");
    expect(sql).toContain("JOIN professor p");
  });

  test("professor sem vínculo ativo (ou inexistente): 404 e só uma consulta", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await dadosProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Professor não encontrado" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["texto", "abc"],
    ["decimal", "1.5"],
    ["infinito", "Infinity"],
  ])("id do professor inválido (%s): 404 sem consultar o banco", async (_nome, idProfessor) => {
    const res = criarRes();

    await dadosProfessor(criarReq({ idProfessor }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Professor não encontrado" });
    expect(query).not.toHaveBeenCalled();
  });

  test("busca os formulários do administrador (sem os não iniciados), do mais novo para o mais antigo", async () => {
    query.mockResolvedValueOnce([[professorDoBanco()]]).mockResolvedValueOnce([[]]);

    await dadosProfessor(criarReq(params), criarRes(42));

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][1]).toEqual([9, 42]);
    const sql = sqlDe(query, 1);
    expect(sql).toContain("FROM formulario f");
    expect(sql).toContain("LEFT JOIN resposta_formulario r");
    expect(sql).toContain("r.id_professor = ?");
    expect(sql).toContain("f.id_admin = ?");
    expect(sql).toContain("f.status <> 'NAO_INICIADO'");
    expect(sql).toContain("ORDER BY f.data_inicio DESC, f.id_formulario DESC");
  });

  test("monta os dados cadastrais e a lista de formulários", async () => {
    query
      .mockResolvedValueOnce([[professorDoBanco({ resposta_pendente: 1 })]])
      .mockResolvedValueOnce([
        [
          formularioDoBanco(),
          formularioDoBanco({
            id_formulario: 4,
            nome: "Disponibilidade 2026/2",
            status: "ENCERRADO",
            id_resposta: 30,
            status_resposta: "ENVIADA",
            data_envio: "2026-06-02T10:00:00.000Z",
          }),
        ],
      ]);
    const res = criarRes();

    await dadosProfessor(criarReq(params), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      professor: {
        id: 9,
        nome: "Maria Souza",
        email: "maria@escola.com",
        ativo: true,
        cargaHorariaSemanal: 20,
        titulacao: "Mestre",
        dataVinculo: "2026-03-01T00:00:00.000Z",
        respostaPendente: true,
        solicitouAlteracaoFormulario: false,
        solicitouAlteracaoHorario: false,
      },
      formularios: [
        {
          id: 5,
          nome: "Disponibilidade 2027/1",
          status: "ABERTO",
          dataInicio: "2026-12-01T00:00:00.000Z",
          dataFim: "2026-12-20T23:59:59.000Z",
          respondido: false,
          statusResposta: null,
          dataEnvio: null,
        },
        {
          id: 4,
          nome: "Disponibilidade 2026/2",
          status: "ENCERRADO",
          dataInicio: "2026-12-01T00:00:00.000Z",
          dataFim: "2026-12-20T23:59:59.000Z",
          respondido: true,
          statusResposta: "ENVIADA",
          dataEnvio: "2026-06-02T10:00:00.000Z",
        },
      ],
    });
  });

  test("a carga horária vira número (o MySQL devolve texto em colunas decimais)", async () => {
    query.mockResolvedValueOnce([[professorDoBanco({ carga_horaria_semanal: "32.50" })]]).mockResolvedValueOnce([[]]);
    const res = criarRes();

    await dadosProfessor(criarReq(params), res);

    expect(res.json.mock.calls[0][0].professor.cargaHorariaSemanal).toBe(32.5);
  });

  test("ativo: 1 vira true e 0 vira false", async () => {
    query.mockResolvedValueOnce([[professorDoBanco({ ativo: 0 })]]).mockResolvedValueOnce([[]]);
    const res = criarRes();

    await dadosProfessor(criarReq(params), res);

    expect(res.json.mock.calls[0][0].professor.ativo).toBe(false);
  });

  test.each([
    ["resposta_pendente", "respostaPendente"],
    ["alteracao_formulario", "solicitouAlteracaoFormulario"],
    ["alteracao_horario", "solicitouAlteracaoHorario"],
  ])("a coluna %s liga só a etiqueta %s", async (coluna, etiqueta) => {
    query.mockResolvedValueOnce([[professorDoBanco({ [coluna]: 1 })]]).mockResolvedValueOnce([[]]);
    const res = criarRes();

    await dadosProfessor(criarReq(params), res);

    const { professor } = res.json.mock.calls[0][0];
    expect({
      respostaPendente: professor.respostaPendente,
      solicitouAlteracaoFormulario: professor.solicitouAlteracaoFormulario,
      solicitouAlteracaoHorario: professor.solicitouAlteracaoHorario,
    }).toEqual({
      respostaPendente: false,
      solicitouAlteracaoFormulario: false,
      solicitouAlteracaoHorario: false,
      [etiqueta]: true,
    });
  });

  test("id_resposta igual a 0 ainda conta como respondido (só null não conta)", async () => {
    query
      .mockResolvedValueOnce([[professorDoBanco()]])
      .mockResolvedValueOnce([[formularioDoBanco({ id_resposta: 0, status_resposta: "ENVIADA" })]]);
    const res = criarRes();

    await dadosProfessor(criarReq(params), res);

    expect(res.json.mock.calls[0][0].formularios[0].respondido).toBe(true);
  });

  test("professor sem formulários: lista vazia", async () => {
    query.mockResolvedValueOnce([[professorDoBanco()]]).mockResolvedValueOnce([[]]);
    const res = criarRes();

    await dadosProfessor(criarReq(params), res);

    expect(res.json.mock.calls[0][0].formularios).toEqual([]);
  });

  test.each([
    ["a conferência do vínculo", 0],
    ["a consulta dos formulários", 1],
  ])("erro em %s: 500 e registra no console", async (_nome, posicaoDaFalha) => {
    const falha = new Error("banco caiu");
    const respostas = [[[professorDoBanco()]], [[]]];
    respostas.forEach((resposta, i) => {
      if (i === posicaoDaFalha) query.mockRejectedValueOnce(falha);
      else query.mockResolvedValueOnce(resposta);
    });
    const res = criarRes();

    await dadosProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao buscar o professor" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao buscar professor:", falha);
  });
});

// =====================================================================
// 3. verRespostaProfessor (CU-012)
// =====================================================================
describe("verRespostaProfessor", () => {
  const params = { idProfessor: "9", idFormulario: "5" };

  const respostaDoBanco = (extra: any = {}) => ({
    id_resposta: 30,
    status: "ENVIADA",
    data_envio: "2026-12-02T10:00:00.000Z",
    nome_formulario: "Disponibilidade 2027/1",
    ...extra,
  });

  test("professor sem vínculo: 404 e só a conferência do vínculo é consultada", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await verRespostaProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Professor não encontrado" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["texto", "abc"],
    ["decimal", "2.5"],
  ])("id do formulário inválido (%s): 404 'Formulário não encontrado' sem consultar a resposta", async (_nome, idFormulario) => {
    query.mockResolvedValueOnce([[professorDoBanco()]]);
    const res = criarRes();

    await verRespostaProfessor(criarReq({ idProfessor: "9", idFormulario }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Formulário não encontrado" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test("professor inválido e formulário inválido: vale a mensagem do professor", async () => {
    const res = criarRes();

    await verRespostaProfessor(criarReq({ idProfessor: "abc", idFormulario: "abc" }), res);

    expect(res.json).toHaveBeenCalledWith({ error: "Professor não encontrado" });
  });

  test("busca a resposta pelo formulário, pelo professor e só entre os formulários do administrador", async () => {
    query.mockResolvedValueOnce([[professorDoBanco()]]).mockResolvedValueOnce([[]]);

    await verRespostaProfessor(criarReq(params), criarRes(42));

    expect(query.mock.calls[0][1]).toEqual([42, 9]);
    expect(query.mock.calls[1][1]).toEqual([5, 9, 42]);
    const sql = sqlDe(query, 1);
    expect(sql).toContain("FROM resposta_formulario r");
    expect(sql).toContain("r.id_formulario = ?");
    expect(sql).toContain("r.id_professor = ?");
    expect(sql).toContain("f.id_admin = ?");
  });

  test("professor ainda não respondeu: 404 e não monta os detalhes (CU-012 A1)", async () => {
    query.mockResolvedValueOnce([[professorDoBanco()]]).mockResolvedValueOnce([[]]);
    const res = criarRes();

    await verRespostaProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "O professor não enviou resposta para este formulário" });
    expect(montarDetalhesResposta).not.toHaveBeenCalled();
  });

  test("com resposta: devolve formulário, status, data de envio e os detalhes da resposta", async () => {
    const detalhes = {
      disponibilidades: [{ diaSemana: "SEGUNDA", disponivel: true }],
      preferenciasTurno: [{ diaSemana: "SEGUNDA", nota: 5 }],
      interesses: [{ idMateria: 100, nota: 4 }],
    };
    query.mockResolvedValueOnce([[professorDoBanco()]]).mockResolvedValueOnce([[respostaDoBanco()]]);
    montarDetalhesResposta.mockResolvedValueOnce(detalhes);
    const res = criarRes();

    await verRespostaProfessor(criarReq(params), res);

    expect(montarDetalhesResposta).toHaveBeenCalledTimes(1);
    expect(montarDetalhesResposta).toHaveBeenCalledWith(30);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      formulario: "Disponibilidade 2027/1",
      status: "ENVIADA",
      dataEnvio: "2026-12-02T10:00:00.000Z",
      ...detalhes,
    });
  });

  test("os detalhes são pedidos com o id da resposta encontrada", async () => {
    query
      .mockResolvedValueOnce([[professorDoBanco()]])
      .mockResolvedValueOnce([[respostaDoBanco({ id_resposta: 321 })]]);
    montarDetalhesResposta.mockResolvedValueOnce({});

    await verRespostaProfessor(criarReq(params), criarRes());

    expect(montarDetalhesResposta).toHaveBeenCalledWith(321);
  });

  test.each([
    ["a conferência do vínculo", 0],
    ["a busca da resposta", 1],
  ])("erro em %s: 500 e registra no console", async (_nome, posicaoDaFalha) => {
    const falha = new Error("banco caiu");
    const respostas = [[[professorDoBanco()]], [[respostaDoBanco()]]];
    respostas.forEach((resposta, i) => {
      if (i === posicaoDaFalha) query.mockRejectedValueOnce(falha);
      else query.mockResolvedValueOnce(resposta);
    });
    montarDetalhesResposta.mockResolvedValue({});
    const res = criarRes();

    await verRespostaProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao buscar a resposta do professor" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao buscar resposta do professor:", falha);
  });

  test("erro ao montar os detalhes: 500 (nada é devolvido pela metade)", async () => {
    const falha = new Error("falha nos detalhes");
    query.mockResolvedValueOnce([[professorDoBanco()]]).mockResolvedValueOnce([[respostaDoBanco()]]);
    montarDetalhesResposta.mockRejectedValueOnce(falha);
    const res = criarRes();

    await verRespostaProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao buscar a resposta do professor" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao buscar resposta do professor:", falha);
  });
});

// =====================================================================
// 4. verHorarioProfessor (CU-013)
// =====================================================================
describe("verHorarioProfessor", () => {
  const params = { idProfessor: "9" };
  const aulaPrevia = { idAula: 1, materia: "Algoritmos" };
  const aulaDefinitiva = { idAula: 2, materia: "Banco de Dados" };

  test("professor sem vínculo: 404 e as aulas não são buscadas", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await verHorarioProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Professor não encontrado" });
    expect(buscarAulasDoProfessor).not.toHaveBeenCalled();
  });

  test("id do professor inválido: 404 sem consultar o banco", async () => {
    const res = criarRes();

    await verHorarioProfessor(criarReq({ idProfessor: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(query).not.toHaveBeenCalled();
    expect(buscarAulasDoProfessor).not.toHaveBeenCalled();
  });

  test("busca a prévia e depois o definitivo, do professor e do administrador logado", async () => {
    query.mockResolvedValueOnce([[professorDoBanco()]]);
    buscarAulasDoProfessor.mockResolvedValue([]);

    await verHorarioProfessor(criarReq(params), criarRes(42));

    expect(buscarAulasDoProfessor).toHaveBeenCalledTimes(2);
    expect(buscarAulasDoProfessor).toHaveBeenNthCalledWith(1, 9, "PREVIA", 42);
    expect(buscarAulasDoProfessor).toHaveBeenNthCalledWith(2, 9, "DEFINITIVO", 42);
  });

  test("devolve as duas listas", async () => {
    query.mockResolvedValueOnce([[professorDoBanco()]]);
    buscarAulasDoProfessor.mockResolvedValueOnce([aulaPrevia]).mockResolvedValueOnce([aulaDefinitiva]);
    const res = criarRes();

    await verHorarioProfessor(criarReq(params), res);

    expect(res.json).toHaveBeenCalledWith({ previa: [aulaPrevia], definitivo: [aulaDefinitiva] });
    expect(res.status).not.toHaveBeenCalled();
  });

  test("só prévia: devolve as listas, sem mensagem", async () => {
    query.mockResolvedValueOnce([[professorDoBanco()]]);
    buscarAulasDoProfessor.mockResolvedValueOnce([aulaPrevia]).mockResolvedValueOnce([]);
    const res = criarRes();

    await verHorarioProfessor(criarReq(params), res);

    expect(res.json).toHaveBeenCalledWith({ previa: [aulaPrevia], definitivo: [] });
    expect(res.json.mock.calls[0][0]).not.toHaveProperty("message");
  });

  test("só definitivo: devolve as listas, sem mensagem", async () => {
    query.mockResolvedValueOnce([[professorDoBanco()]]);
    buscarAulasDoProfessor.mockResolvedValueOnce([]).mockResolvedValueOnce([aulaDefinitiva]);
    const res = criarRes();

    await verHorarioProfessor(criarReq(params), res);

    expect(res.json).toHaveBeenCalledWith({ previa: [], definitivo: [aulaDefinitiva] });
    expect(res.json.mock.calls[0][0]).not.toHaveProperty("message");
  });

  test("sem nenhuma aula: listas vazias e mensagem (CU-013 A1)", async () => {
    query.mockResolvedValueOnce([[professorDoBanco()]]);
    buscarAulasDoProfessor.mockResolvedValue([]);
    const res = criarRes();

    await verHorarioProfessor(criarReq(params), res);

    expect(res.json).toHaveBeenCalledWith({
      previa: [],
      definitivo: [],
      message: "Não existem aulas atribuídas a este professor",
    });
  });

  test("erro ao conferir o vínculo: 500 e registra no console", async () => {
    const falha = new Error("banco caiu");
    query.mockRejectedValueOnce(falha);
    const res = criarRes();

    await verHorarioProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao buscar o horário do professor" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao buscar horário do professor:", falha);
  });

  test.each([
    ["a prévia", 0],
    ["o definitivo", 1],
  ])("erro ao buscar %s: 500 (nada é devolvido pela metade)", async (_nome, posicaoDaFalha) => {
    query.mockResolvedValueOnce([[professorDoBanco()]]);
    [0, 1].forEach((i) => {
      if (i === posicaoDaFalha) buscarAulasDoProfessor.mockRejectedValueOnce(new Error("falha"));
      else buscarAulasDoProfessor.mockResolvedValueOnce([aulaPrevia]);
    });
    const res = criarRes();

    await verHorarioProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao buscar o horário do professor" });
  });
});

// =====================================================================
// 5. listarSolicitacoesProfessor (RF 8.9)
// =====================================================================
describe("listarSolicitacoesProfessor", () => {
  const params = { idProfessor: "9" };

  const doFormulario = (extra: any = {}) => ({
    id_solicitacao: 11,
    motivo: "Errei um horário",
    status: "PENDENTE",
    data_solicitacao: "2026-12-03T09:00:00.000Z",
    data_analise: null,
    id_formulario: 5,
    nome_formulario: "Disponibilidade 2027/1",
    ...extra,
  });

  const doHorario = (extra: any = {}) => ({
    id_solicitacao: 21,
    id_geracao: 8,
    numero_versao: 2,
    status_geracao: "PREVIA",
    semestre: "1º semestre",
    id_aula: 70,
    materia: "Algoritmos",
    dia_semana: "SEGUNDA",
    numero_aula: 3,
    turno: "MANHA",
    posicao: "3", // o MySQL devolve a soma como texto
    turma: "A",
    numero_semestre: 1,
    motivo: "Quero trocar de dia",
    status: "PENDENTE",
    data_envio: "2026-12-04T09:00:00.000Z",
    data_leitura: null,
    resposta: null,
    ...extra,
  });

  test("professor sem vínculo: 404 e as listas não são consultadas", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await listarSolicitacoesProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Professor não encontrado" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test("id do professor inválido: 404 sem consultar o banco", async () => {
    const res = criarRes();

    await listarSolicitacoesProfessor(criarReq({ idProfessor: "abc" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(query).not.toHaveBeenCalled();
  });

  test("os pedidos do formulário são filtrados pelo professor e pelo administrador, do mais novo ao mais antigo", async () => {
    query
      .mockResolvedValueOnce([[professorDoBanco()]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]]);

    await listarSolicitacoesProfessor(criarReq(params), criarRes(42));

    expect(query.mock.calls[1][1]).toEqual([9, 42]);
    const sql = sqlDe(query, 1);
    expect(sql).toContain("FROM solicitacao_alteracao_resposta s");
    expect(sql).toContain("r.id_professor = ?");
    expect(sql).toContain("f.id_admin = ?");
    expect(sql).toContain("ORDER BY s.data_solicitacao DESC");
  });

  test("os pedidos do horário são filtrados pelo professor e pelo administrador, do mais novo ao mais antigo", async () => {
    query
      .mockResolvedValueOnce([[professorDoBanco()]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]]);

    await listarSolicitacoesProfessor(criarReq(params), criarRes(42));

    expect(query.mock.calls[2][1]).toEqual([9, 42]);
    const sql = sqlDe(query, 2);
    expect(sql).toContain("FROM solicitacao_alteracao_horario sh");
    expect(sql).toContain("sh.id_professor = ?");
    expect(sql).toContain("g.id_admin = ?");
    expect(sql).toContain("LEFT JOIN aula_alocada a");
    expect(sql).toContain("ORDER BY sh.data_envio DESC");
  });

  test("sem pedidos: as duas listas vazias", async () => {
    query
      .mockResolvedValueOnce([[professorDoBanco()]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[]]);
    const res = criarRes();

    await listarSolicitacoesProfessor(criarReq(params), res);

    expect(res.json).toHaveBeenCalledWith({ formulario: [], horario: [] });
    expect(res.status).not.toHaveBeenCalled();
  });

  test("monta os pedidos do formulário", async () => {
    query
      .mockResolvedValueOnce([[professorDoBanco()]])
      .mockResolvedValueOnce([
        [
          doFormulario(),
          doFormulario({
            id_solicitacao: 10,
            status: "APROVADA",
            data_analise: "2026-12-05T09:00:00.000Z",
            motivo: "Outro motivo",
            resposta: "Pode reenviar",
          }),
        ],
      ])
      .mockResolvedValueOnce([[]]);
    const res = criarRes();

    await listarSolicitacoesProfessor(criarReq(params), res);

    expect(res.json.mock.calls[0][0].formulario).toEqual([
      {
        id: 11,
        idFormulario: 5,
        formulario: "Disponibilidade 2027/1",
        motivo: "Errei um horário",
        status: "PENDENTE",
        dataSolicitacao: "2026-12-03T09:00:00.000Z",
        dataAnalise: null,
        resposta: null, // pendente: ainda sem resposta do administrador
      },
      {
        id: 10,
        idFormulario: 5,
        formulario: "Disponibilidade 2027/1",
        motivo: "Outro motivo",
        status: "APROVADA",
        dataSolicitacao: "2026-12-03T09:00:00.000Z",
        dataAnalise: "2026-12-05T09:00:00.000Z",
        resposta: "Pode reenviar", // a mensagem da notificação da decisão
      },
    ]);
  });

  test("monta os pedidos do horário, com os dados da aula", async () => {
    query
      .mockResolvedValueOnce([[professorDoBanco()]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[doHorario()]]);
    const res = criarRes();

    await listarSolicitacoesProfessor(criarReq(params), res);

    expect(res.json.mock.calls[0][0].horario).toEqual([
      {
        id: 21,
        idGeracao: 8,
        versao: 2,
        statusGeracao: "PREVIA",
        semestre: "1º semestre",
        aula: {
          idAula: 70,
          materia: "Algoritmos",
          dia: "SEGUNDA",
          aula: 3,
          turno: "MANHA",
          posicao: 3,
          turma: { nome: "A", numeroSemestre: 1 },
        },
        motivo: "Quero trocar de dia",
        status: "PENDENTE",
        dataEnvio: "2026-12-04T09:00:00.000Z",
        dataLeitura: null,
        resposta: null,
      },
    ]);
  });

  test("pedido de horário sem aula específica (id_aula nulo): aula = null", async () => {
    query
      .mockResolvedValueOnce([[professorDoBanco()]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([
        [doHorario({ id_aula: null, materia: null, dia_semana: null, numero_aula: null })],
      ]);
    const res = criarRes();

    await listarSolicitacoesProfessor(criarReq(params), res);

    expect(res.json.mock.calls[0][0].horario[0].aula).toBeNull();
  });

  test("pedido de horário lido: devolve quando foi lido e a resposta do administrador (RF 9.5)", async () => {
    query
      .mockResolvedValueOnce([[professorDoBanco()]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[doHorario({ data_leitura: "2026-12-05T10:00:00.000Z", resposta: "Vou ajustar" })]]);
    const res = criarRes();

    await listarSolicitacoesProfessor(criarReq(params), res);

    const [pedido] = res.json.mock.calls[0][0].horario;
    expect(pedido.dataLeitura).toBe("2026-12-05T10:00:00.000Z");
    expect(pedido.resposta).toBe("Vou ajustar");
  });

  test.each([
    ["a conferência do vínculo", 0],
    ["a lista de pedidos do formulário", 1],
    ["a lista de pedidos do horário", 2],
  ])("erro em %s: 500 e registra no console", async (_nome, posicaoDaFalha) => {
    const falha = new Error("banco caiu");
    const respostas = [[[professorDoBanco()]], [[]], [[]]];
    respostas.forEach((resposta, i) => {
      if (i === posicaoDaFalha) query.mockRejectedValueOnce(falha);
      else query.mockResolvedValueOnce(resposta);
    });
    const res = criarRes();

    await listarSolicitacoesProfessor(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao listar as solicitações do professor" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao listar solicitações do professor:", falha);
  });
});

// =====================================================================
// 6. verSolicitacaoFormulario (CU-056)
// =====================================================================
describe("verSolicitacaoFormulario", () => {
  const params = { idSolicitacao: "9" };

  const solicitacaoDoBanco = (extra: any = {}) => ({
    id_solicitacao: 9,
    id_resposta: 30,
    motivo: "Errei um horário",
    status: "PENDENTE",
    data_solicitacao: "2026-12-03T09:00:00.000Z",
    data_analise: null,
    id_formulario: 5,
    nome_formulario: "Disponibilidade 2027/1",
    id_professor: 12,
    nome_professor: "Maria Souza",
    email_professor: "maria@escola.com",
    ...extra,
  });

  test("busca pelo id do pedido (convertido em número) e só entre os formulários do administrador logado", async () => {
    query.mockResolvedValueOnce([[solicitacaoDoBanco()]]);

    await verSolicitacaoFormulario(criarReq(params), criarRes(42));

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([9, 42]);
    const sql = sqlDe(query, 0);
    expect(sql).toContain("FROM solicitacao_alteracao_resposta s");
    expect(sql).toContain("s.id_solicitacao = ?");
    expect(sql).toContain("f.id_admin = ?");
  });

  test("pedido inexistente ou de outro administrador: 404", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await verSolicitacaoFormulario(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Solicitação não encontrada" });
  });

  test.each([
    ["texto", "abc"],
    ["decimal", "1.5"],
  ])("id do pedido inválido (%s): 404 sem consultar o banco", async (_nome, idSolicitacao) => {
    const res = criarRes();

    await verSolicitacaoFormulario(criarReq({ idSolicitacao }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Solicitação não encontrada" });
    expect(query).not.toHaveBeenCalled();
  });

  test("monta o pedido com o formulário e o professor", async () => {
    query.mockResolvedValueOnce([[solicitacaoDoBanco()]]);
    const res = criarRes();

    await verSolicitacaoFormulario(criarReq(params), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      solicitacao: {
        id: 9,
        motivo: "Errei um horário",
        status: "PENDENTE",
        dataSolicitacao: "2026-12-03T09:00:00.000Z",
        dataAnalise: null,
        formulario: { id: 5, nome: "Disponibilidade 2027/1" },
        professor: { id: 12, nome: "Maria Souza", email: "maria@escola.com" },
      },
    });
  });

  test("pedido já analisado mostra o status e a data da análise", async () => {
    query.mockResolvedValueOnce([
      [solicitacaoDoBanco({ status: "REJEITADA", data_analise: "2026-12-05T09:00:00.000Z" })],
    ]);
    const res = criarRes();

    await verSolicitacaoFormulario(criarReq(params), res);

    const { solicitacao } = res.json.mock.calls[0][0];
    expect(solicitacao.status).toBe("REJEITADA");
    expect(solicitacao.dataAnalise).toBe("2026-12-05T09:00:00.000Z");
  });

  test("erro no banco: 500 e registra no console", async () => {
    const falha = new Error("banco caiu");
    query.mockRejectedValueOnce(falha);
    const res = criarRes();

    await verSolicitacaoFormulario(criarReq(params), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao buscar a solicitação" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao buscar solicitação:", falha);
  });
});

// =====================================================================
// 7. decidirSolicitacaoFormulario (CU-037)
// =====================================================================
describe("decidirSolicitacaoFormulario", () => {
  const params = { idSolicitacao: "9" };

  const SOLICITACAO = {
    id_solicitacao: 9,
    id_resposta: 30,
    motivo: "Errei um horário",
    status: "PENDENTE",
    data_solicitacao: "2026-12-03T09:00:00.000Z",
    data_analise: null,
    id_formulario: 5,
    nome_formulario: "Disponibilidade 2027/1",
    id_professor: 12,
    nome_professor: "Maria Souza",
    email_professor: "maria@escola.com",
  };

  async function decidir(body: any, res = criarRes(), idParams: any = params) {
    await decidirSolicitacaoFormulario(criarReq(idParams, body), res);
    return res;
  }

  // Banco: o pedido é encontrado e a transação corre bem (o UPDATE afeta 1 linha)
  function bancoOk() {
    query.mockResolvedValueOnce([[SOLICITACAO]]);
    getConnection.mockResolvedValue(conexao);
    conexao.query.mockResolvedValue([{ affectedRows: 1 }]);
  }

  // Faz a consulta de número "n" da transação falhar
  function conexaoFalhaNaConsulta(n: number, falha: Error) {
    query.mockResolvedValueOnce([[SOLICITACAO]]);
    getConnection.mockResolvedValue(conexao);
    let chamada = 0;
    conexao.query.mockImplementation(async () => {
      if (chamada++ === n) throw falha;
      return [{ affectedRows: 1 }];
    });
  }

  // -------------------------------------------------------------------
  // 7.1 Validação do corpo (antes de qualquer consulta)
  // -------------------------------------------------------------------
  describe("validação", () => {
    test.each([
      ["ausente", undefined],
      ["nula", null],
      ["em minúsculas", "aprovada"],
      ["no feminino errado", "APROVADO"],
      ["outro texto", "TALVEZ"],
      ["número", 1],
      ["vazia", ""],
    ])("decisão %s: 400 e nenhuma consulta", async (_nome, decisao) => {
      const res = await decidir({ decisao, resposta: "texto" });

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Decisão inválida; use APROVADA ou REJEITADA" });
      expect(query).not.toHaveBeenCalled();
      expect(getConnection).not.toHaveBeenCalled();
    });

    test.each([
      ["ausente", {}],
      ["vazio", { resposta: "" }],
      ["só espaços", { resposta: "   " }],
      ["não é texto (número)", { resposta: 123 }],
      ["nulo", { resposta: null }],
    ])("recusar com o texto %s é aceito: a resposta é opcional (passa para a consulta do pedido)", async (_nome, extra) => {
      query.mockResolvedValueOnce([[]]); // pedido não encontrado: prova que a validação passou

      const res = await decidir({ decisao: "REJEITADA", ...extra });

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).toHaveBeenCalledTimes(1);
    });

    test("aprovar não exige texto de resposta (passa para a consulta do pedido)", async () => {
      query.mockResolvedValueOnce([[]]); // pedido não encontrado: prova que a validação passou

      const res = await decidir({ decisao: "APROVADA" });

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).toHaveBeenCalledTimes(1);
    });

    test("aprovar com resposta que não é texto: ela é ignorada (passa para a consulta do pedido)", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await decidir({ decisao: "APROVADA", resposta: 123 });

      expect(res.status).toHaveBeenCalledWith(404);
    });

    test("resposta com 501 caracteres: 400", async () => {
      const res = await decidir({ decisao: "REJEITADA", resposta: "a".repeat(501) });

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "A resposta deve ter no máximo 500 caracteres" });
      expect(query).not.toHaveBeenCalled();
    });

    test("o limite de 500 também vale para aprovar", async () => {
      const res = await decidir({ decisao: "APROVADA", resposta: "a".repeat(501) });

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "A resposta deve ter no máximo 500 caracteres" });
    });

    test.each(["APROVADA", "REJEITADA"])("resposta com exatamente 500 caracteres (%s) é aceita", async (decisao) => {
      query.mockResolvedValueOnce([[]]);

      const res = await decidir({ decisao, resposta: "a".repeat(500) });

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).toHaveBeenCalledTimes(1);
    });

    test("os espaços das pontas não contam no limite (500 letras + espaços é aceito)", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await decidir({ decisao: "REJEITADA", resposta: `  ${"a".repeat(500)}  ` });

      expect(res.status).toHaveBeenCalledWith(404);
    });

    test("decisão inválida vale mais que os outros erros (vem primeiro)", async () => {
      const res = await decidir({ decisao: "TALVEZ", resposta: "a".repeat(600) });

      expect(res.json).toHaveBeenCalledWith({ error: "Decisão inválida; use APROVADA ou REJEITADA" });
    });

    test("só espaços contam como sem texto, e não como texto longo demais", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await decidir({ decisao: "REJEITADA", resposta: " ".repeat(600) });

      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  // -------------------------------------------------------------------
  // 7.2 Acesso ao pedido
  // -------------------------------------------------------------------
  describe("acesso ao pedido", () => {
    test("pedido inexistente ou de outro administrador: 404 e nenhuma conexão é aberta", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await decidir({ decisao: "APROVADA" });

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Solicitação não encontrada" });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("id do pedido inválido: 404 sem consultar o banco", async () => {
      const res = await decidir({ decisao: "APROVADA" }, criarRes(), { idSolicitacao: "abc" });

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).not.toHaveBeenCalled();
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("busca o pedido pelo id (número) e pelo administrador logado", async () => {
      bancoOk();

      await decidir({ decisao: "APROVADA" }, criarRes(42));

      expect(query.mock.calls[0][1]).toEqual([9, 42]);
      expect(sqlDe(query, 0)).toContain("f.id_admin = ?");
    });

    test("erro ao buscar o pedido: 500, sem abrir conexão", async () => {
      const falha = new Error("banco caiu");
      query.mockRejectedValueOnce(falha);

      const res = await decidir({ decisao: "APROVADA" });

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao registrar a decisão" });
      expect(erroConsole).toHaveBeenCalledWith("Erro ao decidir solicitação:", falha);
      expect(getConnection).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------
  // 7.3 Pedido já analisado (CU-037 A1)
  // -------------------------------------------------------------------
  describe("pedido já analisado", () => {
    test.each(["APROVADA", "REJEITADA"])("decidir (%s) algo que não está mais pendente: 409, rollback e nenhuma outra gravação", async (decisao) => {
      query.mockResolvedValueOnce([[SOLICITACAO]]);
      getConnection.mockResolvedValue(conexao);
      conexao.query.mockResolvedValueOnce([{ affectedRows: 0 }]);

      const res = await decidir({ decisao, resposta: "motivo" });

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({ error: "Esta solicitação já foi analisada" });
      expect(conexao.query).toHaveBeenCalledTimes(1);
      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(conexao.release).toHaveBeenCalledTimes(1);
    });
  });

  // -------------------------------------------------------------------
  // 7.4 Aprovar
  // -------------------------------------------------------------------
  describe("aprovar", () => {
    test("responde 200 com 'Solicitação aprovada'", async () => {
      bancoOk();

      const res = await decidir({ decisao: "APROVADA" });

      expect(res.status).not.toHaveBeenCalled();
      // a resposta devolvida é a mesma mensagem gravada na notificação (a tela mostra o mesmo texto ao recarregar)
      expect(res.json).toHaveBeenCalledWith({
        message: "Solicitação aprovada",
        resposta: 'Sua solicitação de alteração do formulário "Disponibilidade 2027/1" foi aprovada. Você já pode reenviar a resposta.',
      });
    });

    test("faz 4 gravações, na ordem: pedido, resposta, notificação, auditoria", async () => {
      bancoOk();

      await decidir({ decisao: "APROVADA" });

      expect(conexao.query).toHaveBeenCalledTimes(4);
      expect(sqlDe(conexao.query, 0)).toContain("UPDATE solicitacao_alteracao_resposta");
      expect(sqlDe(conexao.query, 1)).toContain("UPDATE resposta_formulario");
      expect(sqlDe(conexao.query, 2)).toContain("INSERT INTO notificacao");
      expect(sqlDe(conexao.query, 3)).toContain("INSERT INTO registro_auditoria");
    });

    test("o pedido só é decidido se ainda estiver PENDENTE, e guarda quem analisou e quando", async () => {
      bancoOk();

      await decidir({ decisao: "APROVADA" }, criarRes(42));

      const sql = sqlDe(conexao.query, 0);
      expect(sql).toContain("SET status = ?");
      expect(sql).toContain("id_admin_analise = ?");
      expect(sql).toContain("data_analise = NOW()");
      expect(sql).toContain("WHERE id_solicitacao = ? AND status = 'PENDENTE'");
      expect(conexao.query.mock.calls[0][1]).toEqual(["APROVADA", 42, 9]);
    });

    test("libera a resposta do professor para reenvio", async () => {
      bancoOk();

      await decidir({ decisao: "APROVADA" });

      expect(sqlDe(conexao.query, 1)).toContain("SET status = 'LIBERADA_PARA_ALTERACAO'");
      expect(sqlDe(conexao.query, 1)).toContain("WHERE id_resposta = ?");
      expect(conexao.query.mock.calls[1][1]).toEqual([30]);
    });

    test("notificação ao professor com texto padrão que cita o nome do formulário", async () => {
      bancoOk();

      await decidir({ decisao: "APROVADA" });

      expect(conexao.query.mock.calls[2][1]).toEqual([
        12,
        "Solicitação de alteração aprovada",
        'Sua solicitação de alteração do formulário "Disponibilidade 2027/1" foi aprovada. Você já pode reenviar a resposta.',
        9,
      ]);
    });

    test("notificação com o texto digitado pelo administrador (sem os espaços das pontas)", async () => {
      bancoOk();

      await decidir({ decisao: "APROVADA", resposta: "  Pode reenviar até sexta.  " });

      expect(conexao.query.mock.calls[2][1][2]).toBe("Pode reenviar até sexta.");
    });

    test("a mensagem da notificação nunca passa de 500 caracteres (nome de formulário gigante)", async () => {
      query.mockResolvedValueOnce([[{ ...SOLICITACAO, nome_formulario: "x".repeat(600) }]]);
      getConnection.mockResolvedValue(conexao);
      conexao.query.mockResolvedValue([{ affectedRows: 1 }]);

      await decidir({ decisao: "APROVADA" });

      const mensagem = conexao.query.mock.calls[2][1][2];
      expect(mensagem).toHaveLength(500);
      expect(mensagem.startsWith("Sua solicitação de alteração do formulário")).toBe(true);
    });

    test("a notificação é do tipo SOLICITACAO_DECIDIDA e aponta para o pedido", async () => {
      bancoOk();

      await decidir({ decisao: "APROVADA" });

      const sql = sqlDe(conexao.query, 2);
      expect(sql).toContain("'SOLICITACAO_DECIDIDA'");
      expect(sql).toContain("'SOLICITACAO_ALTERACAO_RESPOSTA'");
      expect(sql).toContain("data_envio");
      expect(sql).toContain("NOW()");
    });

    test("auditoria (RNF 2): quem decidiu, qual pedido e a decisão", async () => {
      bancoOk();

      await decidir({ decisao: "APROVADA" }, criarRes(42));

      const sql = sqlDe(conexao.query, 3);
      expect(sql).toContain("'DECIDIR_SOLICITACAO_FORMULARIO'");
      expect(sql).toContain("'solicitacao_alteracao_resposta'");
      expect(conexao.query.mock.calls[3][1]).toEqual([42, 9, '{"decisao":"APROVADA"}']);
    });

    test("transação: begin → gravações → commit → release, sem rollback", async () => {
      bancoOk();

      await decidir({ decisao: "APROVADA" });

      expect(conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.rollback).not.toHaveBeenCalled();
      expect(conexao.beginTransaction.mock.invocationCallOrder[0]).toBeLessThan(
        Math.min(...conexao.query.mock.invocationCallOrder)
      );
      expect(Math.max(...conexao.query.mock.invocationCallOrder)).toBeLessThan(
        conexao.commit.mock.invocationCallOrder[0]
      );
      expect(conexao.commit.mock.invocationCallOrder[0]).toBeLessThan(conexao.release.mock.invocationCallOrder[0]);
    });
  });

  // -------------------------------------------------------------------
  // 7.5 Recusar
  // -------------------------------------------------------------------
  describe("recusar", () => {
    test("responde 200 com 'Solicitação recusada'", async () => {
      bancoOk();

      const res = await decidir({ decisao: "REJEITADA", resposta: "Fora do prazo" });

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({ message: "Solicitação recusada", resposta: "Fora do prazo" });
    });

    test("faz 3 gravações, na ordem: pedido, notificação, auditoria (a resposta do professor não é liberada)", async () => {
      bancoOk();

      await decidir({ decisao: "REJEITADA", resposta: "Fora do prazo" });

      expect(conexao.query).toHaveBeenCalledTimes(3);
      expect(sqlDe(conexao.query, 0)).toContain("UPDATE solicitacao_alteracao_resposta");
      expect(sqlDe(conexao.query, 1)).toContain("INSERT INTO notificacao");
      expect(sqlDe(conexao.query, 2)).toContain("INSERT INTO registro_auditoria");
      const todos = conexao.query.mock.calls.map((c: any) => String(c[0]));
      expect(todos.some((s: string) => s.includes("LIBERADA_PARA_ALTERACAO"))).toBe(false);
    });

    test("o pedido é gravado com a decisão REJEITADA", async () => {
      bancoOk();

      await decidir({ decisao: "REJEITADA", resposta: "Fora do prazo" }, criarRes(42));

      expect(conexao.query.mock.calls[0][1]).toEqual(["REJEITADA", 42, 9]);
    });

    test("notificação com o motivo digitado e título de recusa", async () => {
      bancoOk();

      await decidir({ decisao: "REJEITADA", resposta: "  Fora do prazo  " });

      expect(conexao.query.mock.calls[1][1]).toEqual([
        12,
        "Solicitação de alteração recusada",
        "Fora do prazo",
        9,
      ]);
    });

    test("recusar sem texto: notificação e resposta com a mensagem padrão de recusa", async () => {
      bancoOk();

      const res = await decidir({ decisao: "REJEITADA" });

      const padrao = 'Sua solicitação de alteração do formulário "Disponibilidade 2027/1" foi recusada.';
      expect(conexao.query.mock.calls[1][1][2]).toBe(padrao);
      expect(res.json).toHaveBeenCalledWith({ message: "Solicitação recusada", resposta: padrao });
    });

    test("auditoria registra a decisão REJEITADA", async () => {
      bancoOk();

      await decidir({ decisao: "REJEITADA", resposta: "Fora do prazo" }, criarRes(42));

      expect(conexao.query.mock.calls[2][1]).toEqual([42, 9, '{"decisao":"REJEITADA"}']);
    });

    test("transação: begin → gravações → commit → release, sem rollback", async () => {
      bancoOk();

      await decidir({ decisao: "REJEITADA", resposta: "Fora do prazo" });

      expect(conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.rollback).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------
  // 7.6 Falhas durante a transação
  // -------------------------------------------------------------------
  describe("falhas durante a transação", () => {
    test.each([
      ["UPDATE do pedido", 0],
      ["UPDATE da resposta do professor", 1],
      ["INSERT da notificação", 2],
      ["INSERT da auditoria", 3],
    ])("erro no %s (aprovar): rollback, release, nenhum commit e 500", async (_nome, posicao) => {
      const falha = new Error("falha na gravação");
      conexaoFalhaNaConsulta(posicao, falha);

      const res = await decidir({ decisao: "APROVADA" });

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao registrar a decisão" });
      expect(erroConsole).toHaveBeenCalledWith("Erro ao decidir solicitação:", falha);
    });

    test.each([
      ["UPDATE do pedido", 0],
      ["INSERT da notificação", 1],
      ["INSERT da auditoria", 2],
    ])("erro no %s (recusar): rollback, release, nenhum commit e 500", async (_nome, posicao) => {
      const falha = new Error("falha na gravação");
      conexaoFalhaNaConsulta(posicao, falha);

      const res = await decidir({ decisao: "REJEITADA", resposta: "Fora do prazo" });

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro no commit: rollback, release e 500 (sem responder sucesso)", async () => {
      bancoOk();
      conexao.commit.mockRejectedValueOnce(new Error("commit falhou"));

      const res = await decidir({ decisao: "APROVADA" });

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).not.toHaveBeenCalledWith({ message: "Solicitação aprovada" });
    });

    test("erro ao iniciar a transação: rollback, release e 500", async () => {
      bancoOk();
      conexao.beginTransaction.mockRejectedValueOnce(new Error("sem transação"));

      const res = await decidir({ decisao: "APROVADA" });

      expect(conexao.query).not.toHaveBeenCalled();
      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("se o próprio rollback falhar, a conexão ainda é liberada e a resposta é 500", async () => {
      conexaoFalhaNaConsulta(1, new Error("falha na gravação"));
      conexao.rollback.mockRejectedValueOnce(new Error("rollback falhou"));

      const res = await decidir({ decisao: "APROVADA" });

      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao pegar a conexão: 500 e nada para liberar", async () => {
      const falha = new Error("sem conexões");
      query.mockResolvedValueOnce([[SOLICITACAO]]);
      getConnection.mockRejectedValueOnce(falha);

      const res = await decidir({ decisao: "APROVADA" });

      expect(res.status).toHaveBeenCalledWith(500);
      expect(erroConsole).toHaveBeenCalledWith("Erro ao decidir solicitação:", falha);
      expect(conexao.beginTransaction).not.toHaveBeenCalled();
      expect(conexao.release).not.toHaveBeenCalled();
    });
  });
});

// =====================================================================
// 8. alterarStatusConta (CU-008, RN-01)
// =====================================================================
describe("marcarSolicitacaoHorarioComoLida", () => {
  const params = { idSolicitacao: "21" };

  async function marcar(body: any = {}, res = criarRes(), idParams: any = params) {
    await marcarSolicitacaoHorarioComoLida(criarReq(idParams, body), res);
    return res;
  }

  // Banco: o pedido é do administrador, ainda não foi lido e o UPDATE grava
  function bancoOk() {
    query.mockResolvedValueOnce([[{ data_leitura: null }]]).mockResolvedValueOnce([{ affectedRows: 1 }]);
  }

  describe("validação", () => {
    test.each([
      ["número", 5],
      ["objeto", { a: 1 }],
      ["lista", ["a"]],
    ])("resposta que não é texto (%s): 400 e nenhuma consulta", async (_nome, resposta) => {
      const res = await marcar({ resposta });

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "A resposta deve ser um texto" });
      expect(query).not.toHaveBeenCalled();
    });

    test("resposta com 501 caracteres: 400", async () => {
      const res = await marcar({ resposta: "a".repeat(501) });

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "A resposta deve ter no máximo 500 caracteres" });
      expect(query).not.toHaveBeenCalled();
    });

    test("id do pedido inválido: 404 sem consultar o banco", async () => {
      const res = await marcar({}, criarRes(), { idSolicitacao: "abc" });

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).not.toHaveBeenCalled();
    });
  });

  test("pedido inexistente ou sobre geração de outro administrador (RN-06): 404 e não grava", async () => {
    query.mockResolvedValueOnce([[]]);

    const res = await marcar({}, criarRes(42));

    expect(query.mock.calls[0][1]).toEqual([21, 42]);
    expect(sqlDe(query, 0)).toContain("g.id_admin = ?");
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Solicitação não encontrada" });
    expect(query).toHaveBeenCalledTimes(1);
  });

  test("marca como lido, com a resposta sem os espaços das pontas", async () => {
    bancoOk();

    const res = await marcar({ resposta: "  Vou ajustar  " });

    expect(sqlDe(query, 1)).toContain("SET data_leitura = NOW(), resposta = ?");
    expect(query.mock.calls[1][1]).toEqual(["Vou ajustar", 21]);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ message: "Solicitação marcada como lida" });
  });

  test.each([
    ["ausente", {}],
    ["vazia", { resposta: "" }],
    ["só espaços", { resposta: "   " }],
    ["nula", { resposta: null }],
  ])("resposta %s é opcional: grava NULL", async (_nome, body) => {
    bancoOk();

    await marcar(body);

    expect(query.mock.calls[1][1]).toEqual([null, 21]);
  });

  test("o UPDATE só grava o que ainda não foi lido (dois cliques ao mesmo tempo)", async () => {
    bancoOk();

    await marcar();

    expect(sqlDe(query, 1)).toContain("AND data_leitura IS NULL");
  });

  test("pedido já lido: 409", async () => {
    query.mockResolvedValueOnce([[{ data_leitura: "2026-12-05T10:00:00.000Z" }]]).mockResolvedValueOnce([{ affectedRows: 0 }]);

    const res = await marcar();

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: "Esta solicitação já foi lida" });
  });

  test("lido por outro clique entre a consulta e o UPDATE: 409", async () => {
    query.mockResolvedValueOnce([[{ data_leitura: null }]]).mockResolvedValueOnce([{ affectedRows: 0 }]);

    const res = await marcar();

    expect(res.status).toHaveBeenCalledWith(409);
  });

  test("erro no banco: 500 e registra no console", async () => {
    const falha = new Error("banco caiu");
    query.mockRejectedValueOnce(falha);

    const res = await marcar();

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao marcar a solicitação como lida" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao marcar solicitação como lida:", falha);
  });
});

describe("alterarStatusConta", () => {
  const params = { idProfessor: "9" };

  async function alterar(body: any, res = criarRes(), idParams: any = params) {
    await alterarStatusConta(criarReq(idParams, body), res);
    return res;
  }

  // Banco: professor vinculado (ativo ou não) e transação correndo bem
  function bancoOk(ativoNoBanco: number) {
    query.mockResolvedValueOnce([[professorDoBanco({ ativo: ativoNoBanco })]]);
    getConnection.mockResolvedValue(conexao);
    conexao.query.mockResolvedValue([{ affectedRows: 1 }]);
  }

  function conexaoFalhaNaConsulta(ativoNoBanco: number, n: number, falha: Error) {
    query.mockResolvedValueOnce([[professorDoBanco({ ativo: ativoNoBanco })]]);
    getConnection.mockResolvedValue(conexao);
    let chamada = 0;
    conexao.query.mockImplementation(async () => {
      if (chamada++ === n) throw falha;
      return [{ affectedRows: 1 }];
    });
  }

  describe("validação e acesso", () => {
    test.each([
      ["ausente", undefined],
      ["nulo", null],
      ["texto 'true'", "true"],
      ["número 1", 1],
      ["número 0", 0],
    ])("ativo %s no lugar de true/false: 400 e nenhuma consulta", async (_nome, ativo) => {
      const res = await alterar({ ativo });

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Informe ativo como true ou false" });
      expect(query).not.toHaveBeenCalled();
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("professor sem vínculo: 404 (CU-008 A1) e nenhuma conexão", async () => {
      query.mockResolvedValueOnce([[]]);

      const res = await alterar({ ativo: false });

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Professor não encontrado" });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("id do professor inválido: 404 sem consultar o banco", async () => {
      const res = await alterar({ ativo: false }, criarRes(), { idProfessor: "abc" });

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).not.toHaveBeenCalled();
    });

    test("confere o vínculo com o administrador logado e o id do professor (número)", async () => {
      bancoOk(1);

      await alterar({ ativo: false }, criarRes(42));

      expect(query.mock.calls[0][1]).toEqual([42, 9]);
    });

    test("desativar uma conta já desativada: 409", async () => {
      query.mockResolvedValueOnce([[professorDoBanco({ ativo: 0 })]]);

      const res = await alterar({ ativo: false });

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({ error: "A conta já está desativada" });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("ativar uma conta já ativa: 409", async () => {
      query.mockResolvedValueOnce([[professorDoBanco({ ativo: 1 })]]);

      const res = await alterar({ ativo: true });

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({ error: "A conta já está ativa" });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("erro ao conferir o vínculo: 500 e registra no console", async () => {
      const falha = new Error("banco caiu");
      query.mockRejectedValueOnce(falha);

      const res = await alterar({ ativo: false });

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao alterar o status da conta" });
      expect(erroConsole).toHaveBeenCalledWith("Erro ao alterar status da conta:", falha);
      expect(getConnection).not.toHaveBeenCalled();
    });
  });

  describe("desativar a conta", () => {
    test("responde 200 com 'Conta desativada'", async () => {
      bancoOk(1);

      const res = await alterar({ ativo: false });

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({ message: "Conta desativada" });
    });

    test("faz 3 gravações, na ordem: usuário, sessões, auditoria", async () => {
      bancoOk(1);

      await alterar({ ativo: false });

      expect(conexao.query).toHaveBeenCalledTimes(3);
      expect(sqlDe(conexao.query, 0)).toContain("UPDATE usuario SET ativo = ? WHERE id_usuario = ?");
      expect(sqlDe(conexao.query, 1)).toContain("UPDATE sessao");
      expect(sqlDe(conexao.query, 2)).toContain("INSERT INTO registro_auditoria");
    });

    test("marca o usuário como inativo", async () => {
      bancoOk(1);

      await alterar({ ativo: false });

      expect(conexao.query.mock.calls[0][1]).toEqual([false, 9]);
    });

    test("encerra as sessões abertas do professor com o motivo CONTA_DESATIVADA (RN-01)", async () => {
      bancoOk(1);

      await alterar({ ativo: false });

      const sql = sqlDe(conexao.query, 1);
      expect(sql).toContain("encerrada_em = NOW()");
      expect(sql).toContain("motivo_encerramento = 'CONTA_DESATIVADA'");
      expect(sql).toContain("WHERE id_usuario = ?");
      expect(sql).toContain("encerrada_em IS NULL");
      expect(conexao.query.mock.calls[1][1]).toEqual([9]);
    });

    test("auditoria (RNF 2): quem desativou e qual conta", async () => {
      bancoOk(1);

      await alterar({ ativo: false }, criarRes(42));

      const sql = sqlDe(conexao.query, 2);
      expect(sql).toContain("'usuario'");
      expect(sql).toContain("NULL");
      expect(conexao.query.mock.calls[2][1]).toEqual([42, "DESATIVAR_CONTA", 9]);
    });

    test("transação: begin → gravações → commit → release, sem rollback", async () => {
      bancoOk(1);

      await alterar({ ativo: false });

      expect(conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.rollback).not.toHaveBeenCalled();
      expect(conexao.beginTransaction.mock.invocationCallOrder[0]).toBeLessThan(
        Math.min(...conexao.query.mock.invocationCallOrder)
      );
      expect(Math.max(...conexao.query.mock.invocationCallOrder)).toBeLessThan(
        conexao.commit.mock.invocationCallOrder[0]
      );
      expect(conexao.commit.mock.invocationCallOrder[0]).toBeLessThan(conexao.release.mock.invocationCallOrder[0]);
    });
  });

  describe("ativar a conta", () => {
    test("responde 200 com 'Conta ativada'", async () => {
      bancoOk(0);

      const res = await alterar({ ativo: true });

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({ message: "Conta ativada" });
    });

    test("faz 2 gravações (usuário e auditoria) e não mexe nas sessões", async () => {
      bancoOk(0);

      await alterar({ ativo: true });

      expect(conexao.query).toHaveBeenCalledTimes(2);
      expect(sqlDe(conexao.query, 0)).toContain("UPDATE usuario SET ativo = ? WHERE id_usuario = ?");
      expect(sqlDe(conexao.query, 1)).toContain("INSERT INTO registro_auditoria");
      const todos = conexao.query.mock.calls.map((c: any) => String(c[0]));
      expect(todos.some((s: string) => s.includes("sessao"))).toBe(false);
    });

    test("marca o usuário como ativo", async () => {
      bancoOk(0);

      await alterar({ ativo: true });

      expect(conexao.query.mock.calls[0][1]).toEqual([true, 9]);
    });

    test("auditoria (RNF 2): quem ativou e qual conta", async () => {
      bancoOk(0);

      await alterar({ ativo: true }, criarRes(42));

      expect(conexao.query.mock.calls[1][1]).toEqual([42, "ATIVAR_CONTA", 9]);
    });

    test("transação: begin → gravações → commit → release, sem rollback", async () => {
      bancoOk(0);

      await alterar({ ativo: true });

      expect(conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.rollback).not.toHaveBeenCalled();
    });
  });

  describe("falhas durante a transação", () => {
    test.each([
      ["UPDATE do usuário", 0],
      ["UPDATE das sessões", 1],
      ["INSERT da auditoria", 2],
    ])("erro no %s (desativar): rollback, release, nenhum commit e 500", async (_nome, posicao) => {
      const falha = new Error("falha na gravação");
      conexaoFalhaNaConsulta(1, posicao, falha);

      const res = await alterar({ ativo: false });

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao alterar o status da conta" });
      expect(erroConsole).toHaveBeenCalledWith("Erro ao alterar status da conta:", falha);
    });

    test.each([
      ["UPDATE do usuário", 0],
      ["INSERT da auditoria", 1],
    ])("erro no %s (ativar): rollback, release, nenhum commit e 500", async (_nome, posicao) => {
      conexaoFalhaNaConsulta(0, posicao, new Error("falha na gravação"));

      const res = await alterar({ ativo: true });

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro no commit: rollback, release e 500 (sem responder sucesso)", async () => {
      bancoOk(1);
      conexao.commit.mockRejectedValueOnce(new Error("commit falhou"));

      const res = await alterar({ ativo: false });

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).not.toHaveBeenCalledWith({ message: "Conta desativada" });
    });

    test("erro ao iniciar a transação: rollback, release e 500", async () => {
      bancoOk(1);
      conexao.beginTransaction.mockRejectedValueOnce(new Error("sem transação"));

      const res = await alterar({ ativo: false });

      expect(conexao.query).not.toHaveBeenCalled();
      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("se o próprio rollback falhar, a conexão ainda é liberada e a resposta é 500", async () => {
      conexaoFalhaNaConsulta(1, 1, new Error("falha na gravação"));
      conexao.rollback.mockRejectedValueOnce(new Error("rollback falhou"));

      const res = await alterar({ ativo: false });

      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao pegar a conexão: 500 e nada para liberar", async () => {
      const falha = new Error("sem conexões");
      query.mockResolvedValueOnce([[professorDoBanco({ ativo: 1 })]]);
      getConnection.mockRejectedValueOnce(falha);

      const res = await alterar({ ativo: false });

      expect(res.status).toHaveBeenCalledWith(500);
      expect(erroConsole).toHaveBeenCalledWith("Erro ao alterar status da conta:", falha);
      expect(conexao.beginTransaction).not.toHaveBeenCalled();
      expect(conexao.release).not.toHaveBeenCalled();
    });
  });
});