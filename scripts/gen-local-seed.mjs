// Gera supabase/seed.sql (ignorado pelo git) a partir de um backup JSON do banco
// de produção, para rodar o ambiente local com dados reais.
//
// Uso: node scripts/gen-local-seed.mjs .local-backup/prod-AAAA-MM-DD.json
//
// Os usuários locais recebem uma senha de teste aleatória, gravada em
// .local-backup/LOCAL_CREDENTIALS.txt (também fora do git).
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const [, , backupPath] = process.argv;
if (!backupPath) {
  console.error("Informe o caminho do backup JSON.");
  process.exit(1);
}

const data = JSON.parse(readFileSync(backupPath, "utf8"));
const password = `local-${randomBytes(9).toString("base64url")}`;

const q = (v) => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
};

function insertRows(table, rows) {
  if (!rows || rows.length === 0) return "";
  const cols = Object.keys(rows[0]);
  const values = rows.map((r) => `  (${cols.map((c) => q(r[c])).join(", ")})`).join(",\n");
  return `insert into public.${table} (${cols.join(", ")}) values\n${values};\n\n`;
}

let sql = "-- Gerado por scripts/gen-local-seed.mjs. NÃO versionar (dados reais).\n\n";

for (const u of data.users) {
  sql += `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
  email_change, email_change_token_new)
values ('00000000-0000-0000-0000-000000000000', ${q(u.id)}, 'authenticated', 'authenticated', ${q(u.email)},
  extensions.crypt(${q(password)}, extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
values (gen_random_uuid(), ${q(u.id)}, ${q(u.id)}, jsonb_build_object('sub', ${q(u.id)}, 'email', ${q(u.email)}), 'email', now(), now(), now());\n\n`;
}

// Ordem respeita as FKs. Triggers de usuário desligados para não re-baixar estoque.
sql += "set session_replication_role = replica;\n\n";
sql += insertRows("admins", data.admins);
sql += insertRows("panels", data.panels);
sql += insertRows("customers", data.customers);
sql += insertRows("panel_credit_batches", data.panel_credit_batches);
sql += insertRows("billing_events", data.billing_events);
sql += insertRows("expenses", data.expenses);
sql += insertRows("tv_apps", data.tv_apps);
sql += insertRows("app_settings", data.app_settings);
sql += "set session_replication_role = origin;\n\n-- Converte o livro antigo para o novo modelo (mesma rotina da migration).\nselect public.tvm_backfill_legacy();\n";

writeFileSync("supabase/seed.sql", sql);
writeFileSync(
  ".local-backup/LOCAL_CREDENTIALS.txt",
  `Ambiente LOCAL apenas (http://127.0.0.1:3000)\nSenha de todos os usuários: ${password}\n` +
    data.users.map((u) => `- ${u.email}`).join("\n") +
    "\n",
);
console.log(`seed.sql gerado com ${data.customers.length} clientes e ${data.users.length} usuários.`);
