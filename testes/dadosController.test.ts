// ===== Testes de src/controllers/dadosController.ts =====
// Aba "Dados do curso" do administrador: carregar tudo numa requisição (lerDados) e salvar tudo ou nada (salvarDados) (CU-015 a CU-022)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Peças falsas, criadas antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  montarBlocosDoTurno: vi.fn(),
  montarDiasDoTurno: vi.fn(),
  montarMaterias: vi.fn(),
  montarSemestres: vi.fn(),
  // "Conexão" usada na transação do "Salvar dados"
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

// As contas de horário (paraMinutos, calcularAulas, horaValida...) são as de verdade, para os testes
// conferirem os horários de verdade. Só as funções que montam a resposta no banco são falsas.
vi.mock("../src/utils/dadosAcademicos", async (importarOriginal) => ({
  ...(await importarOriginal<any>()),
  montarBlocosDoTurno: falsos.montarBlocosDoTurno,
  montarDiasDoTurno: falsos.montarDiasDoTurno,
  montarMaterias: falsos.montarMaterias,
  montarSemestres: falsos.montarSemestres,
}));

import pool from "../src/database/connection";
import { TURNOS } from "../src/utils/validacoes"; // a lista de turnos válidos é a do próprio projeto
import { ERRO_TAMANHO_UNICO } from "../src/utils/dadosAcademicos";
import { lerDados, salvarDados } from "../src/controllers/dadosController";

const getConnection = (pool as any).getConnection as any;
const conexao = falsos.conexao;
const { montarBlocosDoTurno, montarDiasDoTurno, montarMaterias, montarSemestres } = falsos;

const ID_ADMIN = 10;

