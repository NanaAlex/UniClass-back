// ===== Testes de src/controllers/horarioController.ts =====
// Horário do professor: prévia (CU-041), definitivo (CU-049) e estrutura dos turnos (RF 2.3)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Banco falso: tudo o que o controller faz passa por pool.query
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

import pool from "../src/database/connection";
import {
  buscarAulasDoProfessor,
  verPreviaHorario,
  verHorarioDefinitivo,
  listarEstruturasDoProfessor,
} from "../src/controllers/horarioController";

const query = pool.query as any;

// ---------- Ferramentas: requisição e resposta falsas ----------
function criarReq() {
  return {} as any;
}

// O professor (ou administrador) logado vem de res.locals
function criarRes(idUsuario = 7) {
  const res: any = { locals: { usuario: { id: idUsuario } } };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

// Linha de aula como o banco devolve (números do COUNT/SUM podem vir como texto)
const linhaAula = (sobrescrever: any = {}) => ({
  id_aula: 100,
  bloqueada: 0,
  id_geracao: 9,
  numero_versao: 2,
  criada_em: "2026-11-01T10:00:00.000Z",
  semestre: "1º Semestre",
  periodo_letivo: "2026.2",
  numero_semestre: "1",
  id_turma: 3,
  turma: "A",
  id_materia: 4,
  materia: "Matemática",
  qtd_aulas_semana: 4,
  qtd_professores: 1,
  dia_semana: "SEGUNDA",
  turno: "MANHA",
  bloco: 1,
  numero_aula: 2,
  posicao: "2",
  inicio: "08:00",
  fim: "08:50",
  ...sobrescrever,
});

// A mesma aula depois de passar pelo controller
const aulaPronta = (sobrescrever: any = {}) => ({
  idAula: 100,
  idGeracao: 9,
  versao: 2,
  geradaEm: "2026-11-01T10:00:00.000Z",
  semestre: "1º Semestre",
  numeroSemestre: 1,
  periodoLetivo: "2026.2",
  idTurma: 3,
  turma: "A",
  idMateria: 4,
  materia: "Matemática",
  aulasPorSemana: 4,
  qtdProfessores: 1,
  dia: "SEGUNDA",
  turno: "MANHA",
  bloco: 1,
  aula: 2,
  posicao: 2,
  inicio: "08:00",
  fim: "08:50",
  bloqueada: false,
  ...sobrescrever,
});

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// =====================================================================
// 1. buscarAulasDoProfessor (função interna, mas exportada)
// =====================================================================
describe("buscarAulasDoProfessor: filtros e parâmetros da consulta", () => {
  test("sempre filtra pelo professor, pelo status da geração e por semestre ativo", async () => {
    query.mockResolvedValueOnce([[]]);

    await buscarAulasDoProfessor(7, "DEFINITIVO");

    const sql = query.mock.calls[0][0];
    expect(sql).toContain("a.id_professor = ?");
    expect(sql).toContain("g.status = ?");
    expect(sql).toContain("s.ativo = 1");
  });

  test("prévia do professor: só semestres com prévia liberada e sem filtro de administrador", async () => {
    query.mockResolvedValueOnce([[]]);

    await buscarAulasDoProfessor(7, "PREVIA");

    const [sql, parametros] = query.mock.calls[0];
    expect(sql).toContain("AND s.previas_visiveis = 1");
    expect(sql).not.toContain("s.id_admin = ?");
    expect(parametros).toEqual([7, "PREVIA"]);
  });

  test("definitivo do professor: sem filtro de prévia e sem filtro de administrador", async () => {
    query.mockResolvedValueOnce([[]]);

    await buscarAulasDoProfessor(7, "DEFINITIVO");

    const [sql, parametros] = query.mock.calls[0];
    expect(sql).not.toContain("previas_visiveis");
    expect(sql).not.toContain("s.id_admin = ?");
    expect(parametros).toEqual([7, "DEFINITIVO"]);
  });

  test("prévia consultada pelo administrador: vê também as prévias ocultas, só dos seus semestres", async () => {
    query.mockResolvedValueOnce([[]]);

    await buscarAulasDoProfessor(7, "PREVIA", 10);

    const [sql, parametros] = query.mock.calls[0];
    expect(sql).not.toContain("previas_visiveis");
    expect(sql).toContain("AND s.id_admin = ?");
    expect(parametros).toEqual([7, "PREVIA", 10]);
  });

  test("definitivo consultado pelo administrador: só os semestres dele", async () => {
    query.mockResolvedValueOnce([[]]);

    await buscarAulasDoProfessor(7, "DEFINITIVO", 10);

    const [sql, parametros] = query.mock.calls[0];
    expect(sql).toContain("AND s.id_admin = ?");
    expect(parametros).toEqual([7, "DEFINITIVO", 10]);
  });

  test("só 'undefined' significa 'sem administrador': o id 0 ainda filtra", async () => {
    query.mockResolvedValueOnce([[]]);

    await buscarAulasDoProfessor(7, "PREVIA", 0);

    const [sql, parametros] = query.mock.calls[0];
    expect(sql).toContain("AND s.id_admin = ?");
    expect(sql).not.toContain("previas_visiveis");
    expect(parametros).toEqual([7, "PREVIA", 0]);
  });
});

describe("buscarAulasDoProfessor: formato da resposta", () => {
  test("sem aulas devolve lista vazia", async () => {
    query.mockResolvedValueOnce([[]]);

    expect(await buscarAulasDoProfessor(7, "PREVIA")).toEqual([]);
  });

  test("traduz cada coluna do banco para o nome que o front usa", async () => {
    query.mockResolvedValueOnce([[linhaAula()]]);

    expect(await buscarAulasDoProfessor(7, "DEFINITIVO")).toEqual([aulaPronta()]);
  });

  test("número do semestre e posição chegam como texto e viram número", async () => {
    query.mockResolvedValueOnce([[linhaAula({ numero_semestre: "3", posicao: "5" })]]);

    const [aula] = await buscarAulasDoProfessor(7, "DEFINITIVO");

    expect(aula.numeroSemestre).toBe(3);
    expect(aula.posicao).toBe(5);
  });

  test("aula bloqueada (1) vira true; não bloqueada (0) vira false", async () => {
    query.mockResolvedValueOnce([
      [linhaAula({ id_aula: 1, bloqueada: 1 }), linhaAula({ id_aula: 2, bloqueada: 0 })],
    ]);

    const aulas = await buscarAulasDoProfessor(7, "DEFINITIVO");

    expect(aulas[0].bloqueada).toBe(true);
    expect(aulas[1].bloqueada).toBe(false);
  });

  test("mantém a ordem das aulas que o banco devolveu e converte todas", async () => {
    query.mockResolvedValueOnce([
      [linhaAula({ id_aula: 1, dia_semana: "SEGUNDA" }), linhaAula({ id_aula: 2, dia_semana: "TERCA" })],
    ]);

    const aulas = await buscarAulasDoProfessor(7, "DEFINITIVO");

    expect(aulas.map((a: any) => a.idAula)).toEqual([1, 2]);
    expect(aulas.map((a: any) => a.dia)).toEqual(["SEGUNDA", "TERCA"]);
  });

  test("erro do banco não é engolido: quem chamou recebe o erro", async () => {
    query.mockRejectedValueOnce(new Error("banco caiu"));

    await expect(buscarAulasDoProfessor(7, "PREVIA")).rejects.toThrow("banco caiu");
  });
});

// =====================================================================
// 2. verPreviaHorario (CU-041, CU-052)
// =====================================================================
describe("verPreviaHorario", () => {
  test("devolve as aulas da prévia do professor logado", async () => {
    query.mockResolvedValueOnce([[linhaAula()]]);
    const res = criarRes(7);

    await verPreviaHorario(criarReq(), res);

    expect(query.mock.calls[0][1]).toEqual([7, "PREVIA"]);
    expect(res.json).toHaveBeenCalledWith({ aulas: [aulaPronta()] });
    expect(res.status).not.toHaveBeenCalled(); // 200 é o padrão
  });

  test("usa o id do professor logado", async () => {
    query.mockResolvedValueOnce([[linhaAula()]]);

    await verPreviaHorario(criarReq(), criarRes(42));

    expect(query.mock.calls[0][1][0]).toBe(42);
  });

  test("só mostra prévias liberadas (sem filtro de administrador)", async () => {
    query.mockResolvedValueOnce([[linhaAula()]]);

    await verPreviaHorario(criarReq(), criarRes());

    expect(query.mock.calls[0][0]).toContain("previas_visiveis = 1");
  });

  test("sem prévia liberada: 404 com mensagem (CU-052)", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await verPreviaHorario(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Nenhuma prévia de horário disponível no momento" });
  });

  test("erro do banco: 500 e registra o erro", async () => {
    query.mockRejectedValueOnce(new Error("banco caiu"));
    const res = criarRes();

    await verPreviaHorario(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao buscar prévia do horário" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// 3. verHorarioDefinitivo (CU-049)
// =====================================================================
describe("verHorarioDefinitivo", () => {
  test("devolve as aulas do horário definitivo do professor logado", async () => {
    query.mockResolvedValueOnce([[linhaAula()]]);
    const res = criarRes(7);

    await verHorarioDefinitivo(criarReq(), res);

    expect(query.mock.calls[0][1]).toEqual([7, "DEFINITIVO"]);
    expect(res.json).toHaveBeenCalledWith({ aulas: [aulaPronta()] });
    expect(res.status).not.toHaveBeenCalled();
  });

  test("não aplica o filtro de prévia", async () => {
    query.mockResolvedValueOnce([[linhaAula()]]);

    await verHorarioDefinitivo(criarReq(), criarRes());

    expect(query.mock.calls[0][0]).not.toContain("previas_visiveis");
  });

  test("horário ainda não publicado: 404 com mensagem", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await verHorarioDefinitivo(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "O horário definitivo ainda não foi publicado" });
  });

  test("erro do banco: 500 e registra o erro", async () => {
    query.mockRejectedValueOnce(new Error("banco caiu"));
    const res = criarRes();

    await verHorarioDefinitivo(criarReq(), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro ao buscar horário definitivo" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// 4. listarEstruturasDoProfessor (RF 2.3, RF 3.12)
// =====================================================================
describe("listarEstruturasDoProfessor", () => {
  // Linhas como o banco devolve
  const dia = (turno: string, dia_semana: string) => ({ turno, dia_semana });
  const aula = (id_admin: number, turno: string, ordem: number, numero_aula: number, inicio: string, fim: string) => ({
    id_admin,
    turno,
    ordem,
    numero_aula,
    inicio,
    fim,
  });

  // Deixa o banco devolvendo os dias na 1ª consulta e as aulas na 2ª
  function banco(dias: any[], aulas: any[]) {
    query.mockResolvedValueOnce([dias]).mockResolvedValueOnce([aulas]);
  }

  describe("consultas ao banco", () => {
    test("busca dias e aulas só dos administradores com vínculo ativo com o professor", async () => {
      banco([], []);

      await listarEstruturasDoProfessor(criarReq(), criarRes(7));

      expect(query).toHaveBeenCalledTimes(2);
      for (const chamada of query.mock.calls) {
        expect(chamada[0]).toContain("vinculo_professor_admin");
        expect(chamada[0]).toContain("v.ativo = 1");
        expect(chamada[1]).toEqual([7]);
      }
      expect(query.mock.calls[0][0]).toContain("FROM dia_letivo");
      expect(query.mock.calls[1][0]).toContain("FROM bloco_aula");
    });

    test("sem nada cadastrado: lista vazia", async () => {
      banco([], []);
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      expect(res.json).toHaveBeenCalledWith({ estruturas: [] });
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe("montagem da estrutura de um turno", () => {
    test("devolve o turno com os dias e os blocos de aula", async () => {
      banco(
        [dia("MANHA", "SEGUNDA"), dia("MANHA", "TERCA")],
        [aula(1, "MANHA", 1, 1, "07:00", "07:50"), aula(1, "MANHA", 1, 2, "07:50", "08:40")]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      expect(res.json).toHaveBeenCalledWith({
        estruturas: [
          {
            turno: "MANHA",
            dias: ["SEGUNDA", "TERCA"],
            blocos: [
              {
                ordem: 1,
                aulas: [
                  { posicao: 1, inicio: "07:00", fim: "07:50" },
                  { posicao: 2, inicio: "07:50", fim: "08:40" },
                ],
              },
            ],
          },
        ],
      });
    });

    test("a posição conta o turno inteiro, somando as aulas dos blocos anteriores", async () => {
      banco(
        [dia("MANHA", "SEGUNDA")],
        [
          aula(1, "MANHA", 1, 1, "07:00", "07:50"),
          aula(1, "MANHA", 1, 2, "07:50", "08:40"),
          aula(1, "MANHA", 2, 1, "09:00", "09:50"),
          aula(1, "MANHA", 2, 2, "09:50", "10:40"),
        ]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      const { estruturas } = res.json.mock.calls[0][0];
      expect(estruturas[0].blocos).toHaveLength(2);
      expect(estruturas[0].blocos[0].aulas.map((a: any) => a.posicao)).toEqual([1, 2]);
      expect(estruturas[0].blocos[1].aulas.map((a: any) => a.posicao)).toEqual([3, 4]);
      expect(estruturas[0].blocos.map((b: any) => b.ordem)).toEqual([1, 2]);
    });

    test("aulas do mesmo bloco ficam agrupadas, mesmo que cheguem separadas", async () => {
      banco(
        [dia("MANHA", "SEGUNDA")],
        [
          aula(1, "MANHA", 1, 1, "07:00", "07:50"),
          aula(1, "MANHA", 2, 1, "09:00", "09:50"),
          aula(1, "MANHA", 1, 2, "07:50", "08:40"),
        ]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      const { estruturas } = res.json.mock.calls[0][0];
      expect(estruturas[0].blocos).toHaveLength(2);
      expect(estruturas[0].blocos[0].aulas).toHaveLength(2); // as duas do bloco 1
      expect(estruturas[0].blocos[1].aulas).toHaveLength(1);
    });
  });

  describe("vários turnos", () => {
    test("os turnos saem sempre em ordem: MANHA, TARDE, NOITE", async () => {
      banco(
        [dia("NOITE", "SEGUNDA"), dia("MANHA", "SEGUNDA"), dia("TARDE", "SEGUNDA")],
        [
          aula(1, "NOITE", 1, 1, "19:00", "19:50"),
          aula(1, "TARDE", 1, 1, "13:00", "13:50"),
          aula(1, "MANHA", 1, 1, "07:00", "07:50"),
        ]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      const { estruturas } = res.json.mock.calls[0][0];
      expect(estruturas.map((e: any) => e.turno)).toEqual(["MANHA", "TARDE", "NOITE"]);
    });

    test("cada turno tem só os seus dias e a sua posição recomeça em 1", async () => {
      banco(
        [dia("MANHA", "SEGUNDA"), dia("TARDE", "QUARTA"), dia("TARDE", "QUINTA")],
        [aula(1, "MANHA", 1, 1, "07:00", "07:50"), aula(1, "TARDE", 1, 1, "13:00", "13:50")]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      const { estruturas } = res.json.mock.calls[0][0];
      expect(estruturas[0].dias).toEqual(["SEGUNDA"]);
      expect(estruturas[1].dias).toEqual(["QUARTA", "QUINTA"]);
      expect(estruturas[1].blocos[0].aulas[0].posicao).toBe(1);
    });

    test("turno com dias mas sem blocos é deixado de fora", async () => {
      banco(
        [dia("MANHA", "SEGUNDA"), dia("TARDE", "SEGUNDA")],
        [aula(1, "MANHA", 1, 1, "07:00", "07:50")]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      const { estruturas } = res.json.mock.calls[0][0];
      expect(estruturas.map((e: any) => e.turno)).toEqual(["MANHA"]);
    });

    test("turno com blocos mas sem dias é deixado de fora", async () => {
      banco(
        [dia("MANHA", "SEGUNDA")],
        [aula(1, "MANHA", 1, 1, "07:00", "07:50"), aula(1, "TARDE", 1, 1, "13:00", "13:50")]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      const { estruturas } = res.json.mock.calls[0][0];
      expect(estruturas.map((e: any) => e.turno)).toEqual(["MANHA"]);
    });

    test("turno que não existe no sistema é ignorado", async () => {
      banco(
        [dia("MADRUGADA", "SEGUNDA")],
        [aula(1, "MADRUGADA", 1, 1, "03:00", "03:50")]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      expect(res.json).toHaveBeenCalledWith({ estruturas: [] });
    });
  });

  describe("professor com mais de um administrador", () => {
    test("os blocos de cada turno vêm só do primeiro administrador que tiver blocos nele", async () => {
      banco(
        [dia("MANHA", "SEGUNDA")],
        [
          aula(1, "MANHA", 1, 1, "07:00", "07:50"),
          aula(2, "MANHA", 1, 1, "08:00", "08:50"),
          aula(2, "MANHA", 1, 2, "08:50", "09:40"),
        ]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      const { estruturas } = res.json.mock.calls[0][0];
      expect(estruturas[0].blocos[0].aulas).toEqual([{ posicao: 1, inicio: "07:00", fim: "07:50" }]);
    });

    test("o 'primeiro administrador' é por turno: um turno pode vir de outro administrador", async () => {
      banco(
        [dia("MANHA", "SEGUNDA"), dia("TARDE", "SEGUNDA")],
        [
          aula(1, "MANHA", 1, 1, "07:00", "07:50"),
          aula(2, "TARDE", 1, 1, "14:00", "14:50"), // o admin 1 não tem blocos à tarde
        ]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      const { estruturas } = res.json.mock.calls[0][0];
      expect(estruturas[0].blocos[0].aulas[0].inicio).toBe("07:00");
      expect(estruturas[1].blocos[0].aulas[0].inicio).toBe("14:00");
    });

    test("o primeiro é o que aparece primeiro na lista do banco (que já vem ordenada por administrador)", async () => {
      banco(
        [dia("MANHA", "SEGUNDA")],
        [aula(5, "MANHA", 1, 1, "10:00", "10:50"), aula(3, "MANHA", 1, 1, "07:00", "07:50")]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      const { estruturas } = res.json.mock.calls[0][0];
      expect(estruturas[0].blocos[0].aulas[0].inicio).toBe("10:00");
    });

    test("os dias são a união dos dias de todos os administradores (a lista já vem do banco)", async () => {
      banco(
        [dia("MANHA", "SEGUNDA"), dia("MANHA", "TERCA"), dia("MANHA", "SABADO")],
        [aula(1, "MANHA", 1, 1, "07:00", "07:50")]
      );
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      const { estruturas } = res.json.mock.calls[0][0];
      expect(estruturas[0].dias).toEqual(["SEGUNDA", "TERCA", "SABADO"]);
    });
  });

  describe("falhas", () => {
    test("erro na consulta dos dias: 500 e registra o erro", async () => {
      query.mockRejectedValueOnce(new Error("banco caiu"));
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao buscar a estrutura dos turnos" });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro na consulta das aulas: 500", async () => {
      query
        .mockResolvedValueOnce([[dia("MANHA", "SEGUNDA")]])
        .mockRejectedValueOnce(new Error("banco caiu"));
      const res = criarRes();

      await listarEstruturasDoProfessor(criarReq(), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro ao buscar a estrutura dos turnos" });
    });
  });
});