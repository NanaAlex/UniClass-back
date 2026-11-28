// ===== Testes de src/routes/professorRoutes.ts =====
// Prova QUAIS rotas do professor existem, que cada uma chama o controller CERTO (e só ele),
// que a proteção (sessão + ser professor) vale para todas e que o número do formulário
// na URL é conferido antes de chegar ao controller.
// A lógica de cada controller é testada à parte; aqui eles são falsos.
import { describe, test, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import express from "express";

// Controllers falsos, criados antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => {
  const nomes = [
    "listarFormularios", "formularioAtual", "dadosDoFormulario", "verResposta", "enviarResposta",
    "solicitarAlteracaoFormulario", "listarSolicitacoesFormulario",
    "solicitarAlteracaoHorario", "listarSolicitacoesHorario",
    "verPreviaHorario", "verHorarioDefinitivo", "listarEstruturasDoProfessor",
    "verPerfil", "atualizarTelefone", "verFoto", "atualizarFoto", "removerFoto",
  ];
  const fns: Record<string, any> = Object.fromEntries(nomes.map((nome) => [nome, vi.fn()]));
  // Pega só alguns dos falsos, para montar o módulo de cada controller
  const escolher = (lista: string[]) => Object.fromEntries(lista.map((nome) => [nome, fns[nome]]));
  return { fns, escolher };
});
const fns = falsos.fns;

vi.mock("../src/controllers/formularioController", () =>
  falsos.escolher(["listarFormularios", "formularioAtual", "dadosDoFormulario", "verResposta", "enviarResposta"])
);
vi.mock("../src/controllers/solicitacaoController", () =>
  falsos.escolher([
    "solicitarAlteracaoFormulario", "listarSolicitacoesFormulario",
    "solicitarAlteracaoHorario", "listarSolicitacoesHorario",
  ])
);
vi.mock("../src/controllers/horarioController", () =>
  falsos.escolher(["verPreviaHorario", "verHorarioDefinitivo", "listarEstruturasDoProfessor"])
);
// receberFoto (multer) e um middleware, nao um controller: aqui so deixa a requisicao seguir
vi.mock("../src/controllers/perfilController", () => ({
  ...falsos.escolher(["verPerfil", "atualizarTelefone", "verFoto", "atualizarFoto", "removerFoto"]),
  receberFoto: (_req: any, _res: any, proximo: any) => proximo(),
}));

// Banco falso (o middleware de sessão de verdade vai usá-lo)
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

import pool from "../src/database/connection";
import rotasProfessor from "../src/routes/professorRoutes";

const query = pool.query as any;

// Mini-aplicação só com as rotas de /professor
function criarApp() {
  const app = express();
  app.use(express.json());
  app.use("/professor", rotasProfessor);
  return app;
}

beforeEach(() => {
  query.mockReset();

  // Todo controller falso responde 200 e devolve o que recebeu,
  // assim o teste enxerga os parâmetros da URL e o usuário da sessão
  Object.values(fns).forEach((fn) => {
    fn.mockReset();
    fn.mockImplementation((req: any, res: any) =>
      res.status(200).json({
        chamado: true,
        params: req.params,
        usuario: res.locals.usuario ?? null,
      })
    );
  });
});

// Faz o banco falso responder como se o token fosse de uma sessão válida
function sessao(tipo = "PROFESSOR", ativo = 1) {
  query.mockImplementation(async (sql: string) =>
    sql.includes("SELECT")
      ? [[{ id_sessao: 5, id_usuario: 11, tipo_usuario: tipo, ativo }]]
      : [{}]
  );
}

// Nenhum controller foi chamado
function nenhumChamado() {
  Object.entries(fns).forEach(([nome, fn]) => {
    expect(fn, `${nome} não devia ter sido chamado`).not.toHaveBeenCalled();
  });
}

// Mensagem de número de formulário inválido. A expressão aceita a letra acentuada
// em qualquer codificação, para o teste não depender de como o arquivo foi salvo.
const MENSAGEM_FORMULARIO_INDISPONIVEL = /^Formul.{1,3}rio indispon.{1,3}vel$/;

