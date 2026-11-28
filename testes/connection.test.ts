// ===== Testes de src/database/connection.ts =====
// Configuração do pool do MySQL: porta (DB_PORT) e fuso horário das datas
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// O pool não conecta de verdade: só guardamos a configuração recebida
const falsos = vi.hoisted(() => ({ createPool: vi.fn(() => ({})) }));

vi.mock("mysql2/promise", () => ({ default: { createPool: falsos.createPool } }));
// Sem ler o .env da máquina: cada teste define as variáveis que precisa
vi.mock("dotenv", () => ({ default: { config: vi.fn() } }));

const ambienteOriginal = { ...process.env };

// Importa o módulo de novo, para ler o process.env do teste
async function configuracaoDoPool() {
  vi.resetModules();
  await import("../src/database/connection");
  return falsos.createPool.mock.calls.at(-1)?.[0] as any;
}

beforeEach(() => {
  falsos.createPool.mockClear();
  delete process.env.DB_PORT;
});

afterEach(() => {
  process.env = { ...ambienteOriginal };
});

describe("connection: porta (DB_PORT)", () => {
  test("usa a porta informada em DB_PORT", async () => {
    process.env.DB_PORT = "3307";

    expect((await configuracaoDoPool()).port).toBe(3307);
  });

  test("sem DB_PORT, usa a porta padrão do MySQL (3306)", async () => {
    expect((await configuracaoDoPool()).port).toBe(3306);
  });

  test("DB_PORT inválida (texto) também cai na 3306", async () => {
    process.env.DB_PORT = "abc";

    expect((await configuracaoDoPool()).port).toBe(3306);
  });
});

describe("connection: fuso horário", () => {
  // O banco grava NOW() em -03:00; o servidor da API (App Service) roda em UTC
  test("o driver lê as datas no fuso do banco (-03:00), e não no fuso do servidor", async () => {
    expect((await configuracaoDoPool()).timezone).toBe("-03:00");
  });
});
