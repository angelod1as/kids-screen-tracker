# Auditoria de uso: declarado × Family Link

Compara o que o filho **declarou no app** (gasto de horas) com o que ele **usou
de verdade no celular**, medido pelo Family Link. Roda quando quiser, por filho.

O script `scripts/usage-audit.mjs` abre o banco **só para leitura**
(`readonly: true, fileMustExist: true`): não migra, não escreve, não cria o
arquivo. Pode rodar contra o banco de produção sem risco para o saldo.

## Rodar contra a produção

O banco vive em `/data/kids.db` **dentro do container**, e o container já tem
`DATABASE_PATH` e o `better-sqlite3`. O script vai pelo stdin, a partir de um
clone do repositório no servidor:

```sh
docker exec -i kids-screen-tracker \
  node --input-type=module - --kid kid1 --since 2026-10-29 \
  < scripts/usage-audit.mjs
```

Sai a tabela em texto: por dia, o **ganho** e o **declarado** por destino; os
totais por destino; o ganho da janela e o saldo atual. O destino é normalizado
em minúsculas (`Zap` e `ZAP` viram `zap`). Com `--familylink`, sai também a
conferência do card em texto: por app, o total e, quando ele fecha, cada dia com
o que tinha, o que usou e o "usou antes de pedir".

| flag | o quê |
|---|---|
| `--kid <nome>` | `display_name` do filho, sem diferenciar maiúscula. Sem ela, sai um bloco por filho. |
| `--since <YYYY-MM-DD>` | primeiro dia. Padrão: hoje (São Paulo) menos 6 dias. |
| `--familylink <arquivo.json>` | gera o card de comparação (abaixo). Exige `--kid`. |
| `--out <arquivo.html>` | onde gravar o card. Padrão: `usage-card.html`. |

### O card precisa do template, então gere-o com uma cópia do banco

O card lê `scripts/usage-card.template.html` ao lado do script, e pelo stdin
não há "ao lado". Copie o banco para a sua máquina e rode localmente.

**Tudo fora do repositório.** O repositório é público (D45), e o JSON e o card
carregam o nome do filho e o uso real dia a dia. Trabalhe em `~/kst-audit/`; o
`.gitignore` só cobre o nome padrão, `usage-card.html`.

```sh
mkdir -p ~/kst-audit
docker cp kids-screen-tracker:/data/kids.db ~/kst-audit/kids.db
DATABASE_PATH=~/kst-audit/kids.db pnpm usage:audit \
  --kid kid1 --familylink ~/kst-audit/kid1.json --out ~/kst-audit/kid1.html
rm ~/kst-audit/kids.db
```

Abra o `kid1.html` no celular, tire um print e mande no WhatsApp.

## Coletar o uso real no Family Link

1. No app **Family Link** do pai, abra o filho → **Tempo de uso** (Screen time).
2. Para cada dia da janela, abra o gráfico diário e anote os minutos de
   **WhatsApp**, **Instagram** e **Chrome**. Tire print de cada dia: é a prova.
3. Anote o modelo do aparelho (aparece no topo, ex.: `SM-A155M`).
4. Transcreva para o JSON, em **minutos por app por dia**:

```json
{
  "device": "SM-A155M",
  "days": {
    "2026-10-29": { "whatsapp": 172, "instagram": 120, "chrome": 28 },
    "2026-10-30": { "whatsapp": 95, "instagram": 40, "chrome": 0 }
  }
}
```

Os dias do JSON **são a janela do card**: o declarado do card é somado só
nesses dias, independentemente do `--since`. App ausente num dia conta 0.

## As regras do card

Regra do dono (#142), por app:

- **Só dois apps contam:** WhatsApp e Instagram.
- **Chrome é só informativo.** Num dos celulares o próprio app roda dentro do
  Chrome, então o tempo dele mistura uso do app com navegação e não se cobra. O
  card mostra quanto usou, fora do "passou", do número grande e da conferência
  dia a dia.
- **1h por dia de WhatsApp é grátis.** Instagram não tem hora grátis.
- **Primeiro o total.** Permitido da janela = a hora grátis dos dias + o
  declarado. Se usou mais que isso, o app mostra **+Xh**, o quanto passou, e
  acabou: não se olha dia a dia.
- **Se o total fecha, dia a dia, com sobra só para frente.** O que sobra num dia
  vale nos dias seguintes; a sobra de um dia posterior nunca paga um dia
  anterior. Todo dia em que ele usou mais do que tinha acumulado até ali aparece
  em **"usou antes de pedir"**, com dia e minutos, e o dia seguinte começa sem
  sobra. A hora grátis acumula igual.
- **"de ontem" paga o dia anterior.** Um gasto com destino como `Zap de ontem`
  foi combinado com os adultos e conta no dia antes do seu. Por isso o script lê
  também o dia seguinte ao fim da janela; o "de ontem" do primeiro dia paga um
  dia fora dela e não entra.
- O número grande é a soma do que passou no total nos dois apps.
- Cores: só as da D42; "passou" em vermelho é a emenda #131 à D42. "Usou antes
  de pedir" e o Chrome ficam em preto.

## Mapa de destinos

| destino no app | conta como |
|---|---|
| começa com `zap` ou `whats` (`Zap`, `Zap de ontem`, `Whats`, `WhatsApp`) | WhatsApp |
| começa com `insta` (`Insta`, `Instagram`) | Instagram |
| `Tv`, `Xbox`, `PlayStation` | **não entram**: TV e console não estão no Family Link do celular |

Destino novo que deveria contar entra em `APPS`, no topo do script. Lançamento
anulado nunca entra.
