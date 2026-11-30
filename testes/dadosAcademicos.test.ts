// ===== Testes de src/utils/dadosAcademicos.ts =====
import { describe, test, expect, vi, beforeEach } from "vitest";

// Troca a conexão real com o MySQL por uma FALSA.
// Assim os testes não precisam de banco: a gente diz o que a consulta "devolveria".
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

import pool from "../src/database/connection";
import {
  MINUTOS_NO_DIA,
  ERRO_TAMANHO_UNICO,
  MATERIA_EM_USO,
  paraMinutos,
  paraHora,
  horaValida,
  inteiroPositivo,
  calcularAulas,
  tamanhosDosOutrosTurnos,
  montarBlocosDoTurno,
  montarDiasDoTurno,
  montarSemestres,
  montarMaterias,
} from "../src/utils/dadosAcademicos";

// Atalho para configurar o que a consulta falsa devolve
const query = pool.query as any;

// Antes de cada teste, zera o histórico de chamadas da consulta falsa
beforeEach(() => {
  query.mockReset();
});

// ---------- Constantes ----------
describe("constantes", () => {
  test("MINUTOS_NO_DIA tem 1440 minutos", () => {
    expect(MINUTOS_NO_DIA).toBe(1440);
  });

  test("ERRO_TAMANHO_UNICO tem a mensagem esperada", () => {
    expect(ERRO_TAMANHO_UNICO).toBe(
      "Todos os turnos devem ter a mesma quantidade de aulas por bloco"
    );
  });

  test("MATERIA_EM_USO considera interesse, aula alocada e pendência", () => {
    expect(MATERIA_EM_USO).toContain("interesse_materia");
    expect(MATERIA_EM_USO).toContain("aula_alocada");
    expect(MATERIA_EM_USO).toContain("pendencia_geracao");
  });
});

// ---------- Conversão de horas ----------
describe("paraMinutos", () => {
  test.each([
    ["00:00", 0],
    ["07:30", 450],
    ["08:30", 510],
    ["23:59", 1439],
    // O TIME do MySQL vem com segundos; eles são ignorados
    ["08:30:45", 510],
  ])("converte %s em %i minutos", (hora, esperado) => {
    expect(paraMinutos(hora)).toBe(esperado);
  });
});

describe("paraHora", () => {
  test.each([
    [0, "00:00"],
    [65, "01:05"],
    [450, "07:30"],
    [1439, "23:59"],
  ])("converte %i minutos em %s", (minutos, esperado) => {
    expect(paraHora(minutos)).toBe(esperado);
  });

  test("é o inverso de paraMinutos", () => {
    expect(paraHora(paraMinutos("19:45"))).toBe("19:45");
  });
});

// ---------- Validações ----------
describe("horaValida", () => {
  test.each(["00:00", "07:30", "19:59", "23:59"])("aceita %s", (hora) => {
    expect(horaValida(hora)).toBe(true);
  });

  test.each([
    ["hora 24", "24:00"],
    ["minuto 60", "12:60"],
    ["sem zero à esquerda", "8:30"],
    ["com segundos", "08:30:00"],
    ["texto qualquer", "abc"],
    ["vazio", ""],
    ["número", 830],
    ["nulo", null],
    ["indefinido", undefined],
  ])("recusa: %s", (_descricao, hora) => {
    expect(horaValida(hora)).toBe(false);
  });
});

describe("inteiroPositivo", () => {
  test.each([1, 2, 50, 1000])("aceita %i", (valor) => {
    expect(inteiroPositivo(valor)).toBe(true);
  });

  test.each([
    ["zero", 0],
    ["negativo", -1],
    ["decimal", 1.5],
    ["texto com número", "3"],
    ["NaN", NaN],
    ["nulo", null],
    ["indefinido", undefined],
  ])("recusa: %s", (_descricao, valor) => {
    expect(inteiroPositivo(valor)).toBe(false);
  });
});

// ---------- Cálculo das aulas de um bloco ----------
describe("calcularAulas", () => {
  test("monta as aulas em sequência a partir do início", () => {
    // Começa às 08:00 (480 min), aulas de 50 min, 3 aulas
    expect(calcularAulas(480, 50, 3)).toEqual([
      { numero: 1, inicio: 480, fim: 530 },
      { numero: 2, inicio: 530, fim: 580 },
      { numero: 3, inicio: 580, fim: 630 },
    ]);
  });

  test("devolve lista vazia quando não há aulas", () => {
    expect(calcularAulas(480, 50, 0)).toEqual([]);
  });

  test("o fim de uma aula é o início da próxima", () => {
    const aulas = calcularAulas(0, 45, 4);
    for (let i = 0; i < aulas.length - 1; i++) {
      expect(aulas[i].fim).toBe(aulas[i + 1].inicio);
    }
  });
});

