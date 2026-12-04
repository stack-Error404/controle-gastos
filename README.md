# Livro Caixa — V4.3.0

Aplicativo web/PWA de controle financeiro pessoal.

## Recursos
- proventos e despesas;
- saldo mensal;
- orçamento mensal;
- calendário;
- categorias personalizáveis;
- edição e exclusão de lançamentos;
- selo visual de status **PAGO** / **A PAGAR**;
- gestos de arrastar para o lado estilo Gmail (Swipe para Editar ou Excluir);
- seletor de temas minimalistas futuristas (6 temas completos);
- seleção múltipla para exclusão em lote no livro de lançamentos;
- pesquisa e filtros avançados (incluindo filtro por situação pago/pendente);
- comparativo mensal;
- gráficos e estatísticas;
- backup JSON completo;
- importação/restauração de backup;
- exportação CSV compatível com Excel;
- relatório mensal para impressão/salvamento em PDF;
- compartilhamento do link;
- funcionamento offline após o primeiro carregamento;
- cartões de crédito ilimitados, com fechamento, vencimento e limite opcional;
- lançamentos futuros em qualquer mês;
- lançamentos fixos com repetição mensal e cancelamento da recorrência;
- leitura OCR de comprovantes e notas fiscais com preenchimento automático;
- captura direta pela câmera ou envio de fotos/PDF da memória do aparelho (PNG, JPEG, PDF);
- compatibilidade com os dados das versões anteriores;
- sincronização opcional entre celular e PC com conta por e-mail e senha (Supabase).

## Armazenamento
Os dados ficam no `localStorage` do navegador de cada usuário. O GitHub hospeda apenas os arquivos do aplicativo. A sincronização com a nuvem é **opcional**: sem conta, o app continua 100% local e offline.

## Sincronização opcional (Supabase)

A versão publicada em <https://stack-error404.github.io/controle-gastos/> já está pré-configurada com um projeto Supabase. Nesse caso, o usuário só precisa abrir **Ajustes → Nuvem** e criar a conta ou entrar. Os passos abaixo servem para quem for clonar o repositório e usar um projeto próprio.

1. Crie um projeto gratuito em <https://supabase.com>.
2. No **SQL Editor**, execute o conteúdo de `supabase/schema.sql`.
3. Em **Authentication → Sign In / Providers → Email**, desative o cadastro público depois de criar sua conta.
4. Em **Authentication → URL Configuration**, informe a URL publicada do app (GitHub Pages).
5. Preencha `js/cloud-config.js` com a **URL do projeto** e a chave **anon public** (Project Settings → API Keys → Legacy API Keys). Também é possível configurar direto em **Ajustes → Nuvem**.

A chave `anon public` é pública por design. Nunca coloque a chave `service_role` no frontend. As regras de Row Level Security do arquivo `supabase/schema.sql` garantem que cada usuário acesse apenas o próprio estado.

A sincronização é **local-first**: o aparelho salva tudo localmente primeiro, envia as alterações quando há conexão e usa versionamento otimista. Se dois aparelhos alterarem os dados antes de sincronizar, o app mostra um aviso para escolher qual versão manter — nenhuma alteração é descartada em silêncio.

## GitHub Pages
Envie o conteúdo desta pasta para a raiz do repositório e mantenha o GitHub Pages publicado pela branch `main` em `/ (root)`. A página institucional fica em `/docs/`; o aplicativo fica na raiz.

Página institucional: <https://stack-error404.github.io/controle-gastos/docs/>
Aplicativo: <https://stack-error404.github.io/controle-gastos/>

## Atualização
O service worker usa um cache versionado (`livro-caixa-v4.3.0-r1`). Ao publicar uma atualização futura, incremente o sufixo `-rN` em `service-worker.js` e envie os arquivos para a branch `main`. Ao abrir o aplicativo, ele consulta automaticamente o service worker publicado; se houver uma versão nova, ativa o cache novo, remove o antigo e recarrega a tela. O app informa a verificação e confirma quando foi atualizado. O app continua funcionando offline com a última versão armazenada quando não houver conexão.

## Novidades 4.3.0
- **sincronização opcional entre aparelhos** com Supabase (Postgres + autenticação);
- login por **e-mail e senha**, com criação de conta direto no app;
- estratégia **local-first**: o app continua offline e sem conta;
- envio automático das alterações, download de versões novas e versionamento otimista;
- aviso de conflito quando dois aparelhos alteram os dados antes de sincronizar;
- botões manuais para sincronizar, enviar este aparelho ou baixar da nuvem;
- backup JSON, CSV, PDF, OCR e demais recursos locais preservados;
- esquema do banco e políticas de segurança em `supabase/schema.sql`;
- rodapé, página institucional e versão atualizados para `4.3.0`.

