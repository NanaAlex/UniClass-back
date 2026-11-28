// ===== Testes de src/controllers/blocoController.ts =====
// Blocos de aula de cada turno: listar, criar, editar, alterar o tamanho e excluir (CU-016, CU-017)
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Peças falsas, criadas antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => ({
  montarBlocosDoTurno: vi.fn(),
  tamanhosDosOutrosTurnos: vi.fn(),
  // "Conexão" usada nas transações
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

// As contas de horário (paraMinutos, calcularAulas...) são as de verdade, para os testes
// conferirem os horários de verdade. Só as funções que vão ao banco são falsas.
vi.mock("../src/utils/dadosAcademicos", async (importarOriginal) => ({
  ...(await importarOriginal<any>()),
  montarBlocosDoTurno: falsos.montarBlocosDoTurno,
  tamanhosDosOutrosTurnos: falsos.tamanhosDosOutrosTurnos,
}));

import pool from "../src/database/connection";
import { TURNOS } from "../src/utils/validacoes"; // a lista de turnos válidos é a do próprio projeto
import {
  listarBlocos,
  criarBloco,
  editarBloco,
  alterarTamanhoBlocos,
  excluirBloco,
} from "../src/controllers/blocoController";

const query = pool.query as any;
const getConnection = (pool as any).getConnection as any;
const conexao = falsos.conexao;

const TURNO = TURNOS[0];
const OUTRO_TURNO = TURNOS[1];
const TURNO_INVALIDO = "MADRUGADA";

// ---------- Ferramentas: requisição e resposta falsas ----------
function criarReq(params: any = {}, body: any = {}) {
  return { params, body } as any;
}

function criarRes(idAdmin = 10) {
  const res: any = { locals: { usuario: { id: idAdmin } } };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

// Bloco como o banco devolve (horários vêm como TIME: 'HH:MM:SS')
const blocoBanco = (id: number, ordem: number, inicio: string, fim: string, qtd = 2, duracao = 50, turno = TURNO) => ({
  id_bloco: id,
  turno,
  ordem,
  qtd_aulas: qtd,
  hora_inicio: inicio,
  hora_fim: fim,
  duracao_aula: duracao,
});

// Consultas que o controller fez dentro da transação (texto SQL e parâmetros, em ordem)
const consultasDaConexao = () => conexao.query.mock.calls.map((c: any[]) => ({ sql: c[0] as string, params: c[1] }));

// Ordem em que a conexão foi usada (começo, comandos, fim)
function ordemDaConexao() {
  const ordem: string[] = [];
  conexao.beginTransaction.mockImplementation(async () => ordem.push("begin"));
  conexao.commit.mockImplementation(async () => ordem.push("commit"));
  conexao.rollback.mockImplementation(async () => ordem.push("rollback"));
  conexao.release.mockImplementation(() => ordem.push("release"));
  conexao.query.mockImplementation(async (sql: string) => {
    ordem.push("query");
    return sql.includes("INSERT INTO bloco_aula") ? [{ insertId: 50 }] : [{}];
  });
  return ordem;
}

let erroConsole: any;

beforeEach(() => {
  query.mockReset();
  getConnection.mockReset();
  falsos.montarBlocosDoTurno.mockReset();
  falsos.tamanhosDosOutrosTurnos.mockReset();
  Object.values(conexao).forEach((f) => f.mockReset());

  // Padrões: tudo "dá certo"
  getConnection.mockResolvedValue(conexao);
  falsos.montarBlocosDoTurno.mockResolvedValue([]);
  falsos.tamanhosDosOutrosTurnos.mockResolvedValue([]);
  conexao.query.mockImplementation(async (sql: string) =>
    sql.includes("INSERT INTO bloco_aula") ? [{ insertId: 50 }] : [{}]
  );

  erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// =====================================================================
// 1. listarBlocos
// =====================================================================
describe("listarBlocos", () => {
  test("devolve o turno e os blocos do administrador logado", async () => {
    const lista = [{ id: 1, ordem: 1 }];
    falsos.montarBlocosDoTurno.mockResolvedValue(lista);
    const res = criarRes(10);

    await listarBlocos(criarReq({ turno: TURNO }), res);

    expect(falsos.montarBlocosDoTurno).toHaveBeenCalledWith(10, TURNO);
    expect(res.json).toHaveBeenCalledWith({ turno: TURNO, blocos: lista });
    expect(res.status).not.toHaveBeenCalled(); // 200 é o padrão
  });

  test("aceita o turno em minúsculas e responde em maiúsculas", async () => {
    const res = criarRes();

    await listarBlocos(criarReq({ turno: TURNO.toLowerCase() }), res);

    expect(falsos.montarBlocosDoTurno).toHaveBeenCalledWith(10, TURNO);
    expect(res.json).toHaveBeenCalledWith({ turno: TURNO, blocos: [] });
  });

  test("turno inválido: 400 e não consulta nada", async () => {
    const res = criarRes();

    await listarBlocos(criarReq({ turno: TURNO_INVALIDO }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
    expect(falsos.montarBlocosDoTurno).not.toHaveBeenCalled();
  });

  test("erro ao montar os blocos: 500 e registra o erro", async () => {
    falsos.montarBlocosDoTurno.mockRejectedValue(new Error("banco caiu"));
    const res = criarRes();

    await listarBlocos(criarReq({ turno: TURNO }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao listar os blocos" });
    expect(erroConsole).toHaveBeenCalled();
  });
});

// =====================================================================
// 2. criarBloco (CU-017)
// =====================================================================
describe("criarBloco", () => {
  const corpo = { horaInicio: "07:00", duracaoAula: 50, qtdAulas: 2 };

  // Banco com o turno ainda vazio e sem outros turnos
  function turnoVazio() {
    query.mockResolvedValueOnce([[]]); // blocos do turno
  }

  // Banco com blocos já cadastrados no turno
  function turnoComBlocos(...blocos: any[]) {
    query.mockResolvedValueOnce([blocos]);
  }

  describe("validação do pedido", () => {
    test("turno inválido: 400 e não consulta nada", async () => {
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO_INVALIDO }, corpo), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
      expect(query).not.toHaveBeenCalled();
    });

    test("o turno é conferido antes do corpo", async () => {
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO_INVALIDO }, {}), res);

      expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
    });

    test.each([
      ["ausente", undefined],
      ["sem zero à esquerda", "7:00"],
      ["hora 24", "24:00"],
      ["minuto 60", "07:60"],
      ["com segundos", "07:00:00"],
      ["número", 700],
      ["texto vazio", ""],
    ])("hora de início %s: 400 e não consulta o banco", async (_nome, horaInicio) => {
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { ...corpo, horaInicio }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Informe o horário de início no formato HH:MM" });
      expect(query).not.toHaveBeenCalled();
    });

    test.each([
      ["zero", 0],
      ["negativa", -50],
      ["decimal", 50.5],
      ["em texto", "50"],
      ["ausente", undefined],
      ["nula", null],
    ])("duração da aula %s: 400 e não consulta o banco", async (_nome, duracaoAula) => {
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { ...corpo, duracaoAula }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "A duração da aula deve ser um número inteiro de minutos maior que zero",
      });
      expect(query).not.toHaveBeenCalled();
    });

    test("a hora de início é conferida antes da duração", async () => {
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "x", duracaoAula: 0 }), res);

      expect(res.json).toHaveBeenCalledWith({ error: "Informe o horário de início no formato HH:MM" });
    });

    test.each([
      ["zero", 0],
      ["negativa", -1],
      ["decimal", 1.5],
      ["em texto", "4"],
      ["nula", null],
    ])("quantidade de aulas %s (quando informada): 400 e não consulta o banco", async (_nome, qtdAulas) => {
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { ...corpo, qtdAulas }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "A quantidade de aulas deve ser um número inteiro maior que zero",
      });
      expect(query).not.toHaveBeenCalled();
    });
  });

  describe("quantidade de aulas do bloco", () => {
    test("primeiro bloco de todos: a quantidade tem que ser informada", async () => {
      turnoVazio();
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "07:00", duracaoAula: 50 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Informe a quantidade de aulas do bloco" });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("pergunta o tamanho dos outros turnos do mesmo administrador", async () => {
      turnoVazio();

      await criarBloco(criarReq({ turno: TURNO }, corpo), criarRes(10));

      expect(falsos.tamanhosDosOutrosTurnos).toHaveBeenCalledWith(pool, 10, TURNO);
    });

    test("primeiro bloco do turno, mas outros turnos já têm blocos: usa o tamanho deles", async () => {
      turnoVazio();
      falsos.tamanhosDosOutrosTurnos.mockResolvedValue([5]);

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "07:00", duracaoAula: 50 }), criarRes());

      expect(consultasDaConexao()[0].params[3]).toBe(5); // qtd_aulas do INSERT
    });

    test("primeiro bloco do turno, com a mesma quantidade dos outros turnos: aceita", async () => {
      turnoVazio();
      falsos.tamanhosDosOutrosTurnos.mockResolvedValue([5]);
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { ...corpo, qtdAulas: 5 }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("primeiro bloco do turno, com quantidade diferente dos outros turnos: 400", async () => {
      turnoVazio();
      falsos.tamanhosDosOutrosTurnos.mockResolvedValue([5]);
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { ...corpo, qtdAulas: 4 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "Todos os turnos devem ter a mesma quantidade de aulas por bloco; os outros turnos têm 5",
      });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("turno que já tem blocos: o novo bloco copia a quantidade do último", async () => {
      turnoComBlocos(blocoBanco(1, 1, "07:00:00", "08:40:00", 2), blocoBanco(2, 2, "09:00:00", "11:30:00", 3));

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "12:00", duracaoAula: 50 }), criarRes());

      expect(consultasDaConexao()[0].params[3]).toBe(3); // qtd_aulas do INSERT
    });

    test("turno que já tem blocos: não pergunta o tamanho dos outros turnos", async () => {
      turnoComBlocos(blocoBanco(1, 1, "07:00:00", "08:40:00", 2));

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "09:00", duracaoAula: 50 }), criarRes());

      expect(falsos.tamanhosDosOutrosTurnos).not.toHaveBeenCalled();
    });

    test("turno que já tem blocos: aceita a mesma quantidade", async () => {
      turnoComBlocos(blocoBanco(1, 1, "07:00:00", "08:40:00", 2));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "09:00", duracaoAula: 50, qtdAulas: 2 }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("turno que já tem blocos: quantidade diferente dá 400", async () => {
      turnoComBlocos(blocoBanco(1, 1, "07:00:00", "08:40:00", 2));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "09:00", duracaoAula: 50, qtdAulas: 3 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "Os blocos deste turno têm 2 aulas; altere o tamanho do turno para mudar a quantidade",
      });
      expect(getConnection).not.toHaveBeenCalled();
    });
  });

  describe("limites de horário", () => {
    test("pode terminar às 23:59 (1 minuto antes da meia-noite)", async () => {
      turnoVazio();
      const res = criarRes();

      // 22:00 + 119 minutos = 23:59
      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "22:00", duracaoAula: 119, qtdAulas: 1 }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("terminar exatamente à meia-noite não vale: 400", async () => {
      turnoVazio();
      const res = criarRes();

      // 22:00 + 120 minutos = 24:00
      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "22:00", duracaoAula: 120, qtdAulas: 1 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "O bloco deve terminar antes da meia-noite" });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("passar da meia-noite: 400", async () => {
      turnoVazio();
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "23:00", duracaoAula: 60, qtdAulas: 3 }), res);

      expect(res.json).toHaveBeenCalledWith({ error: "O bloco deve terminar antes da meia-noite" });
    });

    test("começar no mesmo minuto em que o bloco anterior termina: 400 (tem que haver intervalo)", async () => {
      turnoComBlocos(blocoBanco(1, 1, "07:00:00", "08:40:00", 2));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "08:40", duracaoAula: 50 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "O bloco deve começar depois do fim do bloco anterior, com um intervalo entre eles",
      });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("começar antes do fim do bloco anterior: 400", async () => {
      turnoComBlocos(blocoBanco(1, 1, "07:00:00", "08:40:00", 2));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "08:00", duracaoAula: 50 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
    });

    test("começar um minuto depois do fim do bloco anterior: aceita", async () => {
      turnoComBlocos(blocoBanco(1, 1, "07:00:00", "08:40:00", 2));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "08:41", duracaoAula: 50 }), res);

      expect(res.status).toHaveBeenCalledWith(201);
    });

    test("o intervalo é conferido com o ÚLTIMO bloco do turno", async () => {
      turnoComBlocos(
        blocoBanco(1, 1, "07:00:00", "08:40:00", 2),
        blocoBanco(2, 2, "09:00:00", "10:40:00", 2)
      );
      const res = criarRes();

      // 09:00 está depois do fim do bloco 1 (08:40), mas antes do fim do bloco 2 (10:40)
      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "10:00", duracaoAula: 50 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
    });

    test("a meia-noite é conferida antes do intervalo com o bloco anterior", async () => {
      turnoComBlocos(blocoBanco(1, 1, "07:00:00", "08:40:00", 2));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "08:00", duracaoAula: 800 }), res);

      expect(res.json).toHaveBeenCalledWith({ error: "O bloco deve terminar antes da meia-noite" });
    });
  });

  describe("gravação", () => {
    test("primeiro bloco: ordem 1, com os horários do bloco calculados", async () => {
      turnoVazio();

      await criarBloco(criarReq({ turno: TURNO }, corpo), criarRes(10));

      const [insercaoBloco] = consultasDaConexao();
      expect(insercaoBloco.sql).toContain("INSERT INTO bloco_aula");
      // administrador, turno, ordem, qtd de aulas, início, fim (07:00 + 2 x 50 min = 08:40)
      expect(insercaoBloco.params).toEqual([10, TURNO, 1, 2, "07:00", "08:40"]);
    });

    test("novo bloco ganha a ordem do último mais 1", async () => {
      turnoComBlocos(blocoBanco(1, 1, "07:00:00", "08:40:00", 2), blocoBanco(2, 2, "09:00:00", "10:40:00", 2));

      await criarBloco(criarReq({ turno: TURNO }, { horaInicio: "11:00", duracaoAula: 50 }), criarRes());

      expect(consultasDaConexao()[0].params[2]).toBe(3);
    });

    test("as aulas do bloco são gravadas em sequência, usando o id do bloco recém-criado", async () => {
      turnoVazio();

      await criarBloco(criarReq({ turno: TURNO }, corpo), criarRes());

      const consultas = consultasDaConexao();
      expect(consultas).toHaveLength(4);

      expect(consultas[1].sql).toContain("DELETE FROM slot_aula");
      expect(consultas[1].params).toEqual([50]);

      expect(consultas[2].sql).toContain("INSERT INTO slot_aula");
      expect(consultas[2].params).toEqual([
        [
          [50, 1, "07:00", "07:50"],
          [50, 2, "07:50", "08:40"],
        ],
      ]);

      expect(consultas[3].sql).toContain("UPDATE bloco_aula");
      expect(consultas[3].params).toEqual([2, "07:00", "08:40", 50]);
    });

    test("tudo acontece numa transação: começa, grava, confirma e devolve a conexão", async () => {
      turnoVazio();
      const ordem = ordemDaConexao();

      await criarBloco(criarReq({ turno: TURNO }, corpo), criarRes());

      expect(ordem).toEqual(["begin", "query", "query", "query", "query", "commit", "release"]);
    });

    test("responde 201 com a mensagem, o turno e a lista atualizada", async () => {
      const lista = [{ id: 50, ordem: 1 }];
      turnoVazio();
      falsos.montarBlocosDoTurno.mockResolvedValue(lista);
      const res = criarRes(10);

      await criarBloco(criarReq({ turno: TURNO }, corpo), res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ message: "Bloco adicionado", turno: TURNO, blocos: lista });
      expect(falsos.montarBlocosDoTurno).toHaveBeenCalledWith(10, TURNO);
    });

    test("busca os blocos do turno só do administrador logado", async () => {
      turnoVazio();

      await criarBloco(criarReq({ turno: TURNO.toLowerCase() }, corpo), criarRes(10));

      expect(query.mock.calls[0][0]).toContain("FROM bloco_aula");
      expect(query.mock.calls[0][1]).toEqual([10, TURNO]);
    });
  });

  describe("falhas", () => {
    test("erro ao buscar os blocos do turno: 500", async () => {
      query.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, corpo), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao adicionar o bloco" });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro ao gravar: desfaz (rollback), devolve a conexão e responde 500", async () => {
      turnoVazio();
      conexao.query.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, corpo), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao adicionar o bloco" });
    });

    test("erro ao gravar as aulas (depois de gravar o bloco): também desfaz tudo", async () => {
      turnoVazio();
      conexao.query
        .mockResolvedValueOnce([{ insertId: 50 }]) // INSERT do bloco
        .mockRejectedValueOnce(new Error("falhou")); // DELETE das aulas
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, corpo), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao confirmar (commit): desfaz, devolve a conexão e responde 500", async () => {
      turnoVazio();
      conexao.commit.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, corpo), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao abrir a transação: devolve a conexão e responde 500", async () => {
      turnoVazio();
      conexao.beginTransaction.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, corpo), res);

      expect(conexao.query).not.toHaveBeenCalled();
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao pegar a conexão: 500", async () => {
      turnoVazio();
      getConnection.mockRejectedValue(new Error("sem conexão"));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, corpo), res);

      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao montar a lista depois de confirmar: 500 (o bloco já foi gravado)", async () => {
      turnoVazio();
      falsos.montarBlocosDoTurno.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await criarBloco(criarReq({ turno: TURNO }, corpo), res);

      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });
});

