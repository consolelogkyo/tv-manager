# VM do bot de WhatsApp: passo a passo (Google Cloud e2-micro)

Contexto e custos: `docs/whatsapp-bot/03-mvp.md`. Aqui está **só o "como fazer"**.
Criar a conta, aceitar os termos, cadastrar o cartão e parear o número são passos de
vocês. Os comandos abaixo rodam no **Cloud Shell** (o terminal do próprio console do
Google Cloud, ícone `>_` no topo), sem instalar nada no seu computador.

> **Custos que este passo a passo pode gerar:**
> - **somente o IPv4 externo da VM**, cerca de **US$ 0,005/hora (~US$ 3,65/mês)**,
>   cobrado em reais com câmbio e impostos;
> - tudo o mais fica no nível gratuito, **desde que** a região, o tipo de máquina e o
>   tipo de disco sejam exatamente os abaixo.
>
> Os primeiros 90 dias de conta nova costumam vir com crédito de teste, que paga o IP.
> Depois disso, o Google pede para "ativar a conta completa" e o IP passa a ir para o
> cartão.

---

## 1. Conta e trava de custo (uma vez)

1. Criar a conta em <https://console.cloud.google.com>, criar um projeto (ex.:
   `tv-manager-bot`) e vincular a forma de pagamento.
2. **Orçamento com alerta:** Faturamento → Orçamentos e alertas → Criar orçamento.
   - Valor: R$ 25/mês. Alertas em 50%, 90% e 100%, por e-mail para vocês dois.
   - O orçamento **avisa, mas não bloqueia**. Se chegar um alerta, a VM pode ser
     parada no passo 10.
3. No Cloud Shell, selecionar o projeto:
   ```bash
   gcloud config set project tv-manager-bot
   gcloud services enable compute.googleapis.com
   ```

## 2. Criar a VM (configuração do nível gratuito)

```bash
gcloud compute instances create tvm-bot \
  --zone=us-east1-b \
  --machine-type=e2-micro \
  --image-family=debian-12 --image-project=debian-cloud \
  --boot-disk-size=30GB --boot-disk-type=pd-standard \
  --tags=tvm-bot
```

Não troque nada destes valores:
- `e2-micro` e uma região dos EUA (`us-east1`, `us-central1` ou `us-west1`) são o que é
  gratuito;
- `pd-standard` é o disco gratuito. O padrão do console é "Balanced", que é **cobrado**;
- 30 GB é o limite gratuito.

## 3. Firewall: só HTTPS aberto; SSH só pelo Google

```bash
# Web (Caddy/HTTPS)
gcloud compute firewall-rules create tvm-bot-web --allow=tcp:80,tcp:443 --target-tags=tvm-bot
# SSH só pelo túnel do Google (IAP), não pela internet
gcloud compute firewall-rules create tvm-bot-ssh-iap --allow=tcp:22 --source-ranges=35.235.240.0/20 --target-tags=tvm-bot
gcloud compute firewall-rules delete default-allow-ssh --quiet   # fecha a porta 22 para o mundo
```

## 4. Endereço com HTTPS (DuckDNS, grátis)

1. Entrar em <https://www.duckdns.org> e criar um subdomínio (ex.:
   `tvm-bot-xyz.duckdns.org`). Anotar o **token** da conta.
2. Entrar na VM (todos os passos seguintes rodam **dentro** dela):
   ```bash
   gcloud compute ssh tvm-bot --zone=us-east1-b --tunnel-through-iap
   ```
3. Atualizar o DuckDNS com o IP da VM a cada 5 minutos. O IP muda se a VM for parada e
   ligada de novo.
   ```bash
   mkdir -p ~/duckdns && cd ~/duckdns
   read -p "Subdomínio (sem .duckdns.org): " SUB; read -s -p "Token DuckDNS: " TOKEN; echo
   echo "url=\"https://www.duckdns.org/update?domains=$SUB&token=$TOKEN&ip=\"" > duck.conf && chmod 600 duck.conf
   (crontab -l 2>/dev/null; echo "*/5 * * * * curl -s -K $HOME/duckdns/duck.conf -o $HOME/duckdns/duck.log") | crontab -
   curl -s -K duck.conf; echo   # deve imprimir OK
   ```

## 5. Docker, swap e os contêineres