// ---------- Consultas com banco falso ----------
describe("tamanhosDosOutrosTurnos", () => {
  test("devolve só as quantidades de aulas dos outros turnos", async () => {
    // Consulta falsa passada como parâmetro (a função recebe a conexão)
    const consulta = {
      query: vi.fn().mockResolvedValue([[{ qtd_aulas: 4 }, { qtd_aulas: 5 }]]),
    };

    const resultado = await tamanhosDosOutrosTurnos(consulta, 7, "NOITE");

    expect(resultado).toEqual([4, 5]);
    // Confere que filtrou pelo admin e pelo turno certos
    expect(consulta.query).toHaveBeenCalledWith(
      expect.stringContaining("FROM bloco_aula"),
      [7, "NOITE"]
    );
  });

  test("devolve lista vazia quando não há outros turnos", async () => {
    const consulta = { query: vi.fn().mockResolvedValue([[]]) };
    expect(await tamanhosDosOutrosTurnos(consulta, 7, "MANHA")).toEqual([]);
  });
});

describe("montarBlocosDoTurno", () => {
  // Uma linha do banco já com os campos que a função lê
  const linha = (extra: object) => ({
    id_bloco: 1,
    ordem: 1,
    qtd_aulas: 2,
    bloco_inicio: "07:00:00",
    bloco_fim: "08:40:00",
    id_slot: null,
    numero_aula: null,
    hora_inicio: null,
    hora_fim: null,
    slot_em_uso: 0,
    ...extra,
  });

  test("agrupa as linhas em blocos e junta as aulas de cada um", async () => {
    query.mockResolvedValueOnce([
      [
        linha({ id_slot: 10, numero_aula: 1, hora_inicio: "07:00:00", hora_fim: "07:50:00" }),
        linha({ id_slot: 11, numero_aula: 2, hora_inicio: "07:50:00", hora_fim: "08:40:00" }),
        linha({ id_bloco: 2, ordem: 2, qtd_aulas: 1 }),
      ],
    ]);

    const blocos = await montarBlocosDoTurno(3, "MANHA");

    expect(blocos).toHaveLength(2);
    expect(blocos[0]).toMatchObject({ id: 1, ordem: 1, qtdAulas: 2, inicio: "07:00:00", fim: "08:40:00" });
    expect(blocos[0].aulas).toEqual([
      { id: 10, aula: 1, inicio: "07:00:00", fim: "07:50:00" },
      { id: 11, aula: 2, inicio: "07:50:00", fim: "08:40:00" },
    ]);
    // Bloco sem aulas cadastradas vem com lista vazia
    expect(blocos[1].aulas).toEqual([]);
    // Confere os parâmetros da consulta (admin e turno)
    expect(query).toHaveBeenCalledWith(expect.any(String), [3, "MANHA"]);
  });

  test("marca o bloco como em uso se alguma aula dele está em uso", async () => {
    query.mockResolvedValueOnce([
      [
        linha({ id_slot: 10, numero_aula: 1, slot_em_uso: 0 }),
        linha({ id_slot: 11, numero_aula: 2, slot_em_uso: 1 }),
      ],
    ]);

    const blocos = await montarBlocosDoTurno(3, "MANHA");
    expect(blocos[0].emUso).toBe(true);
  });

  test("bloco com aulas livres não está em uso", async () => {
    query.mockResolvedValueOnce([[linha({ id_slot: 10, numero_aula: 1, slot_em_uso: 0 })]]);

    const blocos = await montarBlocosDoTurno(3, "MANHA");
    expect(blocos[0].emUso).toBe(false);
  });

  test("devolve lista vazia quando o turno não tem blocos", async () => {
    query.mockResolvedValueOnce([[]]);
    expect(await montarBlocosDoTurno(3, "TARDE")).toEqual([]);
  });
});

