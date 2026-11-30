// ===== Testes de src/utils/email.ts =====
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// Funções falsas criadas ANTES dos imports (vi.hoisted), para serem as mesmas
// mesmo quando recarregamos o módulo a cada teste
const falsos = vi.hoisted(() => ({
  createTransport: vi.fn(),
  createTestAccount: vi.fn(),
  getTestMessageUrl: vi.fn(),
  sendMail: vi.fn(),
}));

// Troca o nodemailer de verdade por um falso: nenhum e-mail é enviado
vi.mock("nodemailer", () => ({
  default: {
    createTransport: falsos.createTransport,
    createTestAccount: falsos.createTestAccount,
    getTestMessageUrl: falsos.getTestMessageUrl,
  },
}));

// Troca o dotenv por um falso, para o teste NÃO ler o seu .env de verdade
// (senão as variáveis do seu .env atrapalhariam os testes)
vi.mock("dotenv", () => ({
  default: { config: vi.fn() },
}));

// Guarda as variáveis de ambiente originais para devolver no final
const ambienteOriginal = { ...process.env };

// Carrega o email.ts "do zero". Necessário porque ele guarda o transportador
// numa variável do módulo, e isso vazaria de um teste para o outro.
async function carregarEmail() {
  vi.resetModules();
  return await import("../src/utils/email");
}

beforeEach(() => {
  // Zera o histórico das funções falsas
  Object.values(falsos).forEach((f) => f.mockReset());

  // Comportamento padrão dos falsos
  falsos.sendMail.mockResolvedValue({ messageId: "abc" });
  falsos.createTransport.mockReturnValue({ sendMail: falsos.sendMail });
  falsos.createTestAccount.mockResolvedValue({
    user: "usuario-teste",
    pass: "senha-teste",
    smtp: { host: "smtp.ethereal.email", port: 587, secure: false },
  });
  falsos.getTestMessageUrl.mockReturnValue(false);

  // Começa cada teste sem nenhuma variável de e-mail definida
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  delete process.env.SMTP_FROM;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...ambienteOriginal };
});

// ---------- Com SMTP configurado (.env) ----------
describe("enviarEmail com SMTP_HOST definido", () => {
  beforeEach(() => {
    process.env.SMTP_HOST = "smtp.exemplo.com";
    process.env.SMTP_USER = "user@exemplo.com";
    process.env.SMTP_PASS = "segredo";
  });

  test("usa porta 465 e conexão segura por padrão", async () => {
    const { enviarEmail } = await carregarEmail();
    await enviarEmail("a@a.com", "Assunto", "texto", "<p>html</p>");

    expect(falsos.createTransport).toHaveBeenCalledWith({
      host: "smtp.exemplo.com",
      port: 465,
      secure: true,
      auth: { user: "user@exemplo.com", pass: "segredo" },
    });
    // Com SMTP configurado, NÃO cria conta de teste
    expect(falsos.createTestAccount).not.toHaveBeenCalled();
  });

  test("com SMTP_PORT=587 a conexão NÃO é segura (secure = false)", async () => {
    process.env.SMTP_PORT = "587";
    const { enviarEmail } = await carregarEmail();
    await enviarEmail("a@a.com", "Assunto", "texto", "<p>html</p>");

    expect(falsos.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ port: 587, secure: false })
    );
  });

  test("com SMTP_PORT inválida volta para 465", async () => {
    process.env.SMTP_PORT = "abc";
    const { enviarEmail } = await carregarEmail();
    await enviarEmail("a@a.com", "Assunto", "texto", "<p>html</p>");

    expect(falsos.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ port: 465, secure: true })
    );
  });
});

// ---------- Sem SMTP configurado (caixa de teste Ethereal) ----------
describe("enviarEmail sem SMTP_HOST", () => {
  test("cria uma conta de teste e usa os dados dela", async () => {
    const { enviarEmail } = await carregarEmail();
    await enviarEmail("a@a.com", "Assunto", "texto", "<p>html</p>");

    expect(falsos.createTestAccount).toHaveBeenCalledTimes(1);
    expect(falsos.createTransport).toHaveBeenCalledWith({
      host: "smtp.ethereal.email",
      port: 587,
      secure: false,
      auth: { user: "usuario-teste", pass: "senha-teste" },
    });
  });
});