```bash
# 2 GB de swap (a VM tem só 1 GB de RAM)
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
# Atualizações de segurança automáticas + Docker
sudo apt-get update && sudo apt-get install -y unattended-upgrades git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker

# Arquivos (o repositório é público e não tem segredos)
git clone --depth 1 https://github.com/consolelogkyo/tv-manager.git ~/tv-manager
cd ~/tv-manager/infra/whatsapp
cp .env.example .env && chmod 600 .env
openssl rand -hex 32   # rode 2x: um valor para POSTGRES_PASSWORD, outro para AUTHENTICATION_API_KEY
nano .env              # preencha DOMAIN, SERVER_URL, POSTGRES_PASSWORD (também dentro de DATABASE_CONNECTION_URI) e AUTHENTICATION_API_KEY
docker compose up -d
docker compose ps      # os 4 serviços "running"
curl -s https://SEU-SUBDOMINIO.duckdns.org/ | head -c 200   # a Evolution responde por HTTPS
```

## 6. Criar a instância (o "aparelho" do bot)

Ainda dentro da VM. O token da instância é gerado aqui e depois vai para a Vercel.

```bash
cd ~/tv-manager/infra/whatsapp
# Não use ". ./.env": o valor "TV Manager (bot)" quebra o bash. Leia só a chave:
AUTHENTICATION_API_KEY=$(grep ^AUTHENTICATION_API_KEY= .env | cut -d= -f2-)
INSTANCE_TOKEN=$(openssl rand -hex 32); echo "Guarde para a Vercel: $INSTANCE_TOKEN"
curl -s -X POST http://localhost:8080/instance/create \
  -H "apikey: $AUTHENTICATION_API_KEY" -H "Content-Type: application/json" \
  -d "{\"instanceName\":\"tv-manager\",\"integration\":\"WHATSAPP-BAILEYS\",\"token\":\"$INSTANCE_TOKEN\",\"qrcode\":false,
       \"rejectCall\":false,\"groupsIgnore\":true,\"alwaysOnline\":false,\"readMessages\":false,\"readStatus\":false,\"syncFullHistory\":false}"
```

O que cada configuração faz (o número é o de atendimento, então nada pode
atrapalhar o celular):

| Configuração | Efeito |
|---|---|
| `alwaysOnline:false` | O bot não aparece "online", e as notificações continuam no celular |
| `readMessages:false` | Não marca conversas como lidas |
| `readStatus:false` | Não visualiza status |
| `rejectCall:false` | Não recusa ligações |
| `syncFullHistory:false` | Não baixa o histórico |
| `groupsIgnore:true` | Ignora mensagens recebidas em grupos. O envio ao grupo continua funcionando. |

## 7. Parear o número de atendimento (o sócio 2, com o celular do chip)

**Opção A, código de 8 letras (funciona à distância):**
```bash
curl -s "http://localhost:8080/instance/connect/tv-manager?number=55DDNUMERODOCHIP" -H "apikey: $AUTHENTICATION_API_KEY"
```
A resposta traz `pairingCode`. No celular: WhatsApp → **Dispositivos conectados** →
**Conectar dispositivo** → **Conectar com número de telefone** → digitar o código. O
código vale poucos minutos.

**Opção B, QR code (juntos):** no seu computador, abra um túnel e use o painel:
```bash
gcloud compute ssh tvm-bot --zone=us-east1-b --tunnel-through-iap -- -L 8080:localhost:8080
```
Abra <http://localhost:8080/manager>, entre com a `AUTHENTICATION_API_KEY`, abra a
instância `tv-manager` e escaneie o QR pelo celular, em Dispositivos conectados →
Conectar dispositivo.

**Conferir:**
```bash
curl -s http://localhost:8080/instance/connectionState/tv-manager -H "apikey: $INSTANCE_TOKEN"
```
O esperado é `"state":"open"`. No celular, o aparelho aparece como **"TV Manager (bot)"**.

## 8. Variáveis na Vercel

Na Vercel: Project → Settings → Environment Variables. Marque **apenas
"Production"**, porque no Preview o bot fica sempre em simulação.