// Todas as rotas do professor: método, caminho, controller esperado e parâmetros da URL
const ROTAS = [
  ["get", "/professor/formularios", "listarFormularios", {}],
  ["get", "/professor/formularios/atual", "formularioAtual", {}],
  ["get", "/professor/formularios/5", "dadosDoFormulario", { idFormulario: "5" }],
  ["get", "/professor/formularios/5/resposta", "verResposta", { idFormulario: "5" }],
  ["get", "/professor/solicitacoes", "listarSolicitacoesFormulario", {}],
  ["get", "/professor/horario/previa", "verPreviaHorario", {}],
  ["get", "/professor/horario/definitivo", "verHorarioDefinitivo", {}],
  ["get", "/professor/horario/solicitacoes", "listarSolicitacoesHorario", {}],
  ["get", "/professor/horario/estruturas", "listarEstruturasDoProfessor", {}],
  ["post", "/professor/formularios/5/resposta", "enviarResposta", { idFormulario: "5" }],
  ["post", "/professor/formularios/5/solicitacoes", "solicitarAlteracaoFormulario", { idFormulario: "5" }],
  ["post", "/professor/horario/solicitacoes", "solicitarAlteracaoHorario", {}],
  // perfil (telefone e foto)
  ["get", "/professor/perfil", "verPerfil", {}],
  ["put", "/professor/perfil", "atualizarTelefone", {}],
  ["get", "/professor/perfil/foto", "verFoto", {}],
  ["put", "/professor/perfil/foto", "atualizarFoto", {}],
  ["delete", "/professor/perfil/foto", "removerFoto", {}],
] as const;

// As quatro rotas que têm o número do formulário na URL (:idFormulario)
const ROTAS_COM_FORMULARIO = [
  ["get", "/professor/formularios/ID"],
  ["get", "/professor/formularios/ID/resposta"],
  ["post", "/professor/formularios/ID/resposta"],
  ["post", "/professor/formularios/ID/solicitacoes"],
] as const;

// =====================================================================
// 1. Cada rota chama o controller certo, e só ele
// =====================================================================
describe("professorRoutes: cada rota chega ao controller certo", () => {
  test("a tabela cobre todos os controllers falsos (nenhum fica sem rota)", () => {
    const usados = new Set(ROTAS.map((r) => r[2]));
    expect([...usados].sort()).toEqual(Object.keys(fns).sort());
  });

  test("não há duas linhas da tabela com o mesmo método e caminho", () => {
    const chaves = ROTAS.map((r) => `${r[0]} ${r[1]}`);
    expect(new Set(chaves).size).toBe(chaves.length);
  });

  test.each(ROTAS)("%s %s chama %s", async (metodo, caminho, nome, params) => {
    sessao();

    const resposta = await request(criarApp())[metodo](caminho).set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(200);
    // só o controller esperado foi chamado, uma vez
    expect(fns[nome]).toHaveBeenCalledTimes(1);
    Object.entries(fns)
      .filter(([outro]) => outro !== nome)
      .forEach(([outro, fn]) => expect(fn, `${outro} não devia ser chamado`).not.toHaveBeenCalled());
    // os parâmetros da URL chegaram com os nomes que o controller usa
    expect(resposta.body.params).toEqual(params);
    // o middleware deixou o usuário pronto para o controller usar
    expect(resposta.body.usuario).toEqual({ id: 11, tipoUsuario: "PROFESSOR", idSessao: 5 });
  });

  test("GET /formularios/atual vai para formularioAtual e não para dadosDoFormulario (ordem das rotas)", async () => {
    sessao();

    const resposta = await request(criarApp())
      .get("/professor/formularios/atual")
      .set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(200);
    expect(fns.formularioAtual).toHaveBeenCalledTimes(1);
    expect(fns.dadosDoFormulario).not.toHaveBeenCalled();
  });

  test("o corpo da requisição chega ao controller (JSON lido antes das rotas)", async () => {
    sessao();
    fns.enviarResposta.mockImplementation((req: any, res: any) => res.status(200).json({ corpo: req.body }));

    const resposta = await request(criarApp())
      .post("/professor/formularios/5/resposta")
      .set("Authorization", "Bearer token-valido")
      .send({ qualquer: "coisa" });

    expect(resposta.body).toEqual({ corpo: { qualquer: "coisa" } });
  });
});

