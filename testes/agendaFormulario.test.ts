// ===== Testes de src/utils/agendaFormulario.ts =====
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Troca a conexão real com o MySQL por uma FALSA
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

import pool from "../src/database/connection";
import {
  atualizarStatusFormularios,
  iniciarAgendaFormularios,
} from "../src/utils/agendaFormulario";

const query = pool.query as any;

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue([{}]); // por padrão, as consultas "dão certo"
});

// ---------- atualizarStatusFormularios ----------
describe("atualizarStatusFormularios", () => {
  test("faz duas atualizações: primeiro abre, depois encerra", async () => {
    await atualizarStatusFormularios();

    expect(query).toHaveBeenCalledTimes(2);

    const [sqlAbrir] = query.mock.calls[0];
    const [sqlEncerrar] = query.mock.calls[1];

    // 1ª: formulários que ainda não começaram e já chegaram na data de início
    expect(sqlAbrir).toContain("SET status = 'ABERTO'");
    expect(sqlAbrir).toContain("status = 'NAO_INICIADO'");
    expect(sqlAbrir).toContain("data_inicio <= NOW()");

    // 2ª: formulários abertos que passaram da data de fim
    expect(sqlEncerrar).toContain("SET status = 'ENCERRADO'");
    expect(sqlEncerrar).toContain("status = 'ABERTO'");
    expect(sqlEncerrar).toContain("data_fim < NOW()");
  });

  test("se a primeira atualização falhar, o erro sobe e a segunda não roda", async () => {
    query.mockReset();
    query.mockRejectedValueOnce(new Error("banco fora do ar"));

    await expect(atualizarStatusFormularios()).rejects.toThrow("banco fora do ar");
    expect(query).toHaveBeenCalledTimes(1);
  });
});

// ---------- iniciarAgendaFormularios (usa temporizador) ----------
describe("iniciarAgendaFormularios", () => {
  // Relógio falso: a gente "avança o tempo" sem esperar de verdade
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("executa uma vez assim que é iniciada", async () => {
    iniciarAgendaFormularios(1000);
    await vi.advanceTimersByTimeAsync(0);

    // Uma execução = as duas atualizações
    expect(query).toHaveBeenCalledTimes(2);
  });

  test("repete a cada intervalo informado", async () => {
    iniciarAgendaFormularios(1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(query).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1000);
    expect(query).toHaveBeenCalledTimes(4);

    await vi.advanceTimersByTimeAsync(1000);
    expect(query).toHaveBeenCalledTimes(6);
  });

  test("por padrão confere a cada 1 minuto", async () => {
    iniciarAgendaFormularios();
    await vi.advanceTimersByTimeAsync(0);
    expect(query).toHaveBeenCalledTimes(2);

    // Faltando 1 ms para completar 1 minuto: ainda não repetiu
    await vi.advanceTimersByTimeAsync(59_999);
    expect(query).toHaveBeenCalledTimes(2);

    // Completou 1 minuto: repetiu
    await vi.advanceTimersByTimeAsync(1);
    expect(query).toHaveBeenCalledTimes(4);
  });

  test("se o banco falhar, registra o erro e não derruba a aplicação", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    query.mockReset();
    query.mockRejectedValue(new Error("banco fora do ar"));

    // Não pode lançar exceção
    expect(() => iniciarAgendaFormularios(1000)).not.toThrow();
    await vi.advanceTimersByTimeAsync(0);

    expect(erro).toHaveBeenCalledWith(
      "Erro ao atualizar o status dos formulários:",
      expect.any(Error)
    );
  });
});