| Nome | Valor |
|---|---|
| `EVOLUTION_API_URL` | `https://SEU-SUBDOMINIO.duckdns.org` |
| `EVOLUTION_INSTANCE` | `tv-manager` |
| `EVOLUTION_API_KEY` | o `INSTANCE_TOKEN` do passo 6 (**não** a chave global) |
| `CRON_SECRET` | `openssl rand -hex 32` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API keys → service_role / secret |
| `BOT_APP_URL` | endereço do app: link no fim do aviso e base do webhook dos comandos |
| `WHATSAPP_WEBHOOK_SECRET` | `openssl rand -hex 32` (só para os comandos no grupo, ver `docs/whatsapp-bot/04-comandos.md`) |
| `BOT_TICK_SECRET` | `openssl rand -hex 32` (agendador: lembretes, aviso de painel, atendimento; ver o passo 9.1) |

Depois de salvar, faça um **Redeploy** da produção para as variáveis valerem.

## 9. Grupo e primeiro envio

1. Criar no WhatsApp um grupo com os 2 sócios **e o número de atendimento**.
2. No app, abrir a tela **Bot** e seguir esta ordem:
   1. **Verificar** (deve mostrar "Conectado");
   2. **Buscar grupos do número** e escolher o grupo;
   3. **Salvar**;
   4. **Mensagem de teste**;
   5. marcar **"Ligar o aviso diário automático"** → **Salvar**.
3. A partir daí, o aviso sai todo dia entre 9h e 10h. O histórico fica na própria tela.

### 9.1 Agendador (lembretes, aviso de painel, mensagens de clientes)

A Vercel grátis só roda cron uma vez por dia. Para os lembretes saírem aos
poucos e o atendimento lembrar de quem está esperando, a VM chama o app a cada
2 minutos (ver `docs/whatsapp-bot/05-atendimento.md`). O segredo é o mesmo
`BOT_TICK_SECRET` da Vercel; ele fica num arquivo com permissão 600 e nunca
aparece na tela nem no histórico do terminal:

```bash
cd ~/tvm
# Cole o valor do BOT_TICK_SECRET quando o read pedir (nada aparece na tela).
read -rs TICK && printf '%s' "$TICK" > .tick_secret && unset TICK && chmod 600 .tick_secret
wc -c < .tick_secret   # deve mostrar 64

cat > tick.sh <<'SH'
#!/bin/sh
curl -fsS -m 55 -o /dev/null -X POST \
  -H "x-tvm-tick-secret: $(cat "$HOME/tvm/.tick_secret")" \
  https://SEU-APP.vercel.app/api/bot/tick
SH
chmod 700 tick.sh
./tick.sh && echo OK          # deve imprimir OK (401 = segredo diferente da Vercel)
( crontab -l 2>/dev/null | grep -v tvm/tick.sh; echo '*/2 * * * * $HOME/tvm/tick.sh' ) | crontab -
```

Na tela **Bot**, o card **Agendador** passa a mostrar "Agendador ok" com o
horário da última chamada.

## 10. Desligar, parar, apagar

| Quero… | Como | Custo depois |
|---|---|---|
| Parar o aviso | Tela Bot → desmarcar "Ligar o aviso" → Salvar | igual |
| Desconectar o número na hora | Celular → Dispositivos conectados → "TV Manager (bot)" → Desconectar | igual |
| Parar a VM (zera o custo do IP) | `gcloud compute instances stop tvm-bot --zone=us-east1-b` | **US$ 0** (o disco standard de 30 GB é grátis) |
| Ligar de novo | `gcloud compute instances start tvm-bot --zone=us-east1-b` (o DuckDNS atualiza o IP sozinho) | volta o IP |
| Apagar tudo | `gcloud compute instances delete tvm-bot --zone=us-east1-b` | **US$ 0** |

## 11. Manutenção

- **Conferir a fatura** depois da primeira semana: Faturamento → Relatórios,
  agrupado por SKU.
  - Esperado: só a linha de **IP externo** com valor. VM e disco aparecem com crédito
    do nível gratuito.
  - Qualquer outra linha com valor é sinal de erro de configuração: falem comigo.
- **Atualizar a Evolution:** só de propósito. Troque a versão fixa
  (`evoapicloud/evolution-api:v2.x.y`) no `docker-compose.yml` e rode
  `git pull && docker compose pull && docker compose up -d`.
- **Licença:** a Evolution API é Apache 2.0 com condições extras. Uma delas pede o
  aviso de uso no sistema, que já está no rodapé da tela Bot.
