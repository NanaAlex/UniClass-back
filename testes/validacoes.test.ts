// ===== Testes das validações (src/utils/validacoes.ts) =====
import { describe, test, expect } from "vitest";
import { senhaValida, emailValido, TURNOS } from "../src/utils/validacoes";

// ---------- Senha (regra do RNF 10) ----------
// Mínimo de 8 caracteres, com maiúscula, minúscula, número e caractere especial.
describe("senhaValida", () => {
  // Senhas que devem ser ACEITAS
  test.each([
    ["senha completa", "Senha@123"],
    ["exatamente 8 caracteres", "Abcd@123"],
    // Comportamento atual do código: o espaço conta como caractere especial
    ["espaço conta como especial", "Senha 123"],
  ])("aceita: %s", (_descricao, senha) => {
    expect(senhaValida(senha)).toBe(true);
  });

  // Senhas que devem ser RECUSADAS (cada uma quebra uma regra)
  test.each([
    ["vazia", ""],
    ["menos de 8 caracteres", "Abcd@12"],
    ["sem letra maiúscula", "senha@123"],
    ["sem letra minúscula", "SENHA@123"],
    ["sem número", "Senha@abc"],
    ["sem caractere especial", "Senha1234"],
  ])("recusa: %s", (_descricao, senha) => {
    expect(senhaValida(senha)).toBe(false);
  });
});

// ---------- E-mail ----------
// Formato básico algo@dominio.ext e no máximo 255 caracteres.
describe("emailValido", () => {
  test("aceita um e-mail comum", () => {
    expect(emailValido("ana@escola.com")).toBe(true);
  });

  // E-mails que devem ser RECUSADOS
  test.each([
    ["vazio", ""],
    ["sem o @", "ana.escola.com"],
    ["sem a extensão do domínio", "ana@escola"],
    ["sem nada antes do @", "@escola.com"],
    ["com espaço", "ana @escola.com"],
    ["com dois @", "a@b@c.com"],
  ])("recusa: %s", (_descricao, email) => {
    expect(emailValido(email)).toBe(false);
  });

  // Teste do limite de 255 caracteres
  test("aceita e-mail com exatamente 255 caracteres", () => {
    // 244 letras + "@escola.com" (11 caracteres) = 255
    const email = "a".repeat(244) + "@escola.com";
    expect(email.length).toBe(255);
    expect(emailValido(email)).toBe(true);
  });

  test("recusa e-mail com 256 caracteres", () => {
    const email = "a".repeat(245) + "@escola.com";
    expect(email.length).toBe(256);
    expect(emailValido(email)).toBe(false);
  });
});

// ---------- Turnos ----------
// Os mesmos valores do ENUM do banco.
describe("TURNOS", () => {
  test("contém os três turnos da API", () => {
    expect(TURNOS).toEqual(["MANHA", "TARDE", "NOITE"]);
  });
});