// =====================================================================
// 3. editarBloco (CU-017)
// =====================================================================
describe("editarBloco", () => {
  // Três blocos no turno: o 2 é o do meio (09:00 a 10:40); o 1 termina 08:40 e o 3 começa 11:30
  const b1 = blocoBanco(1, 1, "07:00:00", "08:40:00");
  const b2 = blocoBanco(2, 2, "09:00:00", "10:40:00");
  const b3 = blocoBanco(3, 3, "11:30:00", "13:10:00");

  // Banco: acha o bloco, "não está em uso" e devolve os blocos do turno
  function bancoOk(bloco: any = b2, doTurno: any[] = [b1, b2, b3], emUso = false) {
    query
      .mockResolvedValueOnce([[bloco]]) // buscarBlocoDoAdmin
      .mockResolvedValueOnce([emUso ? [{ 1: 1 }] : []]) // blocosEmUso
      .mockResolvedValueOnce([doTurno]); // buscarBlocosDoTurno
  }

  const corpo = { horaInicio: "09:00", duracaoAula: 50 };

  describe("validação e busca", () => {
    test.each([
      ["hora de início inválida", { horaInicio: "9h", duracaoAula: 50 }, "Informe o horário de início no formato HH:MM"],
      [
        "duração inválida",
        { horaInicio: "09:00", duracaoAula: 0 },
        "A duração da aula deve ser um número inteiro de minutos maior que zero",
      ],
    ])("%s: 400 e não consulta o banco", async (_nome, corpoRuim, mensagem) => {
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "2" }, corpoRuim), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: mensagem });
      expect(query).not.toHaveBeenCalled();
    });

    test("procura o bloco só entre os do administrador logado", async () => {
      query.mockResolvedValueOnce([[]]);

      await editarBloco(criarReq({ idBloco: "2" }, corpo), criarRes(10));

      expect(query.mock.calls[0][0]).toContain("id_admin = ?");
      expect(query.mock.calls[0][1]).toEqual([2, 10]);
    });

    test("bloco que não existe (ou é de outro administrador): 404", async () => {
      query.mockResolvedValueOnce([[]]);
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "2" }, corpo), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Bloco não encontrado" });
      expect(query).toHaveBeenCalledTimes(1);
    });

    test.each(["abc", "1.5", "NaN"])("id '%s' não é número inteiro: 404 sem consultar o banco", async (idBloco) => {
      const res = criarRes();

      await editarBloco(criarReq({ idBloco }, corpo), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(query).not.toHaveBeenCalled();
    });

    test("bloco usado em respostas de professores ou horários gerados: 409 e não altera", async () => {
      bancoOk(b2, [b1, b2, b3], true);
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "2" }, corpo), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error:
          "Este bloco já é usado em respostas de professores ou em horários gerados e não pode ser alterado",
      });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("confere o uso olhando as aulas do bloco pedido", async () => {
      bancoOk();

      await editarBloco(criarReq({ idBloco: "2" }, corpo), criarRes());

      expect(query.mock.calls[1][0]).toContain("FROM slot_aula");
      expect(query.mock.calls[1][1]).toEqual([[2]]);
    });

    test("busca os blocos do turno do próprio bloco, do administrador logado", async () => {
      bancoOk(blocoBanco(2, 2, "09:00:00", "10:40:00", 2, 50, OUTRO_TURNO));

      await editarBloco(criarReq({ idBloco: "2" }, corpo), criarRes(10));

      expect(query.mock.calls[2][1]).toEqual([10, OUTRO_TURNO]);
    });
  });

  describe("limites de horário", () => {
    test("o bloco pode começar um minuto depois do fim do anterior", async () => {
      bancoOk();
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "2" }, { horaInicio: "08:41", duracaoAula: 50 }), res);

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: "Bloco alterado" }));
    });

    test("começar no minuto em que o anterior termina: 400", async () => {
      bancoOk();
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "2" }, { horaInicio: "08:40", duracaoAula: 50 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "O bloco deve começar depois do fim do bloco anterior, com um intervalo entre eles",
      });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("o bloco pode terminar um minuto antes do início do próximo", async () => {
      bancoOk();
      const res = criarRes();

      // 09:00 + 2 x 74 = 11:28, e o próximo bloco começa às 11:30
      await editarBloco(criarReq({ idBloco: "2" }, { horaInicio: "09:00", duracaoAula: 74 }), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: "Bloco alterado" }));
    });

    test("terminar no minuto em que o próximo começa: 400", async () => {
      bancoOk();
      const res = criarRes();

      // 09:00 + 2 x 75 = 11:30, igual ao início do próximo bloco
      await editarBloco(criarReq({ idBloco: "2" }, { horaInicio: "09:00", duracaoAula: 75 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "O bloco deve terminar antes do início do próximo bloco, com um intervalo entre eles",
      });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("invadir o próximo bloco: 400", async () => {
      bancoOk();
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "2" }, { horaInicio: "09:00", duracaoAula: 100 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
    });

    test("o primeiro bloco do turno não tem bloco anterior: pode começar à meia-noite e um minuto", async () => {
      bancoOk(b1);
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "1" }, { horaInicio: "00:00", duracaoAula: 50 }), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: "Bloco alterado" }));
    });

    test("o último bloco do turno não tem próximo bloco: só a meia-noite limita", async () => {
      bancoOk(b3);
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "3" }, { horaInicio: "20:00", duracaoAula: 50 }), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: "Bloco alterado" }));
    });

    test("terminar à meia-noite (ou depois) não vale: 400", async () => {
      bancoOk(b3);
      const res = criarRes();

      // 23:00 + 2 x 30 = 24:00
      await editarBloco(criarReq({ idBloco: "3" }, { horaInicio: "23:00", duracaoAula: 30 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "O bloco deve terminar antes da meia-noite" });
    });

    test("terminar às 23:58 (antes da meia-noite) vale", async () => {
      bancoOk(b3);
      const res = criarRes();

      // 23:00 + 2 x 29 = 23:58
      await editarBloco(criarReq({ idBloco: "3" }, { horaInicio: "23:00", duracaoAula: 29 }), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: "Bloco alterado" }));
    });

    test("a quantidade de aulas do bloco continua a mesma (só o horário e a duração mudam)", async () => {
      bancoOk(blocoBanco(2, 2, "09:00:00", "11:30:00", 3));

      await editarBloco(criarReq({ idBloco: "2" }, { horaInicio: "09:00", duracaoAula: 40 }), criarRes());

      const consultas = consultasDaConexao();
      expect(consultas[1].params[0]).toHaveLength(3); // 3 aulas gravadas
      expect(consultas[2].params).toEqual([3, "09:00", "11:00", 2]);
    });
  });

  describe("gravação", () => {
    test("regrava as aulas do bloco com os novos horários, numa transação", async () => {
      bancoOk();
      const ordem = ordemDaConexao();

      await editarBloco(criarReq({ idBloco: "2" }, corpo), criarRes());

      expect(ordem).toEqual(["begin", "query", "query", "query", "commit", "release"]);

      const consultas = consultasDaConexao();
      expect(consultas[0].sql).toContain("DELETE FROM slot_aula");
      expect(consultas[0].params).toEqual([2]);
      expect(consultas[1].sql).toContain("INSERT INTO slot_aula");
      expect(consultas[1].params).toEqual([
        [
          [2, 1, "09:00", "09:50"],
          [2, 2, "09:50", "10:40"],
        ],
      ]);
      expect(consultas[2].sql).toContain("UPDATE bloco_aula");
      expect(consultas[2].params).toEqual([2, "09:00", "10:40", 2]);
    });

    test("responde com a mensagem, o turno do bloco e a lista atualizada", async () => {
      const lista = [{ id: 2, ordem: 2 }];
      bancoOk(blocoBanco(2, 2, "09:00:00", "10:40:00", 2, 50, OUTRO_TURNO));
      falsos.montarBlocosDoTurno.mockResolvedValue(lista);
      const res = criarRes(10);

      await editarBloco(criarReq({ idBloco: "2" }, corpo), res);

      expect(res.json).toHaveBeenCalledWith({ message: "Bloco alterado", turno: OUTRO_TURNO, blocos: lista });
      expect(falsos.montarBlocosDoTurno).toHaveBeenCalledWith(10, OUTRO_TURNO);
    });
  });

  describe("falhas", () => {
    test("erro ao buscar o bloco: 500 e registra o erro", async () => {
      query.mockRejectedValueOnce(new Error("falhou"));
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "2" }, corpo), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao alterar o bloco" });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro ao gravar: desfaz (rollback), devolve a conexão e responde 500", async () => {
      bancoOk();
      conexao.query.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "2" }, corpo), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao confirmar (commit): desfaz e responde 500", async () => {
      bancoOk();
      conexao.commit.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "2" }, corpo), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao montar a lista depois de confirmar: 500 (o bloco já foi alterado)", async () => {
      bancoOk();
      falsos.montarBlocosDoTurno.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await editarBloco(criarReq({ idBloco: "2" }, corpo), res);

      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });
});