describe("montarDiasDoTurno", () => {
  test("converte as linhas do banco no formato do front", async () => {
    query.mockResolvedValueOnce([
      [
        { id_dia_letivo: 1, dia_semana: "SEGUNDA", em_uso: 1 },
        { id_dia_letivo: 2, dia_semana: "TERCA", em_uso: 0 },
      ],
    ]);

    const dias = await montarDiasDoTurno(3, "MANHA");

    expect(dias).toEqual([
      { id: 1, diaSemana: "SEGUNDA", emUso: true },
      { id: 2, diaSemana: "TERCA", emUso: false },
    ]);
    expect(query).toHaveBeenCalledWith(expect.any(String), [3, "MANHA"]);
  });
});

describe("montarSemestres", () => {
  test("numera os semestres e agrupa as turmas de cada um", async () => {
    // A função faz DUAS consultas: primeiro os semestres, depois as turmas
    query
      .mockResolvedValueOnce([
        [
          { id_semestre: 1, nome: "Semestre 1", periodo_letivo: "2026.1", em_uso: 1, exclusao_bloqueada: 0 },
          { id_semestre: 2, nome: "Semestre 2", periodo_letivo: "2026.1", em_uso: 0, exclusao_bloqueada: 1 },
        ],
      ])
      .mockResolvedValueOnce([
        [
          { id_turma: 10, id_semestre: 1, nome: "A", turno: "MANHA", em_uso: 1 },
          { id_turma: 11, id_semestre: 1, nome: "B", turno: "TARDE", em_uso: 0 },
          { id_turma: 12, id_semestre: 2, nome: "C", turno: "NOITE", em_uso: 0 },
        ],
      ]);

    const semestres = await montarSemestres(5);

    expect(semestres).toHaveLength(2);
    expect(semestres[0]).toEqual({
      id: 1,
      numero: 1,
      nome: "Semestre 1",
      periodoLetivo: "2026.1",
      emUso: true,
      exclusaoBloqueada: false,
      turmas: [
        { id: 10, nome: "A", turno: "MANHA", emUso: true },
        { id: 11, nome: "B", turno: "TARDE", emUso: false },
      ],
    });
    // O segundo semestre recebe o número 2 e só a turma dele
    expect(semestres[1].numero).toBe(2);
    expect(semestres[1].exclusaoBloqueada).toBe(true);
    expect(semestres[1].turmas).toEqual([{ id: 12, nome: "C", turno: "NOITE", emUso: false }]);
  });

  test("semestre sem turmas vem com lista vazia", async () => {
    query
      .mockResolvedValueOnce([
        [{ id_semestre: 1, nome: "Semestre 1", periodo_letivo: "2026.1", em_uso: 0, exclusao_bloqueada: 0 }],
      ])
      .mockResolvedValueOnce([[]]);

    const semestres = await montarSemestres(5);
    expect(semestres[0].turmas).toEqual([]);
  });
});

describe("montarMaterias", () => {
  const linhaMateria = {
    id_materia: 1,
    nome: "Matematica",
    qtd_aulas_semana: 4,
    qtd_professores: 1,
    id_semestre: 1,
    numero: "1", // o MySQL pode devolver o número como texto
    nome_semestre: "Semestre 1",
    em_uso: 1,
  };

  test("converte as linhas do banco no formato do front", async () => {
    query.mockResolvedValueOnce([[linhaMateria]]);

    const materias = await montarMaterias(5);

    expect(materias).toEqual([
      {
        id: 1,
        nome: "Matematica",
        qtdAulasSemana: 4,
        qtdProfessores: 1,
        // O número do semestre é convertido para número de verdade
        semestre: { id: 1, numero: 1, nome: "Semestre 1" },
        emUso: true,
      },
    ]);
  });

  test("sem filtro, consulta só pelo admin", async () => {
    query.mockResolvedValueOnce([[]]);

    await montarMaterias(5);

    const [sql, parametros] = query.mock.calls[0];
    expect(parametros).toEqual([5]);
    expect(sql).not.toContain("IN (?)");
  });

  test("com filtro de semestres, inclui o filtro na consulta", async () => {
    query.mockResolvedValueOnce([[]]);

    await montarMaterias(5, [1, 2]);

    const [sql, parametros] = query.mock.calls[0];
    expect(parametros).toEqual([5, [1, 2]]);
    expect(sql).toContain("AND m.id_semestre IN (?)");
  });

  test("matéria que não está em uso vem com emUso falso", async () => {
    query.mockResolvedValueOnce([[{ ...linhaMateria, em_uso: 0 }]]);

    const materias = await montarMaterias(5);
    expect(materias[0].emUso).toBe(false);
  });
});