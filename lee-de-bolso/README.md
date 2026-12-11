# Lee de Bolso

Organize tarefas, compromissos, finanças e reuniões em uma conta. Em **Hoje**, veja as prioridades e o próximo compromisso. Use **Finanças** para saber o que falta pagar ou receber e **Reuniões** para transformar suas notas em uma ata revisável.

A versão 8.1 mantém a aparência branca e azul, os ícones originais e o modo escuro. O frontend usa HTML, CSS e JavaScript em `dist/`. O servidor Node.js cuida do login, da sincronização e das conexões. Os dados da conta ficam no SQLite.

## Rodar no computador

Use Node.js 22.16 ou mais recente, npm e um navegador atual.

Na primeira execução, prepare a configuração local.

~~~sh
npm ci
cp .env.example .env
~~~

Para entrar com contas sintéticas, preencha estes valores em `.env`.

~~~dotenv
SMTP_URL=smtp://127.0.0.1:1025
MAIL_FROM="Lee de Bolso <lee@lee.test>"
ALLOWED_EMAILS=ana@lee.test,bia@lee.test
~~~

Abra dois terminais na pasta do projeto.

~~~sh
# Terminal 1. Caixa SMTP local, só para destinatários .test.
npm run dev:mail

# Terminal 2. Servidor e frontend.
npm start
~~~

Abra http://localhost:3000. Digite `ana@lee.test` ou `bia@lee.test`. Copie do primeiro terminal o link correspondente, abra-o no navegador que deseja autenticar e confirme a entrada. Cada link vale 15 minutos e pode ser usado uma vez. Gere um novo link para entrar em outro navegador com a mesma conta. A sessão dura até sete dias e a saída revoga a sessão daquele navegador.

Para usar um iPhone e um computador com a mesma conta, abra a mesma origem HTTPS nos dois. Configure `APP_ORIGIN` com essa origem e use um volume persistente para `DB_PATH`. O servidor pode escutar em `0.0.0.0` atrás de um proxy HTTPS. Esta entrega foi preparada para execução local e prévia privada. A publicação e a configuração de serviços externos ficam a cargo do piloto.

## Backup e migração da versão anterior

1. No aparelho que tem os dados antigos, abra **Ajustes → Baixar backup** na versão anterior. Na mesma origem, a tela de entrada da nova versão também oferece **Baixar backup local** se encontrar os dados antigos. O backup local nesse caso inclui os valores originais do armazenamento.
2. Entre na conta de destino. Em **Ajustes**, escolha **Selecionar arquivo de backup** ou **Revisar migração deste navegador**, quando disponível.
3. Confira a conta e as quantidades. Use **Confirmar migração** para incluir os registros. Repita para outros aparelhos, se necessário. Registros com o mesmo ID, preferências existentes e o saldo já informado na conta têm prioridade. Cancelar a revisão mantém os dados onde estão.

A versão nova mantém as chaves locais anteriores intactas. Em caso de conflito entre edições do mesmo registro, Ajustes oferece uma cópia do que está neste aparelho e a opção de carregar a versão da conta. Alterações pendentes vivem na aba até a sincronização. A conta sincroniza tarefas, finanças, preferências, arquivos de calendário importados e reuniões salvas explicitamente. Guarde os backups em local privado.

## Reuniões e finanças

- **Reuniões.** Após liberar o microfone, você pode gravar, pausar e retomar. O reconhecimento de fala é opcional e o navegador pode processar áudio externamente. Na revisão, edite a transcrição, os participantes e a ata. As tarefas candidatas mostram o trecho de origem e permitem editar o responsável e o prazo. **Salvar reunião na conta** guarda o texto por até 30 dias em todos os aparelhos. Você pode excluir a reunião antes disso. O áudio fica na aba e pode ser baixado. O resumo do piloto inclui contagens locais dos últimos sete dias e é compartilhado por iniciativa do usuário.
- **Finanças.** Informe o saldo e a data, revise um lançamento rápido antes de salvar e veja os pendentes do mês. Receitas, despesas, adiantamentos reembolsáveis e reembolsos são registrados separadamente, em centavos. A projeção usa o saldo informado e os valores pendentes. Atualize o saldo manualmente após pagar ou receber. O orçamento do próximo mês é editável na mesma tela.

## Serviços que exigem configuração ou consentimento

Use o arquivo [.env.example](.env.example) como referência. Guarde `.env`, o banco e a chave de criptografia no servidor. Os tokens OAuth são criptografados no SQLite. Cada conta autoriza, pausa e desconecta as próprias integrações em **Ajustes → Gerenciar integrações**. A solicitação de consentimento passa pelo provedor.