// =====================================================================
// 4. alterarTamanhoBlocos (CU-016)
// =====================================================================
describe("alterarTamanhoBlocos", () => {
  // Blocos de cada turno, como o banco devolve. A consulta de "em uso" responde conforme pedido.
  function bancoBlocos(porTurno: Record<string, any[]>, emUso = false) {
    query.mockImplementation(async (sql: string, params: any[]) => {
      if (sql.includes("FROM slot_aula s")) return [emUso ? [{ 1: 1 }] : []]; // blocosEmUso
      if (sql.includes("FROM bloco_aula b")) return [porTurno[params[1]] ?? []]; // buscarBlocosDoTurno
      return [[]];
    });
  }

  // Dois blocos no 1º turno (duração 50) e um no 2º (duração 60)
  const cenario = () => ({
    [TURNO]: [
      blocoBanco(1, 1, "07:00:00", "08:40:00", 2, 50, TURNO),
      blocoBanco(2, 2, "10:00:00", "11:40:00", 2, 50, TURNO),
    ],
    [OUTRO_TURNO]: [blocoBanco(3, 1, "13:00:00", "15:00:00", 2, 60, OUTRO_TURNO)],
  });

  describe("validação do pedido", () => {
    test("turno inválido: 400 e não consulta nada", async () => {
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO_INVALIDO }, { qtdAulas: 3 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
      expect(query).not.toHaveBeenCalled();
    });

    test.each([
      ["zero", 0],
      ["negativa", -2],
      ["decimal", 2.5],
      ["em texto", "3"],
      ["ausente", undefined],
      ["nula", null],
    ])("quantidade de aulas %s: 400 e não consulta o banco", async (_nome, qtdAulas) => {
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: "A quantidade de aulas deve ser um número inteiro maior que zero",
      });
      expect(query).not.toHaveBeenCalled();
    });

    test("o turno é conferido antes da quantidade", async () => {
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO_INVALIDO }, { qtdAulas: 0 }), res);

      expect(res.json).toHaveBeenCalledWith({ error: "Turno inválido" });
    });
  });

  describe("regras", () => {
    test("busca os blocos de TODOS os turnos do administrador logado", async () => {
      bancoBlocos(cenario());

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), criarRes(10));

      const buscas = query.mock.calls.filter((c: any[]) => c[0].includes("FROM bloco_aula b"));
      expect(buscas.map((c: any[]) => c[1])).toEqual(TURNOS.map((nome) => [10, nome]));
    });

    test("turno sem blocos: 404 (mesmo que os outros turnos tenham blocos)", async () => {
      bancoBlocos({ [OUTRO_TURNO]: [blocoBanco(3, 1, "13:00:00", "15:00:00", 2, 60, OUTRO_TURNO)] });
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: "Não há blocos cadastrados neste turno" });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("aceita o turno em minúsculas", async () => {
      bancoBlocos(cenario());
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO.toLowerCase() }, { qtdAulas: 3 }), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ turno: TURNO }));
    });

    test("algum bloco (de qualquer turno) em uso: 409 e não altera nada", async () => {
      bancoBlocos(cenario(), true);
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error:
          "Há blocos usados em respostas de professores ou em horários gerados; o tamanho não pode ser alterado",
      });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("a verificação de uso considera os blocos de todos os turnos", async () => {
      bancoBlocos(cenario());

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), criarRes());

      const consultaUso = query.mock.calls.find((c: any[]) => c[0].includes("FROM slot_aula s"));
      expect(consultaUso[1]).toEqual([[1, 2, 3]]);
    });

    test("o 404 vem antes do 409 de 'em uso'", async () => {
      bancoBlocos({ [OUTRO_TURNO]: [blocoBanco(3, 1, "13:00:00", "15:00:00", 2, 60, OUTRO_TURNO)] }, true);
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe("limites de horário", () => {
    test("o bloco pode terminar um minuto antes do início do próximo", async () => {
      // 07:00 + 3 x 50 = 09:30; o próximo começa 09:31
      bancoBlocos({
        [TURNO]: [
          blocoBanco(1, 1, "07:00:00", "08:40:00", 2, 50, TURNO),
          blocoBanco(2, 2, "09:31:00", "11:11:00", 2, 50, TURNO),
        ],
      });
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: expect.any(String) }));
      expect(res.status).not.toHaveBeenCalled();
    });

    test("terminar no minuto em que o próximo começa: 400 (invade o intervalo)", async () => {
      // 07:00 + 3 x 50 = 09:30, igual ao início do próximo
      bancoBlocos({
        [TURNO]: [
          blocoBanco(1, 1, "07:00:00", "08:40:00", 2, 50, TURNO),
          blocoBanco(2, 2, "09:30:00", "11:10:00", 2, 50, TURNO),
        ],
      });
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: `Com 3 aulas, o bloco 1 do turno ${TURNO} invadiria o intervalo antes do bloco 2`,
      });
      expect(getConnection).not.toHaveBeenCalled();
    });

    test("terminar depois da meia-noite: 400, citando o bloco e o turno", async () => {
      bancoBlocos({
        [TURNO]: [blocoBanco(1, 1, "07:00:00", "08:40:00", 2, 50, TURNO)],
        [OUTRO_TURNO]: [blocoBanco(2, 1, "23:00:00", "23:59:00", 2, 30, OUTRO_TURNO)],
      });
      const res = criarRes();

      // 23:00 + 2 x 30 = 24:00
      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 2 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: `Com 2 aulas, o bloco 1 do turno ${OUTRO_TURNO} terminaria depois da meia-noite`,
      });
    });

    test("terminar às 23:59 vale", async () => {
      bancoBlocos({
        [TURNO]: [blocoBanco(1, 1, "23:00:00", "23:30:00", 2, 59, TURNO)],
      });
      const res = criarRes();

      // 23:00 + 1 x 59 = 23:59
      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 1 }), res);

      expect(res.status).not.toHaveBeenCalled();
    });

    test("a meia-noite vale também para os blocos dos OUTROS turnos (o tamanho é único)", async () => {
      bancoBlocos({
        [TURNO]: [blocoBanco(1, 1, "07:00:00", "08:40:00", 2, 50, TURNO)],
        [OUTRO_TURNO]: [blocoBanco(2, 1, "23:00:00", "23:59:00", 2, 30, OUTRO_TURNO)],
      });
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 5 }), res);

      expect(res.status).toHaveBeenCalledWith(400);
    });

    test("invadir o intervalo do próximo bloco de OUTRO turno também é recusado", async () => {
      bancoBlocos({
        [TURNO]: [blocoBanco(1, 1, "07:00:00", "08:40:00", 2, 50, TURNO)],
        [OUTRO_TURNO]: [
          blocoBanco(2, 1, "13:00:00", "14:00:00", 2, 30, OUTRO_TURNO),
          blocoBanco(3, 2, "14:00:00", "15:00:00", 2, 30, OUTRO_TURNO),
        ],
      });
      const res = criarRes();

      // 13:00 + 3 x 30 = 14:30, depois de 14:00
      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(res.json).toHaveBeenCalledWith({
        error: `Com 3 aulas, o bloco 1 do turno ${OUTRO_TURNO} invadiria o intervalo antes do bloco 2`,
      });
    });
  });

  describe("gravação", () => {
    test("regrava os blocos de TODOS os turnos, mantendo início e duração e mudando só a quantidade", async () => {
      bancoBlocos(cenario());
      const ordem = ordemDaConexao();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), criarRes());

      // 3 blocos x 3 comandos cada, dentro de uma só transação
      expect(ordem).toEqual(["begin", ...Array(9).fill("query"), "commit", "release"]);

      const atualizacoes = consultasDaConexao().filter((c: any) => c.sql.includes("UPDATE bloco_aula"));
      expect(atualizacoes.map((c: any) => c.params)).toEqual([
        [3, "07:00", "09:30", 1], // 07:00 + 3 x 50
        [3, "10:00", "12:30", 2], // 10:00 + 3 x 50
        [3, "13:00", "16:00", 3], // 13:00 + 3 x 60 (outro turno)
      ]);
    });

    test("as aulas de cada bloco são apagadas e gravadas de novo, com o id do próprio bloco", async () => {
      bancoBlocos(cenario());

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 2 }), criarRes());

      const consultas = consultasDaConexao();
      const apagadas = consultas.filter((c: any) => c.sql.includes("DELETE FROM slot_aula"));
      expect(apagadas.map((c: any) => c.params)).toEqual([[1], [2], [3]]);

      const gravadas = consultas.filter((c: any) => c.sql.includes("INSERT INTO slot_aula"));
      expect(gravadas[0].params).toEqual([
        [
          [1, 1, "07:00", "07:50"],
          [1, 2, "07:50", "08:40"],
        ],
      ]);
    });

    test("responde com a mensagem, o turno pedido e a lista atualizada", async () => {
      const lista = [{ id: 1, ordem: 1 }];
      bancoBlocos(cenario());
      falsos.montarBlocosDoTurno.mockResolvedValue(lista);
      const res = criarRes(10);

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({
        message: "Quantidade de aulas dos blocos alterada em todos os turnos",
        turno: TURNO,
        blocos: lista,
      });
      expect(falsos.montarBlocosDoTurno).toHaveBeenCalledWith(10, TURNO);
    });
  });

  describe("falhas", () => {
    test("erro ao buscar os blocos: 500 e registra o erro", async () => {
      query.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao alterar a quantidade de aulas" });
      expect(erroConsole).toHaveBeenCalled();
    });

    test("erro ao gravar: desfaz (rollback), devolve a conexão e responde 500", async () => {
      bancoBlocos(cenario());
      conexao.query.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(conexao.release).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao gravar o 2º bloco: desfaz também o que já tinha sido gravado do 1º", async () => {
      bancoBlocos(cenario());
      conexao.query
        .mockResolvedValueOnce([{}])
        .mockResolvedValueOnce([{}])
        .mockResolvedValueOnce([{}]) // bloco 1 inteiro
        .mockRejectedValueOnce(new Error("falhou")); // bloco 2
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(conexao.commit).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao confirmar (commit): desfaz e responde 500", async () => {
      bancoBlocos(cenario());
      conexao.commit.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(conexao.rollback).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });

    test("erro ao montar a lista depois de confirmar: 500 (os blocos já foram alterados)", async () => {
      bancoBlocos(cenario());
      falsos.montarBlocosDoTurno.mockRejectedValue(new Error("falhou"));
      const res = criarRes();

      await alterarTamanhoBlocos(criarReq({ turno: TURNO }, { qtdAulas: 3 }), res);

      expect(conexao.commit).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });
});