## Novidades 4.2.0
- nova identidade visual minimalista e futurista, sem fundo de papel ou textura;
- tipografia técnica com **Space Grotesk** e **JetBrains Mono**;
- **6 temas** por tokens de cor: *Void · Lima*, *Midnight · Índigo*, *Abyss · Ciano*, *Graphite · Mono*, *Paper · Azul* e *Bone · Âmbar*;
- cartões de resumo, listas, calendário, gráficos, filtros e modais redesenhados;
- migração automática de quem já usava os temas antigos (a preferência é preservada em um tema equivalente);
- rodapé, manifesto, página institucional e versão atualizados para `4.2.0`;

## Novidades 4.1.0
- novo tema **NEON**, com fundo escuro, ciano elétrico, verde-limão e magenta;
- feedback visual durante a verificação e atualização do aplicativo;
- versão exibida no app e nos backups centralizada em `4.1.0`;
- **Selo "PAGO" e "A PAGAR"**: identificação visual com toque direto para alternar a liquidação de qualquer conta;
- **Filtro por Situação**: novo filtro no Livro de Lançamentos para listar apenas contas pagas ou pendentes a pagar;
- **Gestos de Swipe (estilo Gmail)**: arraste qualquer lançamento para a direita para **Editar** ou para a esquerda para **Apagar** rapidamente;
- **7 Paletas de Cores Personalizadas**:
  - *Clássico (Pergaminho)*: tema tradicional de livro caixa com papel antigo e detalhes em couro e verde;
  - *Clássico Noturno*: versão escura do livro clássico com dourado e tons escuros;
  - *Branco & Vermelho*: estilo minimalista com fundo branco, letras pretas e botões/ações em vermelho carmim;
  - *Preto & Carmim*: fundo escuro elegante com destaques e ações em vermelho;
  - *Branco & Rosé*: fundo claro com toques sofisticados de rosa e ações em preto;
  - *Preto & Magenta*: fundo escuro moderno com detalhes em rosa e destaques vibrantes;
  - *NEON*: fundo escuro futurista com ciano elétrico, verde-limão e magenta;
- **Acesso Rápido às Paletas**: botão 🎨 no topo do aplicativo e nas configurações para troca instantânea de tema.
- **Leitura OCR e extração automática**: leitura de comprovantes de pagamento e notas fiscais com preenchimento inteligente de valor, data, descrição/beneficiário, categoria e forma de pagamento;
- **Envio da memória do aparelho**: novo botão para enviar comprovantes em imagem (PNG, JPG, JPEG, WEBP) ou documentos em PDF (faturas, Pix e boletos bancários) direto da galeria e arquivos;
- **Captura rápida via Câmera**: botão dedicado na tela inicial e no formulário para fotografar notas físicas e carimbar lançamentos;
- **Suporte nativo a PDF**: extração direta de texto via PDF.js e OCR com Tesseract.js v5;

## Novidades 3.3.1
- nomenclatura **Proventos**, incluindo proventos fixos mensais;
- formas de pagamento: dinheiro, Pix, débito, crédito e criptomoeda;
- controle de tamanho das letras salvo no aparelho;
- área de avisos fixada com instruções de instalação para iOS e Android;
- formas de pagamento incluídas em filtros visuais, relatório, CSV e backup;

## Novidades 3.1.0
- nova área **Planejar**;
- cadastro, edição e exclusão de quantos cartões forem necessários;
- associação opcional de lançamentos a um cartão;
- agenda de lançamentos futuros;
- criação e cancelamento de lançamentos fixos mensais;
- backup e CSV atualizados para incluir os novos dados;


## Correção 3.0.2
- compartilhamento usa o endereço oficial do GitHub Pages;
- link é incluído também no texto compartilhado;
- fallback copia o endereço quando o compartilhamento nativo não estiver disponível.

## Correção 3.0.3
- corrigido registro dos eventos dos botões de Backup, Importação, CSV, PDF, Compartilhamento e Atualização;
- corrigido status do PWA que permanecia em "Verificando…";
- mantido o compartilhamento pelo endereço oficial do GitHub Pages.