| Serviço | Configuração e autorização |
| --- | --- |
| Login com e-mail real | Configure um serviço SMTP, `SMTP_URL` e um remetente autorizado em `MAIL_FROM`. `ALLOWED_EMAILS` pode restringir o acesso aos participantes do piloto. Use HTTPS para acessar de outros aparelhos. |
| Google Agenda | Ative a Calendar API em um projeto Google Cloud. Crie um cliente OAuth do tipo aplicativo da Web e preencha `GOOGLE_CALENDAR_CLIENT_ID` e `GOOGLE_CALENDAR_CLIENT_SECRET`. Registre o callback `APP_ORIGIN/api/integrations/calendar/callback`, substituindo `APP_ORIGIN` pela origem exata. Autorize a leitura de eventos e a identificação da conta. **Sincronizar Google Agenda** atualiza os eventos do calendário principal, de 30 dias atrás até 180 dias à frente, no horário de Brasília. A importação `.ics` continua disponível. |
| Gmail | Ative a Gmail API e configure `GMAIL_CLIENT_ID` e `GMAIL_CLIENT_SECRET`. Registre `APP_ORIGIN/api/integrations/gmail/callback`. Autorize o escopo `gmail.send` e a identificação da conta. Use projetos OAuth separados se quiser revogar Gmail e Agenda de forma independente. Em Reuniões, revise o remetente, os destinatários, o assunto e o texto antes de aprovar. Se a confirmação de entrega for incerta, confira os itens enviados do Gmail, pois o Lee reserva cada entrega para evitar duplicidade. |
| Notion | Crie uma integração pública OAuth com leitura e inserção de conteúdo. Preencha `NOTION_CLIENT_ID` e `NOTION_CLIENT_SECRET` e registre `APP_ORIGIN/api/integrations/notion/callback`. Compartilhe a fonte de dados com a integração e confirme seu ID em Ajustes. Uma fonte com `Prazo` do tipo data e "Responsável" do tipo texto recebe esses campos, que também aparecem no conteúdo da tarefa com o trecho da transcrição. |
| Conversa com IA | Configure `OPENAI_API_KEY` no servidor e liste os modelos liberados em `OPENAI_MODELS`. Em Conversar, escolha o modelo. A API recebe as mensagens dessa conversa quando você envia uma pergunta. A consulta local continua disponível para tarefas, agenda e finanças. |

Antes de conectar Google ou Notion, gere `INTEGRATION_KEY` com `openssl rand -base64 32` e salve o valor no servidor. Alterar essa chave exige reconectar os serviços. Em projetos Google no modo de teste, cadastre os usuários do piloto na tela de consentimento. Requisitos de verificação e publicação dependem dos escopos e da configuração do projeto Google.

Rascunhos de Gmail vencem em 15 minutos. O servidor limpa seu conteúdo após uma tentativa de envio ou na próxima rotina horária após o vencimento. O histórico técnico de deduplicação mantém apenas os identificadores e o estado da operação. Documentos e e-mails já enviados seguem a retenção dos respectivos provedores.

## Testar

~~~sh
npm test
npx playwright install chromium
npm run test:browser
~~~

Os testes sobem servidores isolados, usam SQLite em memória ou em um arquivo temporário e entregam links para uma caixa SMTP local com endereços `.test`. Os testes verificam login, isolamento, saída após perda de conexão, expiração, migração, sincronização com um rascunho aberto, projeção de R$ 1.597,83, eventos em Brasília, gravação, transcrição, ata e estados das integrações. Use `PLAYWRIGHT_CHROMIUM_EXECUTABLE` para indicar um Chromium já instalado.

O layout de iPhone é testado em emulação no Chromium, inclusive a 320 px. O piloto em um iPhone físico, a entrega de links por SMTP externo e os fluxos ao vivo de Calendar, Gmail, Notion e OpenAI dependem da configuração e autorização acima.

## Atualização 8.1: agenda, captura e atas

- **Hoje** mostra Em aberto (amarelo), Aguardando (roxo) e Concluídas (verde).
- **Nova tarefa** e **Conversar** aceitam ditado pt-BR quando o navegador oferece Web Speech. Ele pode enviar o áudio a seu serviço de reconhecimento. O Lee recebe o texto, deixa revisar e nunca salva a gravação do ditado. Se não houver suporte, use o ditado do teclado ou a digitação.
- **Fotos nas tarefas:** uma por tarefa, com substituição ao selecionar outra. São redimensionadas no navegador e gravadas como JPEG no SQLite da conta, no mesmo volume de `DB_PATH`. São servidas somente a sessões autorizadas na conta da tarefa. Limites: 1,5 MB por JPEG e 30 MB por conta. Fotos substituídas e envios não associados podem ser limpos após 24 horas em um próximo envio. O backup JSON não inclui as fotos; faça backup do volume persistente conforme o procedimento do serviço.
- **Agenda** mostra o mês com marcações dos dias. Clique numa data para ver tarefas e compromissos no horário de Brasília. A importação .ics fica em Ajustes; as permissões de acesso continuam em Integrações.
- **Finanças** diferencia a pagar (vermelho), a receber (verde) e reembolsos (roxo). O orçamento fica recolhido até ser aberto.
- **Reuniões** geram ata com assunto, data, hora, participantes, pauta, decisões e encaminhamentos. Para registrar manualmente, informe data e hora reais; a gravação parte do horário de início. O documento HTML pode ser aberto no navegador e impresso em PDF. A versão de texto continua disponível.

Antes de implantar, faça backup do SQLite e confirme que `DB_PATH` aponta para o volume persistente já existente. Não é necessário alterar comandos ou variáveis do Render. Faça um teste em iPhone real para verificar o suporte ao ditado.