// =====================================================================
// 5. excluirBloco (CU-017)
// =====================================================================
describe("excluirBloco", () => {
  const bloco = blocoBanco(2, 2, "09:00:00", "10:40:00", 2, 50, OUTRO_TURNO);

  // Banco: acha o bloco e informa se está em uso
  function bancoOk(emUso = false) {
    query
      .mockResolvedValueOnce([[bloco]]) // buscarBlocoDoAdmin
      .mockResolvedValueOnce([emUso ? [{ 1: 1 }] : []]); // blocosEmUso
  }

  test("procura o bloco só entre os do administrador logado", async () => {
    query.mockResolvedValueOnce([[]]);

    await excluirBloco(criarReq({ idBloco: "2" }), criarRes(10));

    expect(query.mock.calls[0][0]).toContain("id_admin = ?");
    expect(query.mock.calls[0][1]).toEqual([2, 10]);
  });

  test("bloco que não existe (ou é de outro administrador): 404 e nada é apagado", async () => {
    query.mockResolvedValueOnce([[]]);
    const res = criarRes();

    await excluirBloco(criarReq({ idBloco: "2" }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: "Bloco não encontrado" });
    expect(getConnection).not.toHaveBeenCalled();
  });

  test.each(["abc", "1.5", "NaN"])("id '%s' não é número inteiro: 404 sem consultar o banco", async (idBloco) => {
    const res = criarRes();

    await excluirBloco(criarReq({ idBloco }), res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(query).not.toHaveBeenCalled();
  });

  test("bloco usado em respostas de professores ou horários gerados: 409 e nada é apagado", async () => {
    bancoOk(true);
    const res = criarRes();

    await excluirBloco(criarReq({ idBloco: "2" }), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      error:
        "Este bloco já é usado em respostas de professores ou em horários gerados e não pode ser excluído",
    });
    expect(getConnection).not.toHaveBeenCalled();
  });

  test("apaga as aulas, depois o bloco, e renumera os blocos seguintes, numa transação", async () => {
    bancoOk();
    const ordem = ordemDaConexao();

    await excluirBloco(criarReq({ idBloco: "2" }), criarRes(10));

    expect(ordem).toEqual(["begin", "query", "query", "query", "commit", "release"]);

    const [apagaAulas, apagaBloco, renumera] = consultasDaConexao();
    expect(apagaAulas.sql).toContain("DELETE FROM slot_aula");
    expect(apagaAulas.params).toEqual([2]);
    expect(apagaBloco.sql).toContain("DELETE FROM bloco_aula");
    expect(apagaBloco.params).toEqual([2]);
    expect(renumera.sql).toContain("SET ordem = ordem - 1");
    expect(renumera.sql).toContain("ordem > ?");
    expect(renumera.params).toEqual([10, OUTRO_TURNO, 2]); // administrador, turno e ordem do bloco apagado
  });

  test("a renumeração é feita em ordem crescente (evita colisão na chave única)", async () => {
    bancoOk();

    await excluirBloco(criarReq({ idBloco: "2" }), criarRes());

    expect(consultasDaConexao()[2].sql).toContain("ORDER BY ordem");
  });

  test("responde com a mensagem, o turno do bloco e a lista atualizada", async () => {
    const lista = [{ id: 1, ordem: 1 }];
    bancoOk();
    falsos.montarBlocosDoTurno.mockResolvedValue(lista);
    const res = criarRes(10);

    await excluirBloco(criarReq({ idBloco: "2" }), res);

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ message: "Bloco excluído", turno: OUTRO_TURNO, blocos: lista });
    expect(falsos.montarBlocosDoTurno).toHaveBeenCalledWith(10, OUTRO_TURNO);
  });

  test("erro ao buscar o bloco: 500 e registra o erro", async () => {
    query.mockRejectedValueOnce(new Error("falhou"));
    const res = criarRes();

    await excluirBloco(criarReq({ idBloco: "2" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Erro interno ao excluir o bloco" });
    expect(erroConsole).toHaveBeenCalled();
  });

  test("erro ao apagar: desfaz (rollback), devolve a conexão e responde 500", async () => {
    bancoOk();
    conexao.query.mockRejectedValue(new Error("falhou"));
    const res = criarRes();

    await excluirBloco(criarReq({ idBloco: "2" }), res);

    expect(conexao.rollback).toHaveBeenCalledTimes(1);
    expect(conexao.commit).not.toHaveBeenCalled();
    expect(conexao.release).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  test("erro só na renumeração: desfaz também as exclusões", async () => {
    bancoOk();
    conexao.query
      .mockResolvedValueOnce([{}]) // apaga as aulas
      .mockResolvedValueOnce([{}]) // apaga o bloco
      .mockRejectedValueOnce(new Error("falhou")); // renumera
    const res = criarRes();

    await excluirBloco(criarReq({ idBloco: "2" }), res);

    expect(conexao.rollback).toHaveBeenCalledTimes(1);
    expect(conexao.commit).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(500);
  });

  test("erro ao confirmar (commit): desfaz e responde 500", async () => {
    bancoOk();
    conexao.commit.mockRejectedValue(new Error("falhou"));
    const res = criarRes();

    await excluirBloco(criarReq({ idBloco: "2" }), res);

    expect(conexao.rollback).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  test("erro ao pegar a conexão: 500", async () => {
    bancoOk();
    getConnection.mockRejectedValue(new Error("sem conexão"));
    const res = criarRes();

    await excluirBloco(criarReq({ idBloco: "2" }), res);

    expect(res.status).toHaveBeenCalledWith(500);
  });

  test("erro ao montar a lista depois de confirmar: 500 (o bloco já foi excluído)", async () => {
    bancoOk();
    falsos.montarBlocosDoTurno.mockRejectedValue(new Error("falhou"));
    const res = criarRes();

    await excluirBloco(criarReq({ idBloco: "2" }), res);

    expect(conexao.commit).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});