// ---------- Conteúdo do e-mail ----------
describe("enviarEmail: conteúdo enviado", () => {
  test("envia para o destinatário com assunto, texto e html corretos", async () => {
    process.env.SMTP_FROM = "staggy@exemplo.com";
    const { enviarEmail } = await carregarEmail();

    await enviarEmail(
      "prof@escola.com",
      "Recuperação de senha",
      "Use o link abaixo",
      "<a href='x'>link</a>"
    );

    expect(falsos.sendMail).toHaveBeenCalledWith({
      from: '"Staggy" <staggy@exemplo.com>',
      to: "prof@escola.com",
      subject: "Recuperação de senha",
      text: "Use o link abaixo",
      html: "<a href='x'>link</a>",
    });
  });

  test("remetente: usa SMTP_FROM quando existe", async () => {
    process.env.SMTP_FROM = "from@exemplo.com";
    process.env.SMTP_USER = "user@exemplo.com";
    const { enviarEmail } = await carregarEmail();
    await enviarEmail("a@a.com", "A", "t", "h");

    expect(falsos.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ from: '"Staggy" <from@exemplo.com>' })
    );
  });

  test("remetente: sem SMTP_FROM, usa SMTP_USER", async () => {
    process.env.SMTP_USER = "user@exemplo.com";
    const { enviarEmail } = await carregarEmail();
    await enviarEmail("a@a.com", "A", "t", "h");

    expect(falsos.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ from: '"Staggy" <user@exemplo.com>' })
    );
  });

  test("remetente: sem nenhum dos dois, usa no-reply@staggy.local", async () => {
    const { enviarEmail } = await carregarEmail();
    await enviarEmail("a@a.com", "A", "t", "h");

    expect(falsos.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ from: '"Staggy" <no-reply@staggy.local>' })
    );
  });
});

// ---------- Reaproveitamento do transportador ----------
describe("enviarEmail: reaproveita o transportador", () => {
  test("dois envios criam só UM transportador", async () => {
    const { enviarEmail } = await carregarEmail();

    await enviarEmail("a@a.com", "1", "t", "h");
    await enviarEmail("b@b.com", "2", "t", "h");

    expect(falsos.createTransport).toHaveBeenCalledTimes(1);
    expect(falsos.sendMail).toHaveBeenCalledTimes(2);
  });
});

// ---------- Link de prévia (só no modo de teste) ----------
describe("enviarEmail: link de prévia", () => {
  test("mostra o link no console quando o Ethereal devolve um", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    falsos.getTestMessageUrl.mockReturnValue("https://ethereal.email/message/123");

    const { enviarEmail } = await carregarEmail();
    await enviarEmail("a@a.com", "A", "t", "h");

    expect(log).toHaveBeenCalledWith(
      "E-mail de teste para a@a.com: https://ethereal.email/message/123"
    );
  });

  test("não escreve nada no console quando não há link", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    falsos.getTestMessageUrl.mockReturnValue(false);

    const { enviarEmail } = await carregarEmail();
    await enviarEmail("a@a.com", "A", "t", "h");

    expect(log).not.toHaveBeenCalled();
  });
});

// ---------- Falhas ----------
describe("enviarEmail: falhas", () => {
  test("se o envio falhar, o erro sobe para quem chamou", async () => {
    falsos.sendMail.mockRejectedValue(new Error("SMTP recusou"));

    const { enviarEmail } = await carregarEmail();

    await expect(enviarEmail("a@a.com", "A", "t", "h")).rejects.toThrow("SMTP recusou");
  });

  test("se criar a conta de teste falhar, o erro sobe e nada é enviado", async () => {
    falsos.createTestAccount.mockRejectedValue(new Error("sem internet"));

    const { enviarEmail } = await carregarEmail();

    await expect(enviarEmail("a@a.com", "A", "t", "h")).rejects.toThrow("sem internet");
    expect(falsos.sendMail).not.toHaveBeenCalled();
  });
});