// =====================================================================
// 2. Número do formulário na URL
// =====================================================================
describe("professorRoutes: número do formulário (:idFormulario)", () => {
  const invalidos = [
    ["letras", "abc"],
    ["zero", "0"],
    ["negativo", "-3"],
    ["decimal", "1.5"],
    ["vazio de número (só um traço)", "-"],
  ];

  describe.each(ROTAS_COM_FORMULARIO)("%s %s", (metodo, modelo) => {
    test.each(invalidos)("número inválido (%s): 404 e não chega ao controller", async (_nome, valor) => {
      sessao();

      const resposta = await request(criarApp())
        [metodo](modelo.replace("ID", valor))
        .set("Authorization", "Bearer token-valido");

      expect(resposta.status).toBe(404);
      expect(resposta.body.error).toMatch(MENSAGEM_FORMULARIO_INDISPONIVEL);
      nenhumChamado();
    });

    test("número válido chega ao controller", async () => {
      sessao();

      const resposta = await request(criarApp())
        [metodo](modelo.replace("ID", "12"))
        .set("Authorization", "Bearer token-valido");

      expect(resposta.status).toBe(200);
      expect(resposta.body.params).toEqual({ idFormulario: "12" });
    });
  });

  test("'atual' só é aceito como caminho próprio no GET (em POST vira número inválido)", async () => {
    sessao();

    const resposta = await request(criarApp())
      .post("/professor/formularios/atual/resposta")
      .set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(404);
    nenhumChamado();
  });

  test("a sessão é conferida antes do número do formulário (sem token e número inválido: 401)", async () => {
    const resposta = await request(criarApp()).get("/professor/formularios/abc");

    expect(resposta.status).toBe(401);
    expect(resposta.body).toEqual({ error: "Sessão não informada" });
  });

  test("o perfil é conferido antes do número do formulário (administrador e número inválido: 403)", async () => {
    sessao("ADMINISTRADOR");

    const resposta = await request(criarApp())
      .get("/professor/formularios/abc")
      .set("Authorization", "Bearer token-de-admin");

    expect(resposta.status).toBe(403);
  });

  test("rotas sem número de formulário não passam por essa conferência", async () => {
    sessao();

    const resposta = await request(criarApp()).get("/professor/solicitacoes").set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(200);
  });
});

// =====================================================================
// 3. Proteção: sessão e perfil de professor valem para TODAS as rotas
// =====================================================================
describe("professorRoutes: proteção", () => {
  test.each(ROTAS)("%s %s sem token: 401 e não chega ao controller", async (metodo, caminho) => {
    const resposta = await request(criarApp())[metodo](caminho);

    expect(resposta.status).toBe(401);
    expect(resposta.body).toEqual({ error: "Sessão não informada" });
    nenhumChamado();
  });

  test.each(ROTAS)("%s %s com token inválido: 401 e não chega ao controller", async (metodo, caminho) => {
    query.mockResolvedValue([[]]); // banco não acha a sessão

    const resposta = await request(criarApp())[metodo](caminho).set("Authorization", "Bearer token-invalido");

    expect(resposta.status).toBe(401);
    expect(resposta.body).toEqual({ error: "Sessão inválida ou expirada" });
    nenhumChamado();
  });

  test.each(ROTAS)("%s %s com sessão de administrador: 403 e não chega ao controller", async (metodo, caminho) => {
    sessao("ADMINISTRADOR");

    const resposta = await request(criarApp())[metodo](caminho).set("Authorization", "Bearer token-de-admin");

    expect(resposta.status).toBe(403);
    expect(resposta.body).toEqual({ error: "Acesso permitido apenas para professores" });
    nenhumChamado();
  });

  test.each(ROTAS)("%s %s com conta desativada: 403 e não chega ao controller", async (metodo, caminho) => {
    sessao("PROFESSOR", 0);

    const resposta = await request(criarApp())[metodo](caminho).set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(403);
    expect(resposta.body).toEqual({ error: "Conta desativada" });
    nenhumChamado();
  });
});

// =====================================================================
// 4. O que não existe
// =====================================================================
describe("professorRoutes: o que não existe", () => {
  test.each([
    ["post", "/professor/formularios"], // professor não cria formulário
    ["put", "/professor/formularios/5/resposta"], // a resposta é enviada uma vez (POST)
    ["delete", "/professor/formularios/5/resposta"],
    ["post", "/professor/horario/previa"], // horário só se consulta
    ["put", "/professor/horario/solicitacoes"],
    ["post", "/professor/solicitacoes"], // o pedido do formulário é por /formularios/:id/solicitacoes
    ["get", "/professor/formularios/5/solicitacoes"], // essa rota só aceita POST
    ["get", "/professor/nao-existe"],
  ] as const)("%s %s com professor logado não é uma rota (404)", async (metodo, caminho) => {
    sessao();

    const resposta = await request(criarApp())[metodo](caminho).set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(404);
    nenhumChamado();
  });

  test("até um caminho que não existe exige sessão (a proteção vem antes das rotas)", async () => {
    const resposta = await request(criarApp()).get("/professor/nao-existe");

    expect(resposta.status).toBe(401);
  });

  test("as rotas do administrador não existem no /professor", async () => {
    sessao();

    const resposta = await request(criarApp()).get("/professor/dados").set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(404);
  });
});