// ---------- Ferramentas: requisição e resposta falsas ----------
function criarRes(idAdmin = ID_ADMIN) {
  const res: any = { locals: { usuario: { id: idAdmin } } };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

async function salvar(body: any, idAdmin = ID_ADMIN) {
  const res = criarRes(idAdmin);
  await salvarDados({ params: {}, body } as any, res);
  return res;
}

let erroConsole: any;

beforeEach(() => {
  getConnection.mockReset();
  conexao.beginTransaction.mockReset();
  conexao.query.mockReset();
  conexao.commit.mockReset();
  conexao.rollback.mockReset();
  conexao.release.mockReset();
  // Respostas reconhecíveis das funções que montam a aba
  montarDiasDoTurno.mockReset().mockImplementation(async (_id: number, turno: string) => [`dias-${turno}`]);
  montarBlocosDoTurno.mockReset().mockImplementation(async (_id: number, turno: string) => [`blocos-${turno}`]);
  montarSemestres.mockReset().mockResolvedValue(["semestres"]);
  montarMaterias.mockReset().mockResolvedValue(["materias"]);
  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// A aba completa, como as funções falsas acima a devolvem
const ABA_COMPLETA = {
  turnos: TURNOS.map((turno) => ({ turno, dias: [`dias-${turno}`], blocos: [`blocos-${turno}`] })),
  semestres: ["semestres"],
  materias: ["materias"],
};

// =====================================================================
// 1. lerDados
// =====================================================================
describe("lerDados", () => {
  async function ler(idAdmin = ID_ADMIN) {
    const res = criarRes(idAdmin);
    await lerDados({} as any, res);
    return res;
  }

  test("devolve os turnos (com dias e blocos), os semestres e as disciplinas", async () => {
    const res = await ler();

    expect(res.json).toHaveBeenCalledWith(ABA_COMPLETA);
    expect(res.status).not.toHaveBeenCalled();
  });

  test("monta os dias e os blocos de cada turno da lista oficial, na ordem", async () => {
    await ler(42);

    expect(montarDiasDoTurno.mock.calls).toEqual(TURNOS.map((turno) => [42, turno]));
    expect(montarBlocosDoTurno.mock.calls).toEqual(TURNOS.map((turno) => [42, turno]));
  });

  test("semestres e disciplinas são buscados pelo administrador logado", async () => {
    await ler(42);

    expect(montarSemestres).toHaveBeenCalledWith(42);
    expect(montarMaterias).toHaveBeenCalledWith(42);
  });

  test("não abre transação nem conexão (só leitura)", async () => {
    await ler();

    expect(getConnection).not.toHaveBeenCalled();
  });

  test.each([
    ["os dias de um turno", () => montarDiasDoTurno.mockRejectedValueOnce(new Error("banco caiu"))],
    ["os blocos de um turno", () => montarBlocosDoTurno.mockRejectedValueOnce(new Error("banco caiu"))],
    ["os semestres", () => montarSemestres.mockRejectedValueOnce(new Error("banco caiu"))],
    ["as disciplinas", () => montarMaterias.mockRejectedValueOnce(new Error("banco caiu"))],
  ])("erro ao buscar %s: 500 e registra no console", async (_nome, quebrar) => {
    quebrar();

    const res = await ler();

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao carregar os dados do curso" });
    expect(erroConsole).toHaveBeenCalledWith("Erro ao ler os dados do curso:", expect.any(Error));
  });
});

// =====================================================================
// 2. salvarDados: validação do corpo (acontece antes de abrir a transação)
// =====================================================================
describe("salvarDados: validação do corpo", () => {
  // Fábricas de itens válidos; cada teste troca só o campo que quer estragar
  const turno = (extra: any = {}) => ({
    turno: "MANHA",
    dias: ["SEGUNDA"],
    qtdAulas: 2,
    blocos: [{ horaInicio: "07:00", duracaoAula: 50 }],
    ...extra,
  });
  const turma = (extra: any = {}) => ({ nome: "A", turno: "MANHA", ...extra });
  const semestre = (numero: number, turmas: any[] = []) => ({ numero, turmas });
  const materia = (extra: any = {}) => ({
    nome: "Algoritmos",
    qtdAulasSemana: 4,
    qtdProfessores: 2,
    numeroSemestre: 1,
    ...extra,
  });

  // Recusa: responde o status com a mensagem e não abre conexão
  async function esperarRecusa(body: any, mensagem: string, status = 400) {
    const res = await salvar(body);

    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.json).toHaveBeenCalledWith({ error: mensagem });
    expect(getConnection).not.toHaveBeenCalled();
    expect(conexao.query).not.toHaveBeenCalled();
  }

  // Aceita: a validação passou e o código seguiu até pedir a conexão (que aqui falha de propósito)
  async function esperarAceito(body: any) {
    getConnection.mockRejectedValue(new Error("parou depois da validação"));
    await salvar(body);

    expect(getConnection).toHaveBeenCalledTimes(1);
  }

  describe("formato geral", () => {
    test.each([
      ["ausente", undefined],
      ["nulo", null],
      ["lista", []],
      ["texto", "dados"],
      ["número", 5],
    ])("corpo %s: 400 'Envie os dados da tela'", async (_nome, corpo) => {
      await esperarRecusa(corpo, "Envie os dados da tela");
    });

    test("corpo vazio {} é aceito (nenhuma seção muda)", async () => {
      await esperarAceito({});
    });

    test("campos desconhecidos são ignorados", async () => {
      await esperarAceito({ qualquerCoisa: 1 });
    });

    test.each([
      ["turnos", "Envie os turnos como lista"],
      ["semestres", "Envie os semestres como lista"],
      ["materias", "Envie as disciplinas como lista"],
    ])("seção %s nula (diferente de ausente) é recusada", async (campo, mensagem) => {
      await esperarRecusa({ [campo]: null }, mensagem);
    });

    test("erro nos turnos vale mais que erro nos semestres e nas disciplinas (vêm primeiro)", async () => {
      await esperarRecusa(
        { turnos: "x", semestres: "x", materias: "x" },
        "Envie os turnos como lista"
      );
    });

    test("erro nos semestres vale mais que erro nas disciplinas", async () => {
      await esperarRecusa(
        { turnos: [turno()], semestres: "x", materias: "x" },
        "Envie os semestres como lista"
      );
    });
  });

  // -------------------------------------------------------------------
  // 2.1 Turnos
  // -------------------------------------------------------------------
  describe("turnos", () => {
    test.each([
      ["turnos como texto", "MANHA", "Envie os turnos como lista"],
      ["turnos como objeto", {}, "Envie os turnos como lista"],
      ["turno ausente", [turno({ turno: undefined })], "Turno inválido"],
      ["turno desconhecido", [turno({ turno: "MADRUGADA" })], "Turno inválido"],
      ["turno que não é texto", [turno({ turno: 1 })], "Turno inválido"],
      ["item nulo na lista", [null], "Turno inválido"],
      ["turno repetido", [turno(), turno()], "O turno MANHA foi enviado mais de uma vez"],
      ["turno repetido com outra caixa", [turno(), turno({ turno: "manha" })], "O turno MANHA foi enviado mais de uma vez"],
      ["dias ausentes", [turno({ dias: undefined })], "Envie os dias do turno MANHA como lista"],
      ["dias como texto", [turno({ dias: "SEGUNDA" })], "Envie os dias do turno MANHA como lista"],
      ["dia domingo", [turno({ dias: ["DOMINGO"] })], "Dia inválido; use de SEGUNDA a SABADO"],
      ["dia desconhecido", [turno({ dias: ["SEGUNDA", "FERIADO"] })], "Dia inválido; use de SEGUNDA a SABADO"],
      ["dia numérico", [turno({ dias: [1] })], "Dia inválido; use de SEGUNDA a SABADO"],
      ["dia vazio", [turno({ dias: [""] })], "Dia inválido; use de SEGUNDA a SABADO"],
      ["dia repetido", [turno({ dias: ["SEGUNDA", "SEGUNDA"] })], "Dia repetido no turno MANHA"],
      ["dia repetido com outra caixa", [turno({ dias: ["segunda", "SEGUNDA"] })], "Dia repetido no turno MANHA"],
      ["blocos ausentes", [turno({ blocos: undefined })], "Envie os blocos do turno MANHA como lista"],
      ["blocos como texto", [turno({ blocos: "07:00" })], "Envie os blocos do turno MANHA como lista"],
    ])("%s: 400", async (_nome, turnos, mensagem) => {
      await esperarRecusa({ turnos }, mensagem);
    });

    test("a mensagem cita o turno certo (TARDE)", async () => {
      await esperarRecusa(
        { turnos: [turno({ turno: "TARDE", dias: "x" })] },
        "Envie os dias do turno TARDE como lista"
      );
    });

    test("turno vazio de dias e de blocos é aceito (turno sem aulas)", async () => {
      await esperarAceito({ turnos: [turno({ dias: [], blocos: [], qtdAulas: undefined })] });
    });

    test("turno e dias em minúsculas, com espaços, são aceitos", async () => {
      await esperarAceito({ turnos: [turno({ turno: " manha ", dias: [" segunda "] })] });
    });

    test("lista vazia de turnos é aceita", async () => {
      await esperarAceito({ turnos: [] });
    });

    test("os seis dias de segunda a sábado são aceitos", async () => {
      await esperarAceito({
        turnos: [turno({ dias: ["SEGUNDA", "TERCA", "QUARTA", "QUINTA", "SEXTA", "SABADO"] })],
      });
    });

    describe("quantidade de aulas por bloco (RF 7.2)", () => {
      const mensagem = "A quantidade de aulas por bloco do turno MANHA deve ser um número inteiro de 1 a 99";

      test.each([
        ["zero", 0],
        ["cem", 100],
        ["negativa", -1],
        ["decimal", 1.5],
        ["texto", "2"],
        ["nula", null],
        ["ausente", undefined],
      ])("qtdAulas %s com bloco: 400", async (_nome, qtdAulas) => {
        await esperarRecusa({ turnos: [turno({ qtdAulas })] }, mensagem);
      });

      test.each([1, 2, 99])("qtdAulas %i é aceita", async (qtdAulas) => {
        await esperarAceito({ turnos: [turno({ qtdAulas, blocos: [{ horaInicio: "01:00", duracaoAula: 1 }] })] });
      });

      test("sem blocos, a quantidade não é exigida", async () => {
        await esperarAceito({ turnos: [turno({ qtdAulas: 0, blocos: [] })] });
      });
    });

    describe("blocos", () => {
      test.each([
        ["ausente", undefined],
        ["vazio", ""],
        ["texto qualquer", "abc"],
        ["sem zero à esquerda", "7:00"],
        ["hora 24", "24:00"],
        ["minuto 60", "07:60"],
        ["com segundos", "07:00:00"],
        ["número", 700],
      ])("horário de início %s: 400", async (_nome, horaInicio) => {
        await esperarRecusa(
          { turnos: [turno({ blocos: [{ horaInicio, duracaoAula: 50 }] })] },
          "Informe o horário de início do bloco 1 do turno MANHA no formato HH:MM"
        );
      });

      test("bloco nulo: 400 (não quebra)", async () => {
        await esperarRecusa(
          { turnos: [turno({ blocos: [null] })] },
          "Informe o horário de início do bloco 1 do turno MANHA no formato HH:MM"
        );
      });

      test("a mensagem cita o número do bloco com erro (2º bloco)", async () => {
        await esperarRecusa(
          {
            turnos: [
              turno({
                blocos: [
                  { horaInicio: "07:00", duracaoAula: 50 },
                  { horaInicio: "9h", duracaoAula: 50 },
                ],
              }),
            ],
          },
          "Informe o horário de início do bloco 2 do turno MANHA no formato HH:MM"
        );
      });

      test.each([
        ["zero", 0],
        ["negativa", -50],
        ["decimal", 45.5],
        ["texto", "50"],
        ["nula", null],
        ["ausente", undefined],
      ])("duração da aula %s: 400", async (_nome, duracaoAula) => {
        await esperarRecusa(
          { turnos: [turno({ blocos: [{ horaInicio: "07:00", duracaoAula }] })] },
          "A duração da aula do bloco 1 do turno MANHA deve ser um número inteiro de minutos maior que zero"
        );
      });

      test("a mensagem da duração cita o número do bloco (2º bloco)", async () => {
        await esperarRecusa(
          {
            turnos: [
              turno({
                blocos: [
                  { horaInicio: "07:00", duracaoAula: 50 },
                  { horaInicio: "10:00", duracaoAula: 0 },
                ],
              }),
            ],
          },
          "A duração da aula do bloco 2 do turno MANHA deve ser um número inteiro de minutos maior que zero"
        );
      });

      test("horário inválido vale mais que duração inválida (vem primeiro)", async () => {
        await esperarRecusa(
          { turnos: [turno({ blocos: [{ horaInicio: "abc", duracaoAula: 0 }] })] },
          "Informe o horário de início do bloco 1 do turno MANHA no formato HH:MM"
        );
      });

      test("duração mínima de 1 minuto é aceita", async () => {
        await esperarAceito({ turnos: [turno({ blocos: [{ horaInicio: "07:00", duracaoAula: 1 }] })] });
      });
    });

    describe("fim do bloco antes da meia-noite", () => {
      test("termina exatamente à meia-noite: 400", async () => {
        // 23:00 + 2 aulas de 30 min = 24:00
        await esperarRecusa(
          { turnos: [turno({ qtdAulas: 2, blocos: [{ horaInicio: "23:00", duracaoAula: 30 }] })] },
          "O bloco 1 do turno MANHA deve terminar antes da meia-noite"
        );
      });

      test("passa da meia-noite: 400", async () => {
        await esperarRecusa(
          { turnos: [turno({ qtdAulas: 4, blocos: [{ horaInicio: "23:00", duracaoAula: 50 }] })] },
          "O bloco 1 do turno MANHA deve terminar antes da meia-noite"
        );
      });

      test("termina um minuto antes da meia-noite: aceito", async () => {
        // 22:59 + 2 x 30 = 23:59
        await esperarAceito({
          turnos: [turno({ qtdAulas: 2, blocos: [{ horaInicio: "22:59", duracaoAula: 30 }] })],
        });
      });

      test("a mensagem cita o bloco certo (2º bloco)", async () => {
        await esperarRecusa(
          {
            turnos: [
              turno({
                qtdAulas: 2,
                blocos: [
                  { horaInicio: "07:00", duracaoAula: 50 },
                  { horaInicio: "23:30", duracaoAula: 30 },
                ],
              }),
            ],
          },
          "O bloco 2 do turno MANHA deve terminar antes da meia-noite"
        );
      });
    });

    describe("intervalo entre blocos (RF 7.3)", () => {
      const doisBlocos = (segundoInicio: string) => ({
        turnos: [
          turno({
            qtdAulas: 2,
            blocos: [
              { horaInicio: "07:00", duracaoAula: 50 }, // termina às 08:40
              { horaInicio: segundoInicio, duracaoAula: 50 },
            ],
          }),
        ],
      });
      const mensagem = "O bloco 2 do turno MANHA deve começar depois do fim do bloco anterior, com um intervalo entre eles";

      test("segundo bloco começa antes do fim do primeiro: 400", async () => {
        await esperarRecusa(doisBlocos("08:00"), mensagem);
      });

      test("segundo bloco começa exatamente quando o primeiro termina (sem intervalo): 400", async () => {
        await esperarRecusa(doisBlocos("08:40"), mensagem);
      });

      test("segundo bloco começa um minuto depois do fim do primeiro: aceito", async () => {
        await esperarAceito(doisBlocos("08:41"));
      });

      test("blocos fora de ordem (o segundo começa antes do primeiro): 400", async () => {
        await esperarRecusa(doisBlocos("06:00"), mensagem);
      });

      test("o terceiro bloco é comparado com o segundo (não com o primeiro)", async () => {
        await esperarRecusa(
          {
            turnos: [
              turno({
                qtdAulas: 2,
                blocos: [
                  { horaInicio: "07:00", duracaoAula: 50 }, // termina às 08:40
                  { horaInicio: "09:00", duracaoAula: 50 }, // termina às 10:40
                  { horaInicio: "10:00", duracaoAula: 50 }, // depois do 1º, mas antes do fim do 2º
                ],
              }),
            ],
          },
          "O bloco 3 do turno MANHA deve começar depois do fim do bloco anterior, com um intervalo entre eles"
        );
      });

      test("três blocos com intervalos são aceitos", async () => {
        await esperarAceito({
          turnos: [
            turno({
              qtdAulas: 2,
              blocos: [
                { horaInicio: "07:00", duracaoAula: 50 },
                { horaInicio: "09:00", duracaoAula: 50 },
                { horaInicio: "11:00", duracaoAula: 50 },
              ],
            }),
          ],
        });
      });
    });

    describe("tamanho de bloco único em todos os turnos (K)", () => {
      const turnoManha = (qtdAulas: number) => turno({ turno: "MANHA", qtdAulas });
      const turnoTarde = (qtdAulas: number) =>
        turno({ turno: "TARDE", qtdAulas, blocos: [{ horaInicio: "13:00", duracaoAula: 50 }] });

      test("turnos com quantidades diferentes: 400", async () => {
        await esperarRecusa({ turnos: [turnoManha(2), turnoTarde(3)] }, ERRO_TAMANHO_UNICO);
      });

      test("turnos com a mesma quantidade: aceitos", async () => {
        await esperarAceito({ turnos: [turnoManha(2), turnoTarde(2)] });
      });

      test("turno sem blocos não conta para a comparação", async () => {
        await esperarAceito({
          turnos: [turnoManha(2), turno({ turno: "TARDE", qtdAulas: 5, blocos: [] })],
        });
      });

      test("três turnos, só o último diferente: 400", async () => {
        await esperarRecusa(
          {
            turnos: [
              turnoManha(2),
              turnoTarde(2),
              turno({ turno: "NOITE", qtdAulas: 4, blocos: [{ horaInicio: "19:00", duracaoAula: 40 }] }),
            ],
          },
          ERRO_TAMANHO_UNICO
        );
      });
    });
  });

  // -------------------------------------------------------------------
  // 2.2 Semestres e turmas
  // -------------------------------------------------------------------
  describe("semestres", () => {
    test.each([
      ["semestres como texto", "1", "Envie os semestres como lista"],
      ["semestres como objeto", {}, "Envie os semestres como lista"],
      ["primeiro semestre numerado 2", [semestre(2)], "Os semestres devem ser numerados 1, 2, 3... sem lacunas"],
      ["numeração com lacuna", [semestre(1), semestre(3)], "Os semestres devem ser numerados 1, 2, 3... sem lacunas"],
      ["numeração repetida", [semestre(1), semestre(1)], "Os semestres devem ser numerados 1, 2, 3... sem lacunas"],
      ["número em texto", [{ numero: "1", turmas: [] }], "Os semestres devem ser numerados 1, 2, 3... sem lacunas"],
      ["semestre nulo", [null], "Os semestres devem ser numerados 1, 2, 3... sem lacunas"],
      ["turmas ausentes", [{ numero: 1 }], "Envie as turmas do 1º semestre como lista"],
      ["turmas como texto", [{ numero: 1, turmas: "A" }], "Envie as turmas do 1º semestre como lista"],
      ["turmas do 2º semestre ausentes", [semestre(1), { numero: 2 }], "Envie as turmas do 2º semestre como lista"],
    ])("%s: 400", async (_nome, semestres, mensagem) => {
      await esperarRecusa({ semestres }, mensagem);
    });

    test("lista vazia de semestres é aceita", async () => {
      await esperarAceito({ semestres: [] });
    });

    test("semestres numerados 1, 2, 3 em ordem são aceitos", async () => {
      await esperarAceito({ semestres: [semestre(1), semestre(2), semestre(3)] });
    });

    describe("turmas", () => {
      test.each([
        ["zero", 0],
        ["negativo", -1],
        ["decimal", 1.5],
        ["texto", "3"],
      ])("id %s: 400 'Turma inválida'", async (_nome, id) => {
        await esperarRecusa({ semestres: [semestre(1, [turma({ id })])] }, "Turma inválida");
      });

      test.each([
        ["ausente", undefined],
        ["nulo", null],
        ["inteiro positivo", 7],
      ])("id %s é aceito", async (_nome, id) => {
        await esperarAceito({ semestres: [semestre(1, [turma({ id })])] });
      });

      test("mesmo id repetido no mesmo semestre: 400", async () => {
        await esperarRecusa(
          { semestres: [semestre(1, [turma({ id: 7 }), turma({ id: 7, nome: "B" })])] },
          "Uma turma foi enviada mais de uma vez"
        );
      });

      test("mesmo id repetido em semestres diferentes: 400", async () => {
        await esperarRecusa(
          { semestres: [semestre(1, [turma({ id: 7 })]), semestre(2, [turma({ id: 7 })])] },
          "Uma turma foi enviada mais de uma vez"
        );
      });

      test("duas turmas novas (sem id) com nomes diferentes são aceitas", async () => {
        await esperarAceito({ semestres: [semestre(1, [turma({ nome: "A" }), turma({ nome: "B" })])] });
      });

      test.each([
        ["duas letras", "AB"],
        ["número", "1"],
        ["vazio", ""],
        ["só espaços", "   "],
        ["ausente", undefined],
        ["letra acentuada", "Á"],
        ["símbolo", "#"],
      ])("nome %s: 400", async (_nome, nome) => {
        await esperarRecusa(
          { semestres: [semestre(1, [turma({ nome })])] },
          "O nome da turma deve ser uma letra de A a Z"
        );
      });

      test.each(["A", "a", " b ", "Z", "z"])("nome %j é aceito (maiúscula ou minúscula, sem espaços)", async (nome) => {
        await esperarAceito({ semestres: [semestre(1, [turma({ nome })])] });
      });

      test("nome repetido no mesmo semestre: 400", async () => {
        await esperarRecusa(
          { semestres: [semestre(1, [turma({ nome: "A" }), turma({ nome: "A" })])] },
          "Turma A repetida no 1º semestre"
        );
      });

      test("nome repetido com outra caixa no mesmo semestre: 400", async () => {
        await esperarRecusa(
          { semestres: [semestre(1, [turma({ nome: "a" }), turma({ nome: "A" })])] },
          "Turma A repetida no 1º semestre"
        );
      });

      test("a mensagem de repetida cita o semestre certo", async () => {
        await esperarRecusa(
          { semestres: [semestre(1), semestre(2, [turma({ nome: "C" }), turma({ nome: "C" })])] },
          "Turma C repetida no 2º semestre"
        );
      });

      test("o mesmo nome em semestres diferentes é aceito", async () => {
        await esperarAceito({ semestres: [semestre(1, [turma({ nome: "A" })]), semestre(2, [turma({ nome: "A" })])] });
      });

      test.each([
        ["ausente", undefined],
        ["desconhecido", "MADRUGADA"],
        ["número", 1],
      ])("turno %s: 400 'Turno inválido'", async (_nome, turnoDaTurma) => {
        await esperarRecusa(
          { semestres: [semestre(1, [turma({ turno: turnoDaTurma })])] },
          "Turno inválido"
        );
      });

      test("turno em minúsculas é aceito", async () => {
        await esperarAceito({ semestres: [semestre(1, [turma({ turno: "tarde" })])] });
      });

      test("id inválido vale mais que nome inválido (vem primeiro)", async () => {
        await esperarRecusa(
          { semestres: [semestre(1, [turma({ id: 0, nome: "AB" })])] },
          "Turma inválida"
        );
      });

      test("nome inválido vale mais que turno inválido (vem primeiro)", async () => {
        await esperarRecusa(
          { semestres: [semestre(1, [turma({ nome: "AB", turno: "X" })])] },
          "O nome da turma deve ser uma letra de A a Z"
        );
      });
    });
  });

  // -------------------------------------------------------------------
  // 2.3 Disciplinas
  // -------------------------------------------------------------------
  describe("disciplinas", () => {
    test.each([
      ["disciplinas como texto", "x", "Envie as disciplinas como lista"],
      ["disciplinas como objeto", {}, "Envie as disciplinas como lista"],
    ])("%s: 400", async (_nome, materias, mensagem) => {
      await esperarRecusa({ materias }, mensagem);
    });

    test("lista vazia de disciplinas é aceita", async () => {
      await esperarAceito({ materias: [] });
    });

    test.each([
      ["zero", 0],
      ["negativo", -1],
      ["decimal", 1.5],
      ["texto", "3"],
    ])("id %s: 400 'Disciplina inválida'", async (_nome, id) => {
      await esperarRecusa({ materias: [materia({ id })] }, "Disciplina inválida");
    });

    test.each([
      ["ausente", undefined],
      ["nulo", null],
      ["inteiro positivo", 5],
    ])("id %s é aceito", async (_nome, id) => {
      await esperarAceito({ materias: [materia({ id })] });
    });

    test("mesmo id repetido: 400", async () => {
      await esperarRecusa(
        { materias: [materia({ id: 5 }), materia({ id: 5, nome: "Outra" })] },
        "Uma disciplina foi enviada mais de uma vez"
      );
    });

    test("duas disciplinas novas (sem id) com nomes diferentes são aceitas", async () => {
      await esperarAceito({ materias: [materia({ nome: "A" }), materia({ nome: "B" })] });
    });

    test.each([
      ["ausente", undefined],
      ["vazio", ""],
      ["só espaços", "   "],
      ["não é texto", 123],
    ])("nome %s: 400", async (_nome, nome) => {
      await esperarRecusa({ materias: [materia({ nome })] }, "Informe o nome da disciplina");
    });

    test("nome com 256 caracteres: 400", async () => {
      await esperarRecusa(
        { materias: [materia({ nome: "a".repeat(256) })] },
        "O nome da disciplina deve ter no máximo 255 caracteres"
      );
    });

    test("nome com 255 caracteres é aceito", async () => {
      await esperarAceito({ materias: [materia({ nome: "a".repeat(255) })] });
    });

    test("os espaços das pontas não contam no limite do nome", async () => {
      await esperarAceito({ materias: [materia({ nome: `  ${"a".repeat(255)}  ` })] });
    });

    describe.each([
      ["qtdAulasSemana", "A quantidade de aulas por semana deve ser um número inteiro de 1 a 99"],
      ["qtdProfessores", "A quantidade de professores deve ser um número inteiro de 1 a 99"],
    ])("%s", (campo, mensagem) => {
      test.each([
        ["zero", 0],
        ["cem", 100],
        ["negativa", -1],
        ["decimal", 2.5],
        ["texto", "4"],
        ["nula", null],
        ["ausente", undefined],
      ])("valor %s: 400", async (_nome, valor) => {
        await esperarRecusa({ materias: [materia({ [campo]: valor })] }, mensagem);
      });

      test.each([1, 99])("valor %i é aceito", async (valor) => {
        await esperarAceito({ materias: [materia({ [campo]: valor })] });
      });
    });

    test.each([
      ["zero", 0],
      ["negativo", -1],
      ["decimal", 1.5],
      ["texto", "1"],
      ["nulo", null],
      ["ausente", undefined],
    ])("número do semestre %s: 400", async (_nome, numeroSemestre) => {
      await esperarRecusa({ materias: [materia({ numeroSemestre })] }, "Informe o semestre da disciplina");
    });

    test("nome inválido vale mais que quantidade inválida (vem primeiro)", async () => {
      await esperarRecusa(
        { materias: [materia({ nome: "", qtdAulasSemana: 0 })] },
        "Informe o nome da disciplina"
      );
    });

    test("quantidade de aulas inválida vale mais que quantidade de professores inválida", async () => {
      await esperarRecusa(
        { materias: [materia({ qtdAulasSemana: 0, qtdProfessores: 0 })] },
        "A quantidade de aulas por semana deve ser um número inteiro de 1 a 99"
      );
    });

    describe("nome repetido no mesmo semestre (409)", () => {
      const mensagem = "Já existe uma disciplina com este nome neste semestre";

      test("mesmo nome e mesmo semestre: 409", async () => {
        await esperarRecusa({ materias: [materia(), materia()] }, mensagem, 409);
      });

      test("mesmo nome com outra caixa e espaços: 409", async () => {
        await esperarRecusa(
          { materias: [materia({ nome: "Algoritmos" }), materia({ nome: "  ALGORITMOS " })] },
          mensagem,
          409
        );
      });

      test("mesmo nome em disciplinas com ids diferentes (mesmo semestre): 409", async () => {
        await esperarRecusa({ materias: [materia({ id: 1 }), materia({ id: 2 })] }, mensagem, 409);
      });

      test("mesmo nome em semestres diferentes é aceito", async () => {
        await esperarAceito({ materias: [materia({ numeroSemestre: 1 }), materia({ numeroSemestre: 2 })] });
      });

      test("nomes diferentes no mesmo semestre são aceitos", async () => {
        await esperarAceito({ materias: [materia({ nome: "A" }), materia({ nome: "B" })] });
      });
    });

    describe("semestre da disciplina x semestres enviados", () => {
      test("disciplina num semestre que não está na lista enviada: 400 'Semestre inválido'", async () => {
        await esperarRecusa(
          { semestres: [semestre(1)], materias: [materia({ numeroSemestre: 2 })] },
          "Semestre inválido"
        );
      });

      test("disciplina no último semestre enviado é aceita", async () => {
        await esperarAceito({
          semestres: [semestre(1), semestre(2)],
          materias: [materia({ numeroSemestre: 2 })],
        });
      });

      test("sem a lista de semestres no corpo, essa conferência fica para a gravação", async () => {
        await esperarAceito({ materias: [materia({ numeroSemestre: 99 })] });
      });

      test("lista de semestres vazia: qualquer disciplina é recusada", async () => {
        await esperarRecusa({ semestres: [], materias: [materia({ numeroSemestre: 1 })] }, "Semestre inválido");
      });
    });
  });
});

// =====================================================================
// 3. salvarDados: gravação (tudo ou nada, dentro da transação)
// =====================================================================
describe("salvarDados: gravação", () => {
  // ---------- Banco falso ----------
  // Estado do administrador no banco; cada teste troca só o que importa
  const estadoDoBanco = (extra: any = {}) => ({
    semestres: [{ id_semestre: 100 }, { id_semestre: 101 }],
    turmas: [
      { id_turma: 10, id_semestre: 100, nome: "A", turno: "MANHA", em_uso: 0 },
      { id_turma: 11, id_semestre: 101, nome: "B", turno: "TARDE", em_uso: 0 },
    ],
    materias: [
      { id_materia: 20, id_semestre: 100, nome: "Algoritmos", qtd_aulas_semana: 4, qtd_professores: 1, em_uso: 0 },
      { id_materia: 21, id_semestre: 101, nome: "Banco de Dados", qtd_aulas_semana: 2, qtd_professores: 1, em_uso: 0 },
    ],
    tamanhos: [] as any[], // blocos de cada turno: { turno, qtd_aulas }
    semestreEmUso: {} as any, // id do semestre -> 1 se ainda tem coisa presa a ele
    dias: {} as any, // turno -> linhas de dia_letivo
    blocos: {} as any, // turno -> linhas de bloco_aula
    proximoSemestre: 200,
    proximoBloco: 500,
    ...extra,
  });

  // Responde cada SELECT pelo texto da consulta; qualquer INSERT/UPDATE/DELETE devolve sucesso
  function prepararBanco(extra: any = {}) {
    const e: any = estadoDoBanco(extra);
    getConnection.mockResolvedValue(conexao);
    conexao.query.mockImplementation(async (sql: string, params?: any[]) => {
      const s = String(sql).replace(/\s+/g, " ");
      if (s.startsWith("SELECT id_usuario FROM administrador")) return [[{ id_usuario: ID_ADMIN }]];
      if (s.startsWith("SELECT id_semestre FROM semestre")) return [e.semestres];
      if (s.includes("FROM turma t JOIN semestre s")) return [e.turmas];
      if (s.includes("FROM materia m JOIN semestre s")) return [e.materias];
      if (s.startsWith("SELECT DISTINCT turno, qtd_aulas")) return [e.tamanhos];
      if (s.includes("FROM geracao_horario g WHERE g.id_semestre")) {
        return [[{ em_uso: e.semestreEmUso[params![0]] ?? 0 }]];
      }
      if (s.includes("FROM dia_letivo d")) return [e.dias[params![1]] ?? []];
      if (s.includes("FROM bloco_aula b")) return [e.blocos[params![1]] ?? []];
      if (s.startsWith("INSERT INTO semestre")) return [{ insertId: e.proximoSemestre++ }];
      if (s.startsWith("INSERT INTO bloco_aula")) return [{ insertId: e.proximoBloco++ }];
      return [{ affectedRows: 1, insertId: 0 }];
    });
    return e;
  }

  // Faz qualquer comando cujo texto combine com o padrão falhar com o erro dado
  function falharQuando(padrao: RegExp, erro: any) {
    const original = conexao.query.getMockImplementation();
    conexao.query.mockImplementation(async (sql: string, params?: any[]) => {
      if (padrao.test(String(sql).replace(/\s+/g, " "))) throw erro;
      return original!(sql, params);
    });
  }

  // Só os comandos que gravam, na ordem em que foram feitos
  const escritas = (): [string, any][] =>
    conexao.query.mock.calls
      .map((c: any): [string, any] => [String(c[0]).replace(/\s+/g, " "), c[1]])
      .filter(([sql]: [string, any]) => /^(INSERT|UPDATE|DELETE)/.test(sql));

  // Textos exatos dos comandos de gravação do controller
  const SQL = {
    delMateria: "DELETE FROM materia WHERE id_materia = ?",
    delTurma: "DELETE FROM turma WHERE id_turma = ?",
    updTurma: "UPDATE turma SET turno = ? WHERE id_turma = ?",
    delSemestre: "DELETE FROM semestre WHERE id_semestre = ?",
    insSemestre: "INSERT INTO semestre (id_admin, nome) VALUES (?, ?)",
    insTurma: "INSERT INTO turma (id_semestre, nome, turno) VALUES ?",
    insMateria: "INSERT INTO materia (id_semestre, nome, qtd_aulas_semana, qtd_professores) VALUES (?, ?, ?, ?)",
    updMateria:
      "UPDATE materia SET nome = ?, id_semestre = ?, qtd_aulas_semana = ?, qtd_professores = ? WHERE id_materia = ?",
    delDia: "DELETE FROM dia_letivo WHERE id_dia_letivo = ?",
    insDia: "INSERT INTO dia_letivo (id_admin, dia_semana, turno) VALUES ?",
    delSlots: "DELETE FROM slot_aula WHERE id_bloco = ?",
    delBloco: "DELETE FROM bloco_aula WHERE id_bloco = ?",
    insBloco:
      "INSERT INTO bloco_aula (id_admin, turno, ordem, qtd_aulas, hora_inicio, hora_fim) VALUES (?, ?, ?, ?, ?, ?)",
    insSlots: "INSERT INTO slot_aula (id_bloco, numero_aula, hora_inicio, hora_fim) VALUES ?",
  };

  // Corpos que mantêm o que já está no banco (nenhuma gravação)
  const semestresIguais = () => [
    { numero: 1, turmas: [{ id: 10, nome: "A", turno: "MANHA" }] },
    { numero: 2, turmas: [{ id: 11, nome: "B", turno: "TARDE" }] },
  ];
  const materiasIguais = () => [
    { id: 20, nome: "Algoritmos", qtdAulasSemana: 4, qtdProfessores: 1, numeroSemestre: 1 },
    { id: 21, nome: "Banco de Dados", qtdAulasSemana: 2, qtdProfessores: 1, numeroSemestre: 2 },
  ];
  const turnoManha = (extra: any = {}) => ({
    turno: "MANHA",
    dias: [],
    qtdAulas: 2,
    blocos: [{ horaInicio: "07:00", duracaoAula: 50 }],
    ...extra,
  });

  // Recusa durante a gravação: status e mensagem do erro, tudo desfeito e a conexão devolvida
  function esperarRecusaNaGravacao(res: any, status: number, mensagem: string) {
    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.json).toHaveBeenCalledWith({ error: mensagem });
    expect(conexao.rollback).toHaveBeenCalledTimes(1);
    expect(conexao.commit).not.toHaveBeenCalled();
    expect(conexao.release).toHaveBeenCalledTimes(1);
    expect(erroConsole).not.toHaveBeenCalled();
  }

  // -------------------------------------------------------------------
  // 3.1 Transação e resposta
  // -------------------------------------------------------------------
  describe("transação e resposta", () => {
    test("corpo vazio: não grava nada e devolve 'Dados salvos' com a aba completa", async () => {
      prepararBanco();

      const res = await salvar({});

      expect(escritas()).toEqual([]);
      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({ message: "Dados salvos", ...ABA_COMPLETA });
    });

    test("transação: begin → travar o administrador → gravações → commit → release, sem rollback", async () => {
      prepararBanco();

      await salvar({ materias: [] });

      expect(getConnection).toHaveBeenCalledTimes(1);
      expect(conexao.beginTransaction).toHaveBeenCalledTimes(1);
      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(conexao.rollback).not.toHaveBeenCalled();
      const ordemBegin = conexao.beginTransaction.mock.invocationCallOrder[0];
      const ordemPrimeira = Math.min(...conexao.query.mock.invocationCallOrder);
      const ordemUltima = Math.max(...conexao.query.mock.invocationCallOrder);
      const ordemCommit = conexao.commit.mock.invocationCallOrder[0];
      const ordemRelease = conexao.release.mock.invocationCallOrder[0];
      expect(ordemBegin).toBeLessThan(ordemPrimeira);
      expect(ordemUltima).toBeLessThan(ordemCommit);
      expect(ordemCommit).toBeLessThan(ordemRelease);
    });

    test("a primeira consulta trava o administrador (FOR UPDATE), antes de ler o estado atual", async () => {
      prepararBanco();

      await salvar({}, 42);

      const chamadas = conexao.query.mock.calls;
      expect(String(chamadas[0][0])).toContain("FROM administrador WHERE id_usuario = ? FOR UPDATE");
      expect(chamadas[0][1]).toEqual([42]);
      // depois do lock: semestres, turmas e disciplinas do administrador
      expect(String(chamadas[1][0])).toContain("FROM semestre WHERE id_admin = ?");
      expect(chamadas[1][1]).toEqual([42]);
      expect(String(chamadas[2][0])).toContain("FROM turma t");
      expect(chamadas[2][1]).toEqual([42]);
      expect(String(chamadas[3][0])).toContain("FROM materia m");
      expect(chamadas[3][1]).toEqual([42]);
    });

    test("só lê as disciplinas ativas do administrador", async () => {
      prepararBanco();

      await salvar({});

      const sql = String(conexao.query.mock.calls[3][0]).replace(/\s+/g, " ");
      expect(sql).toContain("s.id_admin = ?");
      expect(sql).toContain("m.ativo = TRUE");
    });

    test("a aba devolvida é montada depois do commit, para o administrador logado", async () => {
      prepararBanco();

      await salvar({}, 42);

      expect(montarSemestres).toHaveBeenCalledWith(42);
      expect(montarMaterias).toHaveBeenCalledWith(42);
      expect(montarDiasDoTurno.mock.calls).toEqual(TURNOS.map((t) => [42, t]));
      expect(montarBlocosDoTurno.mock.calls).toEqual(TURNOS.map((t) => [42, t]));
      expect(conexao.commit.mock.invocationCallOrder[0]).toBeLessThan(montarSemestres.mock.invocationCallOrder[0]);
    });

    test("corpo inválido não abre conexão nem monta a aba", async () => {
      prepararBanco();

      await salvar({ turnos: "x" });

      expect(getConnection).not.toHaveBeenCalled();
      expect(montarSemestres).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------
  // 3.2 Os ids enviados precisam ser do administrador
  // -------------------------------------------------------------------
  describe("pertencimento dos ids (400)", () => {
    test("turma com id que não existe: 'Turma inválida' e tudo desfeito", async () => {
      prepararBanco();

      const res = await salvar({ semestres: [{ numero: 1, turmas: [{ id: 999, nome: "A", turno: "MANHA" }] }] });

      esperarRecusaNaGravacao(res, 400, "Turma inválida");
      expect(escritas()).toEqual([]);
    });

    test("turma enviada em outro semestre: 400 com o nome e o número do semestre", async () => {
      prepararBanco();

      // a turma 10 (A) é do 1º semestre, mas veio no 2º
      const res = await salvar({
        semestres: [
          { numero: 1, turmas: [] },
          { numero: 2, turmas: [{ id: 10, nome: "A", turno: "MANHA" }] },
        ],
      });

      esperarRecusaNaGravacao(res, 400, "A turma A não pertence ao 2º semestre");
    });

    test("turma com o nome trocado: 400 'não pode ser renomeada'", async () => {
      prepararBanco();

      const res = await salvar({ semestres: [{ numero: 1, turmas: [{ id: 10, nome: "Z", turno: "MANHA" }] }] });

      esperarRecusaNaGravacao(res, 400, "A turma A não pode ser renomeada");
    });

    test("o mesmo nome em minúscula não conta como renomear (a validação põe em maiúscula)", async () => {
      prepararBanco();

      const res = await salvar({
        semestres: [
          { numero: 1, turmas: [{ id: 10, nome: "a", turno: "MANHA" }] },
          { numero: 2, turmas: [{ id: 11, nome: "B", turno: "TARDE" }] },
        ],
      });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([]);
    });

    test("disciplina com id que não existe: 400 'Disciplina inválida'", async () => {
      prepararBanco();

      const res = await salvar({
        materias: [{ id: 999, nome: "X", qtdAulasSemana: 1, qtdProfessores: 1, numeroSemestre: 1 }],
      });

      esperarRecusaNaGravacao(res, 400, "Disciplina inválida");
    });

    test("disciplina num semestre que não existe no banco (sem lista de semestres): 400 'Semestre inválido'", async () => {
      prepararBanco(); // o administrador tem 2 semestres

      const res = await salvar({
        materias: [{ id: null, nome: "X", qtdAulasSemana: 1, qtdProfessores: 1, numeroSemestre: 3 }],
      });

      esperarRecusaNaGravacao(res, 400, "Semestre inválido");
    });

    test("disciplina no último semestre existente é aceita", async () => {
      prepararBanco();

      const res = await salvar({
        materias: [
          ...materiasIguais(),
          { id: null, nome: "Nova", qtdAulasSemana: 1, qtdProfessores: 1, numeroSemestre: 2 },
        ],
      });

      expect(res.status).not.toHaveBeenCalled();
    });

    test("disciplina nova num semestre que será criado neste mesmo salvamento é aceita", async () => {
      prepararBanco();

      const res = await salvar({
        semestres: [...semestresIguais(), { numero: 3, turmas: [] }],
        materias: [
          ...materiasIguais(),
          { id: null, nome: "Nova", qtdAulasSemana: 1, qtdProfessores: 1, numeroSemestre: 3 },
        ],
      });

      expect(res.status).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------
  // 3.3 Tamanho de bloco único (K), com os turnos que não vieram no corpo
  // -------------------------------------------------------------------
  describe("tamanho de bloco único com os turnos que ficam como estão", () => {
    test("turno enviado com tamanho diferente de um turno que não veio: 400", async () => {
      prepararBanco({ tamanhos: [{ turno: "TARDE", qtd_aulas: 5 }] });

      const res = await salvar({ turnos: [turnoManha({ qtdAulas: 4 })] });

      esperarRecusaNaGravacao(res, 400, ERRO_TAMANHO_UNICO);
    });

    test("o tamanho do banco de um turno que também veio no corpo é ignorado", async () => {
      prepararBanco({ tamanhos: [{ turno: "TARDE", qtd_aulas: 5 }] });

      const res = await salvar({
        turnos: [
          turnoManha({ qtdAulas: 4 }),
          { turno: "TARDE", dias: [], qtdAulas: 4, blocos: [{ horaInicio: "13:00", duracaoAula: 50 }] },
        ],
      });

      expect(res.status).not.toHaveBeenCalled();
    });

    test("turno que não veio com o mesmo tamanho: aceito", async () => {
      prepararBanco({ tamanhos: [{ turno: "TARDE", qtd_aulas: 4 }] });

      const res = await salvar({ turnos: [turnoManha({ qtdAulas: 4 })] });

      expect(res.status).not.toHaveBeenCalled();
    });

    test("turno enviado sem blocos não entra na comparação", async () => {
      prepararBanco({ tamanhos: [{ turno: "TARDE", qtd_aulas: 5 }] });

      const res = await salvar({ turnos: [turnoManha({ qtdAulas: 0, blocos: [] })] });

      expect(res.status).not.toHaveBeenCalled();
    });

    test("consulta os tamanhos do administrador logado", async () => {
      prepararBanco();

      await salvar({ turnos: [turnoManha()] }, 42);

      const consulta = conexao.query.mock.calls.find((c: any) => String(c[0]).includes("SELECT DISTINCT turno, qtd_aulas"))!;
      expect(consulta[1]).toEqual([42]);
    });

    test("sem turnos no corpo, a consulta dos tamanhos nem é feita", async () => {
      prepararBanco();

      await salvar({ semestres: semestresIguais() });

      const consultas = conexao.query.mock.calls.map((c: any) => String(c[0]));
      expect(consultas.some((s: string) => s.includes("SELECT DISTINCT turno, qtd_aulas"))).toBe(false);
    });
  });

  // -------------------------------------------------------------------
  // 3.4 Disciplinas que saem (passo 1)
  // -------------------------------------------------------------------
  describe("disciplinas que saem", () => {
    test("a disciplina que não veio no corpo é apagada", async () => {
      prepararBanco();

      const res = await salvar({ materias: [materiasIguais()[0]] }); // a 21 saiu

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([[SQL.delMateria, [21]]]);
    });

    test("lista vazia de disciplinas apaga todas, na ordem do banco", async () => {
      prepararBanco();

      await salvar({ materias: [] });

      expect(escritas()).toEqual([
        [SQL.delMateria, [20]],
        [SQL.delMateria, [21]],
      ]);
    });

    test("sem a lista de disciplinas no corpo, nenhuma é apagada", async () => {
      prepararBanco();

      await salvar({ semestres: semestresIguais() });

      expect(escritas()).toEqual([]);
    });

    test("disciplina em uso (respostas ou horários) que sairia: 409 e tudo desfeito (RN-11)", async () => {
      const e = estadoDoBanco();
      e.materias[1].em_uso = 1;
      prepararBanco(e);

      const res = await salvar({ materias: [materiasIguais()[0]] });

      esperarRecusaNaGravacao(
        res,
        409,
        'A disciplina "Banco de Dados" já é usada em respostas de professores ou em horários e não pode ser excluída'
      );
    });

    test("disciplina em uso que continua na lista não dá erro", async () => {
      const e = estadoDoBanco();
      e.materias[0].em_uso = 1;
      prepararBanco(e);

      const res = await salvar({ materias: materiasIguais() });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([]);
    });

    test("se uma disciplina livre sai antes de uma em uso, a gravação é desfeita (rollback)", async () => {
      const e = estadoDoBanco();
      e.materias[1].em_uso = 1;
      prepararBanco(e);

      const res = await salvar({ materias: [] }); // apaga a 20 (livre) e esbarra na 21 (em uso)

      expect(res.status).toHaveBeenCalledWith(409);
      expect(escritas()).toEqual([[SQL.delMateria, [20]]]);
      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------
  // 3.5 Turmas que saem ou mudam de turno (passo 2)
  // -------------------------------------------------------------------
  describe("turmas que saem ou mudam de turno", () => {
    test("a turma que não veio no corpo é apagada", async () => {
      prepararBanco();

      const res = await salvar({
        semestres: [semestresIguais()[0], { numero: 2, turmas: [] }],
      });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([[SQL.delTurma, [11]]]);
    });

    test("turma em uso (aulas ou pendências) que sairia: 409 com o nome e o semestre", async () => {
      const e = estadoDoBanco();
      e.turmas[1].em_uso = 1;
      prepararBanco(e);

      const res = await salvar({ semestres: [semestresIguais()[0], { numero: 2, turmas: [] }] });

      esperarRecusaNaGravacao(res, 409, "A turma B do 2º semestre é usada em horários gerados e não pode ser retirada");
    });

    test("turma que muda de turno é atualizada", async () => {
      prepararBanco();

      const res = await salvar({
        semestres: [
          { numero: 1, turmas: [{ id: 10, nome: "A", turno: "NOITE" }] },
          semestresIguais()[1],
        ],
      });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([[SQL.updTurma, ["NOITE", 10]]]);
    });

    test("turma em uso que muda de turno: 409", async () => {
      const e = estadoDoBanco();
      e.turmas[0].em_uso = 1;
      prepararBanco(e);

      const res = await salvar({
        semestres: [{ numero: 1, turmas: [{ id: 10, nome: "A", turno: "NOITE" }] }, semestresIguais()[1]],
      });

      esperarRecusaNaGravacao(res, 409, "A turma A do 1º semestre é usada em horários gerados e não pode mudar de turno");
    });

    test("turma em uso que continua igual não dá erro nem grava", async () => {
      const e = estadoDoBanco();
      e.turmas[0].em_uso = 1;
      prepararBanco(e);

      const res = await salvar({ semestres: semestresIguais() });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([]);
    });

    test("turno da turma em minúsculas é gravado em maiúsculas", async () => {
      prepararBanco();

      await salvar({
        semestres: [{ numero: 1, turmas: [{ id: 10, nome: "A", turno: "tarde" }] }, semestresIguais()[1]],
      });

      expect(escritas()).toEqual([[SQL.updTurma, ["TARDE", 10]]]);
    });

    test("sem a lista de semestres no corpo, nenhuma turma é tocada", async () => {
      prepararBanco();

      await salvar({ materias: materiasIguais() });

      expect(escritas()).toEqual([]);
    });
  });

  // -------------------------------------------------------------------
  // 3.6 Semestres (passos 3 e 4)
  // -------------------------------------------------------------------
  describe("semestres", () => {
    test("o semestre a mais no banco (o último) é apagado", async () => {
      prepararBanco();

      const res = await salvar({ semestres: [semestresIguais()[0]] });

      expect(res.status).not.toHaveBeenCalled();
      // antes de apagar o semestre, a turma dele sai (passo 2); depois o semestre
      expect(escritas()).toEqual([
        [SQL.delTurma, [11]],
        [SQL.delSemestre, [101]],
      ]);
    });

    test("antes de apagar o semestre, confere se ainda há algo preso a ele (4 vezes o id)", async () => {
      prepararBanco();

      await salvar({ semestres: [semestresIguais()[0]] });

      const consulta = conexao.query.mock.calls.find((c: any) => String(c[0]).includes("FROM geracao_horario g"))!;
      expect(consulta[1]).toEqual([101, 101, 101, 101]);
      const sql = String(consulta[0]).replace(/\s+/g, " ");
      expect(sql).toContain("FROM materia m WHERE m.id_semestre = ?");
      expect(sql).toContain("FROM formulario f WHERE f.id_semestre = ?");
      expect(sql).toContain("FROM turma t WHERE t.id_semestre = ?");
    });

    test("semestre com algo em uso: 409 com o número do semestre", async () => {
      prepararBanco({ semestreEmUso: { 101: 1 } });

      const res = await salvar({ semestres: [semestresIguais()[0]] });

      esperarRecusaNaGravacao(
        res,
        409,
        "O 2º semestre possui disciplinas, formulários, horários ou turmas em uso e não pode ser excluído"
      );
    });

    test("apagar vários semestres: sai primeiro o último, depois o penúltimo", async () => {
      prepararBanco({
        semestres: [{ id_semestre: 100 }, { id_semestre: 101 }, { id_semestre: 102 }],
        turmas: [],
        materias: [],
      });

      await salvar({ semestres: [{ numero: 1, turmas: [] }] });

      expect(escritas()).toEqual([
        [SQL.delSemestre, [102]],
        [SQL.delSemestre, [101]],
      ]);
      const consultas = conexao.query.mock.calls.filter((c: any) => String(c[0]).includes("FROM geracao_horario g"));
      expect(consultas.map((c: any) => c[1][0])).toEqual([102, 101]);
    });

    test("se o penúltimo semestre está em uso, a mensagem cita o número dele (e o último já tinha saído)", async () => {
      prepararBanco({
        semestres: [{ id_semestre: 100 }, { id_semestre: 101 }, { id_semestre: 102 }],
        turmas: [],
        materias: [],
        semestreEmUso: { 101: 1 },
      });

      const res = await salvar({ semestres: [{ numero: 1, turmas: [] }] });

      esperarRecusaNaGravacao(
        res,
        409,
        "O 2º semestre possui disciplinas, formulários, horários ou turmas em uso e não pode ser excluído"
      );
      expect(escritas()).toEqual([[SQL.delSemestre, [102]]]);
    });

    test("semestre novo é criado no fim, com o nome numerado", async () => {
      prepararBanco();

      const res = await salvar({ semestres: [...semestresIguais(), { numero: 3, turmas: [] }] });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([[SQL.insSemestre, [ID_ADMIN, "3º Semestre"]]]);
    });

    test("vários semestres novos: cada um com o seu número", async () => {
      prepararBanco();

      await salvar({
        semestres: [...semestresIguais(), { numero: 3, turmas: [] }, { numero: 4, turmas: [] }],
      });

      expect(escritas()).toEqual([
        [SQL.insSemestre, [ID_ADMIN, "3º Semestre"]],
        [SQL.insSemestre, [ID_ADMIN, "4º Semestre"]],
      ]);
    });

    test("o mesmo número de semestres não apaga nem cria nenhum", async () => {
      prepararBanco();

      await salvar({ semestres: semestresIguais() });

      expect(escritas()).toEqual([]);
    });

    test("sem a lista de semestres no corpo, nenhum semestre é apagado nem criado", async () => {
      prepararBanco();

      await salvar({ materias: materiasIguais() });

      expect(escritas()).toEqual([]);
    });

    test("administrador sem semestres: os do corpo são criados", async () => {
      prepararBanco({ semestres: [], turmas: [], materias: [] });

      await salvar({ semestres: [{ numero: 1, turmas: [] }, { numero: 2, turmas: [] }] });

      expect(escritas()).toEqual([
        [SQL.insSemestre, [ID_ADMIN, "1º Semestre"]],
        [SQL.insSemestre, [ID_ADMIN, "2º Semestre"]],
      ]);
    });
  });

  describe("turmas novas", () => {
    test("entram numa só gravação, com o id do semestre, o nome e o turno", async () => {
      prepararBanco();

      await salvar({
        semestres: [
          { numero: 1, turmas: [{ id: 10, nome: "A", turno: "MANHA" }, { nome: "C", turno: "TARDE" }] },
          { numero: 2, turmas: [{ id: 11, nome: "B", turno: "TARDE" }, { nome: "D", turno: "NOITE" }] },
        ],
      });

      expect(escritas()).toEqual([
        [
          SQL.insTurma,
          [
            [
              [100, "C", "TARDE"],
              [101, "D", "NOITE"],
            ],
          ],
        ],
      ]);
    });

    test("nome e turno são gravados em maiúsculas e sem espaços", async () => {
      prepararBanco();

      await salvar({
        semestres: [{ numero: 1, turmas: [{ id: 10, nome: "A", turno: "MANHA" }, { nome: " c ", turno: "tarde" }] }, semestresIguais()[1]],
      });

      expect(escritas()).toEqual([[SQL.insTurma, [[[100, "C", "TARDE"]]]]]);
    });

    test("turma nova num semestre criado agora usa o id do semestre novo", async () => {
      prepararBanco(); // o próximo semestre recebe o id 200

      await salvar({
        semestres: [...semestresIguais(), { numero: 3, turmas: [{ nome: "A", turno: "NOITE" }] }],
      });

      expect(escritas()).toEqual([
        [SQL.insSemestre, [ID_ADMIN, "3º Semestre"]],
        [SQL.insTurma, [[[200, "A", "NOITE"]]]],
      ]);
    });

    test("sem turmas novas, nenhum INSERT de turma é feito", async () => {
      prepararBanco();

      await salvar({ semestres: semestresIguais() });

      expect(escritas().some(([sql]) => sql === SQL.insTurma)).toBe(false);
    });
  });

  // -------------------------------------------------------------------
  // 3.7 Disciplinas novas e alteradas (passo 5)
  // -------------------------------------------------------------------
  describe("disciplinas novas e alteradas", () => {
    test("disciplina nova (sem id) é inserida no semestre indicado", async () => {
      prepararBanco();

      await salvar({
        materias: [
          ...materiasIguais(),
          { id: null, nome: "Redes", qtdAulasSemana: 3, qtdProfessores: 2, numeroSemestre: 2 },
        ],
      });

      expect(escritas()).toEqual([[SQL.insMateria, [101, "Redes", 3, 2]]]);
    });

    test("disciplina nova num semestre criado agora usa o id do semestre novo", async () => {
      prepararBanco();

      await salvar({
        semestres: [...semestresIguais(), { numero: 3, turmas: [] }],
        materias: [
          ...materiasIguais(),
          { id: null, nome: "Redes", qtdAulasSemana: 3, qtdProfessores: 2, numeroSemestre: 3 },
        ],
      });

      expect(escritas()).toEqual([
        [SQL.insSemestre, [ID_ADMIN, "3º Semestre"]],
        [SQL.insMateria, [200, "Redes", 3, 2]],
      ]);
    });

    test("o nome da disciplina é gravado sem espaços nas pontas", async () => {
      prepararBanco();

      await salvar({
        materias: [
          ...materiasIguais(),
          { nome: "  Redes  ", qtdAulasSemana: 3, qtdProfessores: 2, numeroSemestre: 1 },
        ],
      });

      expect(escritas()[0][1][1]).toBe("Redes");
    });

    test("disciplinas iguais às do banco não geram gravação", async () => {
      prepararBanco();

      const res = await salvar({ materias: materiasIguais() });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([]);
    });

    test.each([
      ["o nome", { nome: "Algoritmos II" }, ["Algoritmos II", 100, 4, 1, 20]],
      ["o semestre", { numeroSemestre: 2 }, ["Algoritmos", 101, 4, 1, 20]],
      ["a quantidade de aulas por semana", { qtdAulasSemana: 5 }, ["Algoritmos", 100, 5, 1, 20]],
      ["a quantidade de professores", { qtdProfessores: 3 }, ["Algoritmos", 100, 4, 3, 20]],
    ])("mudar %s atualiza a disciplina", async (_nome, mudanca, params) => {
      prepararBanco();

      const res = await salvar({ materias: [{ ...materiasIguais()[0], ...mudanca }, materiasIguais()[1]] });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([[SQL.updMateria, params]]);
    });

    test.each([
      ["o nome", { nome: "Algoritmos II" }],
      ["o semestre", { numeroSemestre: 2 }],
      ["a quantidade de aulas por semana", { qtdAulasSemana: 5 }],
      ["a quantidade de professores", { qtdProfessores: 3 }],
    ])("mudar %s de uma disciplina em uso: 409 e tudo desfeito", async (_nome, mudanca) => {
      const e = estadoDoBanco();
      e.materias[0].em_uso = 1;
      prepararBanco(e);

      const res = await salvar({ materias: [{ ...materiasIguais()[0], ...mudanca }, materiasIguais()[1]] });

      esperarRecusaNaGravacao(
        res,
        409,
        'A disciplina "Algoritmos" já é usada em respostas de professores ou em horários e não pode ser alterada'
      );
      expect(escritas()).toEqual([]);
    });

    test("disciplina em uso sem mudança: nada acontece", async () => {
      const e = estadoDoBanco();
      e.materias[0].em_uso = 1;
      prepararBanco(e);

      const res = await salvar({ materias: materiasIguais() });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([]);
    });

    test("várias disciplinas novas e alteradas são gravadas na ordem do corpo", async () => {
      prepararBanco();

      await salvar({
        materias: [
          { id: null, nome: "Redes", qtdAulasSemana: 3, qtdProfessores: 2, numeroSemestre: 1 },
          { ...materiasIguais()[0], qtdAulasSemana: 6 },
          materiasIguais()[1],
          { id: null, nome: "SO", qtdAulasSemana: 2, qtdProfessores: 1, numeroSemestre: 2 },
        ],
      });

      expect(escritas()).toEqual([
        [SQL.insMateria, [100, "Redes", 3, 2]],
        [SQL.updMateria, ["Algoritmos", 100, 6, 1, 20]],
        [SQL.insMateria, [101, "SO", 2, 1]],
      ]);
    });
  });

  // -------------------------------------------------------------------
  // 3.8 Dias de cada turno (passo 6)
  // -------------------------------------------------------------------
  describe("dias dos turnos", () => {
    const diasDoBanco = (...linhas: [number, string, number?][]) =>
      linhas.map(([id, dia, emUso]) => ({ id_dia_letivo: id, dia_semana: dia, em_uso: emUso ?? 0 }));

    test("consulta os dias do turno do administrador logado", async () => {
      prepararBanco();

      await salvar({ turnos: [turnoManha()] }, 42);

      const consulta = conexao.query.mock.calls.find((c: any) => String(c[0]).includes("FROM dia_letivo d"))!;
      expect(consulta[1]).toEqual([42, "MANHA"]);
    });

    test("dia novo é inserido; dia que continua não gera gravação", async () => {
      prepararBanco({ dias: { MANHA: diasDoBanco([1, "SEGUNDA"]) } });

      await salvar({ turnos: [turnoManha({ dias: ["SEGUNDA", "QUARTA"], blocos: [], qtdAulas: 0 })] });

      expect(escritas()).toEqual([[SQL.insDia, [[[ID_ADMIN, "QUARTA", "MANHA"]]]]]);
    });

    test("vários dias novos entram numa só gravação, na ordem do corpo", async () => {
      prepararBanco();

      await salvar({ turnos: [turnoManha({ dias: ["SEXTA", "SEGUNDA"], blocos: [], qtdAulas: 0 })] });

      expect(escritas()).toEqual([
        [
          SQL.insDia,
          [
            [
              [ID_ADMIN, "SEXTA", "MANHA"],
              [ID_ADMIN, "SEGUNDA", "MANHA"],
            ],
          ],
        ],
      ]);
    });

    test("dia que saiu é apagado", async () => {
      prepararBanco({ dias: { MANHA: diasDoBanco([1, "SEGUNDA"], [2, "TERCA"]) } });

      await salvar({ turnos: [turnoManha({ dias: ["SEGUNDA"], blocos: [], qtdAulas: 0 })] });

      expect(escritas()).toEqual([[SQL.delDia, [2]]]);
    });

    test("apaga os dias que saíram antes de inserir os novos", async () => {
      prepararBanco({ dias: { MANHA: diasDoBanco([1, "SEGUNDA"]) } });

      await salvar({ turnos: [turnoManha({ dias: ["TERCA"], blocos: [], qtdAulas: 0 })] });

      expect(escritas()).toEqual([
        [SQL.delDia, [1]],
        [SQL.insDia, [[[ID_ADMIN, "TERCA", "MANHA"]]]],
      ]);
    });

    test("dia que saiu mas está em uso (respostas ou horários): 409", async () => {
      prepararBanco({ dias: { MANHA: diasDoBanco([1, "SEGUNDA"], [2, "TERCA", 1]) } });

      const res = await salvar({ turnos: [turnoManha({ dias: ["SEGUNDA"], blocos: [], qtdAulas: 0 })] });

      esperarRecusaNaGravacao(res, 409, "TERCA do turno MANHA já é usada em respostas ou horários e não pode ser excluída");
    });

    test("dia em uso que continua na lista não dá erro", async () => {
      prepararBanco({ dias: { MANHA: diasDoBanco([1, "SEGUNDA", 1]) } });

      const res = await salvar({ turnos: [turnoManha({ dias: ["SEGUNDA"], blocos: [], qtdAulas: 0 })] });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([]);
    });

    test("dia em minúsculas no corpo vale como o dia em maiúsculas do banco", async () => {
      prepararBanco({ dias: { MANHA: diasDoBanco([1, "SEGUNDA"]) } });

      await salvar({ turnos: [turnoManha({ dias: ["segunda"], blocos: [], qtdAulas: 0 })] });

      expect(escritas()).toEqual([]);
    });

    test("sem dias novos, nenhum INSERT de dia é feito", async () => {
      prepararBanco({ dias: { MANHA: diasDoBanco([1, "SEGUNDA"]) } });

      await salvar({ turnos: [turnoManha({ dias: ["SEGUNDA"], blocos: [], qtdAulas: 0 })] });

      expect(escritas().some(([sql]) => sql === SQL.insDia)).toBe(false);
    });

    test("cada turno enviado cuida só dos seus dias", async () => {
      prepararBanco({
        dias: { MANHA: diasDoBanco([1, "SEGUNDA"]), TARDE: diasDoBanco([5, "QUINTA"]) },
      });

      await salvar({
        turnos: [
          turnoManha({ dias: ["SEGUNDA"], blocos: [], qtdAulas: 0 }),
          { turno: "TARDE", dias: [], qtdAulas: 0, blocos: [] },
        ],
      });

      expect(escritas()).toEqual([[SQL.delDia, [5]]]);
    });

    test("turno que não veio no corpo não é tocado", async () => {
      prepararBanco({ dias: { TARDE: diasDoBanco([5, "QUINTA"]) } });

      await salvar({ turnos: [turnoManha({ dias: [], blocos: [], qtdAulas: 0 })] });

      expect(escritas()).toEqual([]);
    });
  });

  // -------------------------------------------------------------------
  // 3.9 Blocos e aulas de cada turno (passo 6, R7)
  // -------------------------------------------------------------------
  describe("blocos dos turnos", () => {
    // Bloco do banco igual ao do corpo padrão (07:00, 2 aulas de 50 min); o MySQL devolve TIME com segundos
    const blocoDoBanco = (extra: any = {}) => ({
      id_bloco: 300,
      ordem: 1,
      qtd_aulas: 2,
      hora_inicio: "07:00:00",
      duracao_aula: "50",
      em_uso: 0,
      ...extra,
    });

    test("consulta os blocos do turno do administrador logado", async () => {
      prepararBanco();

      await salvar({ turnos: [turnoManha()] }, 42);

      const consulta = conexao.query.mock.calls.find((c: any) => String(c[0]).includes("FROM bloco_aula b"))!;
      expect(consulta[1]).toEqual([42, "MANHA"]);
    });

    test("bloco igual ao do banco é mantido (o id não muda e nada é gravado)", async () => {
      prepararBanco({ blocos: { MANHA: [blocoDoBanco()] } });

      const res = await salvar({ turnos: [turnoManha()] });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([]);
    });

    test("bloco novo: grava o bloco e as aulas, com os horários calculados", async () => {
      prepararBanco();

      await salvar({ turnos: [turnoManha()] });

      expect(escritas()).toEqual([
        [SQL.insBloco, [ID_ADMIN, "MANHA", 1, 2, "07:00", "08:40"]],
        [
          SQL.insSlots,
          [
            [
              [500, 1, "07:00", "07:50"],
              [500, 2, "07:50", "08:40"],
            ],
          ],
        ],
      ]);
    });

    test("vários blocos novos: ordem 1, 2... e as aulas de cada um com o id do próprio bloco", async () => {
      prepararBanco();

      await salvar({
        turnos: [
          turnoManha({
            blocos: [
              { horaInicio: "07:00", duracaoAula: 50 },
              { horaInicio: "09:00", duracaoAula: 50 },
            ],
          }),
        ],
      });

      expect(escritas()).toEqual([
        [SQL.insBloco, [ID_ADMIN, "MANHA", 1, 2, "07:00", "08:40"]],
        [SQL.insSlots, [[[500, 1, "07:00", "07:50"], [500, 2, "07:50", "08:40"]]]],
        [SQL.insBloco, [ID_ADMIN, "MANHA", 2, 2, "09:00", "10:40"]],
        [SQL.insSlots, [[[501, 1, "09:00", "09:50"], [501, 2, "09:50", "10:40"]]]],
      ]);
    });

    test("o horário de fim do bloco é o fim da última aula (com 3 aulas de 45 minutos)", async () => {
      prepararBanco();

      await salvar({
        turnos: [turnoManha({ qtdAulas: 3, blocos: [{ horaInicio: "13:15", duracaoAula: 45 }] })],
      });

      expect(escritas()[0]).toEqual([SQL.insBloco, [ID_ADMIN, "MANHA", 1, 3, "13:15", "15:30"]]);
      expect(escritas()[1][1][0].map((aula: any[]) => aula.slice(1))).toEqual([
        [1, "13:15", "14:00"],
        [2, "14:00", "14:45"],
        [3, "14:45", "15:30"],
      ]);
    });

    test("bloco recriado: apaga as aulas e o bloco antigos e depois insere os novos", async () => {
      prepararBanco({ blocos: { MANHA: [blocoDoBanco({ hora_inicio: "08:00:00" })] } });

      await salvar({ turnos: [turnoManha()] });

      expect(escritas().map(([sql]) => sql)).toEqual([SQL.delSlots, SQL.delBloco, SQL.insBloco, SQL.insSlots]);
      expect(escritas()[0][1]).toEqual([300]);
      expect(escritas()[1][1]).toEqual([300]);
    });

    test.each([
      ["a ordem", { ordem: 2 }],
      ["o horário de início", { hora_inicio: "07:30:00" }],
      ["a duração da aula", { duracao_aula: "45" }],
      ["a quantidade de aulas", { qtd_aulas: 3 }],
    ])("se mudou %s, o bloco é recriado", async (_nome, diferenca) => {
      prepararBanco({ blocos: { MANHA: [blocoDoBanco(diferenca)] } });

      const res = await salvar({ turnos: [turnoManha()] });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas().map(([sql]) => sql)).toEqual([SQL.delSlots, SQL.delBloco, SQL.insBloco, SQL.insSlots]);
    });

    test.each([
      ["a ordem", { ordem: 2 }],
      ["o horário de início", { hora_inicio: "07:30:00" }],
      ["a duração da aula", { duracao_aula: "45" }],
      ["a quantidade de aulas", { qtd_aulas: 3 }],
    ])("se mudou %s e o bloco está em uso: 409 e tudo desfeito", async (_nome, diferenca) => {
      prepararBanco({ blocos: { MANHA: [blocoDoBanco({ ...diferenca, em_uso: 1 })] } });

      const res = await salvar({ turnos: [turnoManha()] });

      esperarRecusaNaGravacao(
        res,
        409,
        "O bloco 1 do turno MANHA já é usado em respostas ou horários e não pode ser alterado nem excluído"
      );
      expect(escritas()).toEqual([]);
    });

    test("bloco em uso e igual ao do corpo não dá erro", async () => {
      prepararBanco({ blocos: { MANHA: [blocoDoBanco({ em_uso: 1 })] } });

      const res = await salvar({ turnos: [turnoManha()] });

      expect(res.status).not.toHaveBeenCalled();
      expect(escritas()).toEqual([]);
    });

    test("bloco do banco que não veio no corpo é apagado", async () => {
      prepararBanco({
        blocos: { MANHA: [blocoDoBanco(), blocoDoBanco({ id_bloco: 301, ordem: 2, hora_inicio: "09:00:00" })] },
      });

      await salvar({ turnos: [turnoManha()] });

      expect(escritas()).toEqual([
        [SQL.delSlots, [301]],
        [SQL.delBloco, [301]],
      ]);
    });

    test("bloco em uso que não veio no corpo: 409 com o número dele", async () => {
      prepararBanco({
        blocos: { MANHA: [blocoDoBanco(), blocoDoBanco({ id_bloco: 301, ordem: 2, hora_inicio: "09:00:00", em_uso: 1 })] },
      });

      const res = await salvar({ turnos: [turnoManha()] });

      esperarRecusaNaGravacao(
        res,
        409,
        "O bloco 2 do turno MANHA já é usado em respostas ou horários e não pode ser alterado nem excluído"
      );
    });

    test("turno enviado sem blocos apaga os que existiam", async () => {
      prepararBanco({ blocos: { MANHA: [blocoDoBanco()] } });

      await salvar({ turnos: [turnoManha({ blocos: [], qtdAulas: 0 })] });

      expect(escritas()).toEqual([
        [SQL.delSlots, [300]],
        [SQL.delBloco, [300]],
      ]);
    });

    test("mantém o primeiro bloco e acrescenta o segundo (só o novo é inserido)", async () => {
      prepararBanco({ blocos: { MANHA: [blocoDoBanco()] } });

      await salvar({
        turnos: [
          turnoManha({
            blocos: [
              { horaInicio: "07:00", duracaoAula: 50 },
              { horaInicio: "09:00", duracaoAula: 50 },
            ],
          }),
        ],
      });

      expect(escritas()).toEqual([
        [SQL.insBloco, [ID_ADMIN, "MANHA", 2, 2, "09:00", "10:40"]],
        [SQL.insSlots, [[[500, 1, "09:00", "09:50"], [500, 2, "09:50", "10:40"]]]],
      ]);
    });

    test("todos os blocos antigos que mudam saem antes de os novos entrarem", async () => {
      prepararBanco({
        blocos: {
          MANHA: [
            blocoDoBanco({ hora_inicio: "06:00:00" }),
            blocoDoBanco({ id_bloco: 301, ordem: 2, hora_inicio: "08:00:00" }),
          ],
        },
      });

      await salvar({
        turnos: [
          turnoManha({
            blocos: [
              { horaInicio: "07:00", duracaoAula: 50 },
              { horaInicio: "09:00", duracaoAula: 50 },
            ],
          }),
        ],
      });

      expect(escritas().map(([sql]) => sql)).toEqual([
        SQL.delSlots, SQL.delBloco,
        SQL.delSlots, SQL.delBloco,
        SQL.insBloco, SQL.insSlots,
        SQL.insBloco, SQL.insSlots,
      ]);
    });
  });

  // -------------------------------------------------------------------
  // 3.10 Ordem geral das gravações
  // -------------------------------------------------------------------
  describe("ordem geral das gravações", () => {
    test("disciplinas que saem → turmas que saem → semestres que saem → turmas novas → disciplinas → dias → blocos", async () => {
      prepararBanco({
        dias: {},
        blocos: {},
      });

      await salvar({
        turnos: [turnoManha({ dias: ["SEGUNDA"] })],
        semestres: [{ numero: 1, turmas: [{ id: 10, nome: "A", turno: "MANHA" }, { nome: "C", turno: "MANHA" }] }],
        materias: [
          { id: 20, nome: "Algoritmos", qtdAulasSemana: 4, qtdProfessores: 1, numeroSemestre: 1 },
          { id: null, nome: "Redes", qtdAulasSemana: 3, qtdProfessores: 2, numeroSemestre: 1 },
        ],
      });

      expect(escritas().map(([sql]) => sql)).toEqual([
        SQL.delMateria, // a 21 saiu
        SQL.delTurma, // a turma B saiu
        SQL.delSemestre, // o 2º semestre saiu
        SQL.insTurma, // a turma C entrou
        SQL.insMateria, // Redes entrou
        SQL.insDia,
        SQL.insBloco,
        SQL.insSlots,
      ]);
    });

    test("cada turno enviado: primeiro os dias, depois os blocos, e os turnos na ordem do corpo", async () => {
      prepararBanco();

      await salvar({
        turnos: [
          { turno: "TARDE", dias: ["TERCA"], qtdAulas: 2, blocos: [{ horaInicio: "13:00", duracaoAula: 50 }] },
          turnoManha({ dias: ["SEGUNDA"] }),
        ],
      });

      const ordem = conexao.query.mock.calls
        .map((c: any) => [String(c[0]).replace(/\s+/g, " "), c[1]])
        .filter(([sql]: any) => sql.includes("FROM dia_letivo d") || sql.includes("FROM bloco_aula b"))
        .map(([sql, params]: any) => [sql.includes("dia_letivo") ? "dias" : "blocos", params[1]]);
      expect(ordem).toEqual([
        ["dias", "TARDE"],
        ["blocos", "TARDE"],
        ["dias", "MANHA"],
        ["blocos", "MANHA"],
      ]);
    });
  });

  // -------------------------------------------------------------------
  // 3.11 Falhas
  // -------------------------------------------------------------------
  describe("falhas", () => {
    test("erro de recusa (409) no meio da gravação: rollback, release, nenhum commit e a aba não é montada", async () => {
      const e = estadoDoBanco();
      e.materias[1].em_uso = 1;
      prepararBanco(e);

      const res = await salvar({ materias: [] });

      expect(res.status).toHaveBeenCalledWith(409);
      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(montarSemestres).not.toHaveBeenCalled();
      expect(erroConsole).not.toHaveBeenCalled();
    });

    test("nome duplicado no banco (ER_DUP_ENTRY): 409 com a mensagem de nome repetido", async () => {
      prepararBanco();
      falharQuando(/^UPDATE materia/, Object.assign(new Error("duplicado"), { code: "ER_DUP_ENTRY" }));

      const res = await salvar({
        materias: [{ ...materiasIguais()[0], nome: "Outro nome" }, materiasIguais()[1]],
      });

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Já existe uma disciplina ou turma com este nome neste semestre",
      });
      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(erroConsole).not.toHaveBeenCalled();
    });

    test("erro qualquer do banco numa gravação: rollback, release, nenhum commit e 500", async () => {
      const falha = new Error("falha na gravação");
      prepararBanco();
      falharQuando(/^DELETE FROM materia/, falha);

      const res = await salvar({ materias: [] });

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao salvar os dados do curso" });
      expect(erroConsole).toHaveBeenCalledWith("Erro ao salvar os dados do curso:", falha);
    });

    test("erro ao ler o estado atual: 500 com rollback", async () => {
      prepararBanco();
      falharQuando(/^SELECT id_semestre FROM semestre/, new Error("falha na leitura"));

      const res = await salvar({});

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao travar o administrador: 500 com rollback", async () => {
      prepararBanco();
      falharQuando(/FOR UPDATE/, new Error("lock falhou"));

      const res = await salvar({});

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(montarSemestres).not.toHaveBeenCalled();
    });

    test("erro no commit: rollback, release e 500 (sem responder 'Dados salvos')", async () => {
      prepararBanco();
      conexao.commit.mockRejectedValueOnce(new Error("commit falhou"));

      const res = await salvar({});

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).not.toHaveBeenCalledWith(expect.objectContaining({ message: "Dados salvos" }));
    });

    test("erro ao iniciar a transação: rollback, release e 500", async () => {
      prepararBanco();
      conexao.beginTransaction.mockRejectedValueOnce(new Error("sem transação"));

      const res = await salvar({});

      expect(conexao.query).not.toHaveBeenCalled();
      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("se o próprio rollback falhar, a conexão ainda é liberada e a resposta é 500", async () => {
      prepararBanco();
      falharQuando(/^DELETE FROM materia/, new Error("falha na gravação"));
      conexao.rollback.mockRejectedValueOnce(new Error("rollback falhou"));

      const res = await salvar({ materias: [] });

      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao pegar a conexão: 500 e nada para liberar", async () => {
      const falha = new Error("sem conexões");
      getConnection.mockRejectedValue(falha);

      const res = await salvar({});

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao salvar os dados do curso" });
      expect(erroConsole).toHaveBeenCalledWith("Erro ao salvar os dados do curso:", falha);
      expect(conexao.beginTransaction).not.toHaveBeenCalled();
      expect(conexao.release).not.toHaveBeenCalled();
    });

    test("erro ao montar a aba depois do commit: 500, mas os dados já foram gravados (sem rollback)", async () => {
      prepararBanco();
      montarSemestres.mockRejectedValueOnce(new Error("banco caiu"));

      const res = await salvar({});

      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(conexao.rollback).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao salvar os dados do curso" });
    });
  });
});