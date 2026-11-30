import dotenv from 'dotenv';
import aplicacao from './app';
import { iniciarAgendaFormularios } from './utils/agendaFormulario';
import { validarAmbiente } from './config/ambiente';
import { encerrarExecucoesOrfas } from './motor/repositorio';
import pool from './database/connection';

dotenv.config();

// RN-72, CA-200: parâmetros inválidos impedem a subida em produção.
// Fica aqui, e não no app.ts, porque encerra o processo: os testes importam o app.
const problemasAmbiente = validarAmbiente();
if (problemasAmbiente.length > 0) {
  problemasAmbiente.forEach((p) => console.error(`Configuração inválida (${p.variavel}): ${p.mensagem}`));
  if (process.env.NODE_ENV === 'production') process.exit(1);
}

const PORTA = process.env.PORT || 3333;

// Só este arquivo liga a porta, inicia a agenda dos formulários e encerra as
// gerações interrompidas por reinício (rotas e middlewares ficam em app.ts)
aplicacao.listen(PORTA, () => {
  console.log(`Server esta rodando em http://localhost:${PORTA}`);
  iniciarAgendaFormularios();
  // Gerações interrompidas por reinício viram falha técnica (RN-66)
  encerrarExecucoesOrfas(pool).catch((error) =>
    console.error('Não foi possível encerrar gerações interrompidas:', error instanceof Error ? error.message : error));
});
