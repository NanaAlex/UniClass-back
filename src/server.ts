import dotenv from 'dotenv';
import aplicacao from './app';
import { iniciarAgendaFormularios } from './utils/agendaFormulario';

dotenv.config();

const PORTA = process.env.PORT || 3333;

// Só este arquivo liga a porta e inicia a agenda dos formulários
aplicacao.listen(PORTA, () => {
  console.log(`Server esta rodando em http://localhost:${PORTA}`);
  iniciarAgendaFormularios();
});