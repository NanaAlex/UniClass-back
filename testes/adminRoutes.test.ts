// ===== Testes de src/routes/adminRoutes.ts =====
// Prova QUAIS rotas do administrador existem, que cada uma chama o controller CERTO
// (e só ele), com os parâmetros da URL certos, e que a proteção (sessão + ser administrador)
// vale para todas. A lógica de cada controller é testada à parte; aqui eles são falsos.
import { describe, test, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import express from "express";

// Controllers falsos, criados antes dos imports (vi.hoisted)
const falsos = vi.hoisted(() => {
  const nomes = [
    "lerDados", "salvarDados",
    "listarDias", "adicionarDia", "excluirDia",
    "listarBlocos", "criarBloco", "editarBloco", "alterarTamanhoBlocos", "excluirBloco",
    "listarSemestres", "criarSemestre", "excluirSemestre",
    "convidarProfessores",
    "listarProfessores", "dadosProfessor", "verRespostaProfessor", "verHorarioProfessor",
    "listarSolicitacoesProfessor", "verSolicitacaoFormulario", "decidirSolicitacaoFormulario", "alterarStatusConta",
    "fotoProfessor", "marcarSolicitacaoHorarioComoLida",
    "adicionarTurma", "alterarTurnoTurma", "retirarTurma",
    "listarMaterias", "criarMateria", "editarMateria", "excluirMateria",
    "listarFormulariosDoAdmin", "lancarFormulario", "editarDatasFormulario",
    "abrirFormulario", "encerrarFormulario", "listarProfessoresDoFormulario",
  ];
  const fns: Record<string, any> = Object.fromEntries(nomes.map((nome) => [nome, vi.fn()]));
  // Pega só alguns dos falsos, para montar o módulo de cada controller
  const escolher = (lista: string[]) => Object.fromEntries(lista.map((nome) => [nome, fns[nome]]));
  return { fns, escolher };
});
const fns = falsos.fns;

vi.mock("../src/controllers/dadosController", () => falsos.escolher(["lerDados", "salvarDados"]));
vi.mock("../src/controllers/diaLetivoController", () => falsos.escolher(["listarDias", "adicionarDia", "excluirDia"]));
vi.mock("../src/controllers/blocoController", () =>
  falsos.escolher(["listarBlocos", "criarBloco", "editarBloco", "alterarTamanhoBlocos", "excluirBloco"])
);
vi.mock("../src/controllers/semestreController", () =>
  falsos.escolher(["listarSemestres", "criarSemestre", "excluirSemestre"])
);
vi.mock("../src/controllers/conviteController", () => falsos.escolher(["convidarProfessores"]));
vi.mock("../src/controllers/gestaoProfessorController", () =>
  falsos.escolher([
    "listarProfessores", "dadosProfessor", "verRespostaProfessor", "verHorarioProfessor",
    "listarSolicitacoesProfessor", "verSolicitacaoFormulario", "decidirSolicitacaoFormulario", "alterarStatusConta",
    "fotoProfessor", "marcarSolicitacaoHorarioComoLida",
  ])
);
vi.mock("../src/controllers/turmaController", () =>
  falsos.escolher(["adicionarTurma", "alterarTurnoTurma", "retirarTurma"])
);
vi.mock("../src/controllers/materiaController", () =>
  falsos.escolher(["listarMaterias", "criarMateria", "editarMateria", "excluirMateria"])
);
vi.mock("../src/controllers/publicacaoController", () =>
  falsos.escolher([
    "listarFormulariosDoAdmin", "lancarFormulario", "editarDatasFormulario",
    "abrirFormulario", "encerrarFormulario", "listarProfessoresDoFormulario",
  ])
);

// Banco falso (o middleware de sessão de verdade vai usá-lo)
vi.mock("../src/database/connection", () => ({
  default: { query: vi.fn() },
}));

import pool from "../src/database/connection";
import rotasAdmin from "../src/routes/adminRoutes";

const query = pool.query as any;

// Mini-aplicação só com as rotas de /admin
function criarApp() {
  const app = express();
  app.use(express.json());
  app.use("/admin", rotasAdmin);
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
function sessao(tipo = "ADMINISTRADOR", ativo = 1) {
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

// Todas as rotas do administrador: método, caminho, controller esperado e parâmetros da URL
const ROTAS = [
  // aba Dados inteira
  ["get", "/admin/dados", "lerDados", {}],
  ["put", "/admin/dados", "salvarDados", {}],
  // dias letivos
  ["get", "/admin/turnos/MANHA/dias", "listarDias", { turno: "MANHA" }],
  ["post", "/admin/turnos/MANHA/dias", "adicionarDia", { turno: "MANHA" }],
  ["delete", "/admin/dias/7", "excluirDia", { idDiaLetivo: "7" }],
  // blocos de aulas
  ["get", "/admin/turnos/TARDE/blocos", "listarBlocos", { turno: "TARDE" }],
  ["post", "/admin/turnos/TARDE/blocos", "criarBloco", { turno: "TARDE" }],
  ["put", "/admin/turnos/TARDE/blocos/tamanho", "alterarTamanhoBlocos", { turno: "TARDE" }],
  ["put", "/admin/blocos/8", "editarBloco", { idBloco: "8" }],
  ["delete", "/admin/blocos/8", "excluirBloco", { idBloco: "8" }],
  // semestres
  ["get", "/admin/semestres", "listarSemestres", {}],
  ["post", "/admin/semestres", "criarSemestre", {}],
  ["delete", "/admin/semestres/3", "excluirSemestre", { idSemestre: "3" }],
  // gestão de professores
  ["get", "/admin/professores", "listarProfessores", {}],
  ["get", "/admin/professores/4", "dadosProfessor", { idProfessor: "4" }],
  ["get", "/admin/professores/4/foto", "fotoProfessor", { idProfessor: "4" }],
  ["get", "/admin/professores/4/formularios/9/resposta", "verRespostaProfessor", { idProfessor: "4", idFormulario: "9" }],
  ["get", "/admin/professores/4/horario", "verHorarioProfessor", { idProfessor: "4" }],
  ["get", "/admin/professores/4/solicitacoes", "listarSolicitacoesProfessor", { idProfessor: "4" }],
  ["post", "/admin/convites", "convidarProfessores", {}],
  ["put", "/admin/professores/4/status", "alterarStatusConta", { idProfessor: "4" }],
  // solicitações de alteração do formulário
  ["get", "/admin/solicitacoes/formulario/5", "verSolicitacaoFormulario", { idSolicitacao: "5" }],
  ["put", "/admin/solicitacoes/formulario/5", "decidirSolicitacaoFormulario", { idSolicitacao: "5" }],
  // pedido de alteração do horário: marcar como lido (RF 9.5)
  ["put", "/admin/solicitacoes/horario/5/lida", "marcarSolicitacaoHorarioComoLida", { idSolicitacao: "5" }],
  // turmas do semestre
  ["post", "/admin/semestres/3/turmas", "adicionarTurma", { idSemestre: "3" }],
  ["put", "/admin/turmas/6", "alterarTurnoTurma", { idTurma: "6" }],
  ["delete", "/admin/turmas/6", "retirarTurma", { idTurma: "6" }],
  // disciplinas
  ["get", "/admin/materias", "listarMaterias", {}],
  ["post", "/admin/materias", "criarMateria", {}],
  ["put", "/admin/materias/2", "editarMateria", { idMateria: "2" }],
  ["delete", "/admin/materias/2", "excluirMateria", { idMateria: "2" }],
  // publicação do formulário
  ["get", "/admin/formularios", "listarFormulariosDoAdmin", {}],
  ["post", "/admin/formularios", "lancarFormulario", {}],
  ["put", "/admin/formularios/9/datas", "editarDatasFormulario", { idFormulario: "9" }],
  ["post", "/admin/formularios/9/abrir", "abrirFormulario", { idFormulario: "9" }],
  ["post", "/admin/formularios/9/encerrar", "encerrarFormulario", { idFormulario: "9" }],
  ["get", "/admin/formularios/9/professores", "listarProfessoresDoFormulario", { idFormulario: "9" }],
] as const;

// =====================================================================
// 1. Cada rota chama o controller certo, e só ele
// =====================================================================
describe("adminRoutes: cada rota chega ao controller certo", () => {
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
    expect(resposta.body.usuario).toEqual({ id: 11, tipoUsuario: "ADMINISTRADOR", idSessao: 5 });
  });

  test("PUT /turnos/:turno/blocos/tamanho não é confundida com PUT /blocos/:idBloco", async () => {
    sessao();

    await request(criarApp()).put("/admin/turnos/NOITE/blocos/tamanho").set("Authorization", "Bearer t");

    expect(fns.alterarTamanhoBlocos).toHaveBeenCalledTimes(1);
    expect(fns.editarBloco).not.toHaveBeenCalled();
  });
});

// =====================================================================
// 2. Proteção: sessão e perfil de administrador valem para TODAS as rotas
// =====================================================================
describe("adminRoutes: proteção", () => {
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

  test.each(ROTAS)("%s %s com sessão de professor: 403 e não chega ao controller", async (metodo, caminho) => {
    sessao("PROFESSOR");

    const resposta = await request(criarApp())[metodo](caminho).set("Authorization", "Bearer token-de-professor");

    expect(resposta.status).toBe(403);
    expect(resposta.body).toEqual({ error: "Acesso permitido apenas para administradores" });
    nenhumChamado();
  });

  test.each(ROTAS)("%s %s com conta desativada: 403 e não chega ao controller", async (metodo, caminho) => {
    sessao("ADMINISTRADOR", 0);

    const resposta = await request(criarApp())[metodo](caminho).set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(403);
    expect(resposta.body).toEqual({ error: "Conta desativada" });
    nenhumChamado();
  });

  test("a sessão é conferida antes do perfil (sem token não chega a olhar o tipo de usuário)", async () => {
    const resposta = await request(criarApp()).get("/admin/dados");

    expect(resposta.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});

// =====================================================================
// 3. O que não existe
// =====================================================================
describe("adminRoutes: o que não existe", () => {
  test.each([
    ["delete", "/admin/dados"], // /dados é só GET e PUT
    ["post", "/admin/dados"],
    ["put", "/admin/semestres"], // semestres não se edita
    ["get", "/admin/dias/7"], // dia letivo só se exclui
    ["post", "/admin/professores"], // professor entra por convite
    ["delete", "/admin/professores/4"],
    ["delete", "/admin/formularios/9"],
    ["get", "/admin/formularios/9"],
    ["get", "/admin/convites"],
    ["get", "/admin/nao-existe"],
  ] as const)("%s %s com administrador logado não é uma rota (404)", async (metodo, caminho) => {
    sessao();

    const resposta = await request(criarApp())[metodo](caminho).set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(404);
    nenhumChamado();
  });

  test("até um caminho que não existe exige sessão (a proteção vem antes das rotas)", async () => {
    const resposta = await request(criarApp()).get("/admin/nao-existe");

    expect(resposta.status).toBe(401);
  });

  test("as rotas do professor não existem no /admin", async () => {
    sessao();

    const resposta = await request(criarApp()).get("/admin/horario/previa").set("Authorization", "Bearer token-valido");

    expect(resposta.status).toBe(404);
  });
});