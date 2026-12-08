import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/types/database";
import {
  resolveTargetDemoEstablishment,
  seedDemoEstablishmentData,
  TARGET_DEMO_ACCOUNT_EMAIL
} from "./seedDemoAccountLib";

function readLocalEnvFile(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) {
    return {};
  }

  const raw = fs.readFileSync(envPath, "utf8");
  const parsed: Record<string, string> = {};
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const eqIndex = line.indexOf("=");
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, "");
    parsed[key] = val;
  }
  return parsed;
}

async function main() {
  const fileEnv = readLocalEnvFile();
  const supabaseUrl =
    process.env.SUPABASE_URL?.trim() ||
    process.env.VITE_SUPABASE_URL?.trim() ||
    fileEnv.SUPABASE_URL ||
    fileEnv.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl) {
    console.error("Erro: defina SUPABASE_URL (ou VITE_SUPABASE_URL no .env.local).");
    process.exit(1);
  }

  if (!serviceRoleKey) {
    console.error(
      "Erro: defina SUPABASE_SERVICE_ROLE_KEY no ambiente antes de executar este script administrativo.\n" +
        "Exemplo: SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/seed-demo-account.ts\n" +
        "Como alternativa sem chave no terminal, execute o arquivo supabase/seed_demo_account.sql no Supabase SQL Editor."
    );
    process.exit(1);
  }

  const adminClient = createClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });

  const targetRes = await resolveTargetDemoEstablishment(adminClient, TARGET_DEMO_ACCOUNT_EMAIL);
  if (!targetRes.data) {
    console.error(targetRes.error ?? "Não foi possível resolver a conta de demonstração.");
    process.exit(1);
  }

  console.log(
    `Conta localizada: ${targetRes.data.email} (user_id: ${targetRes.data.userId}) -> Estabelecimento "${targetRes.data.establishmentName}" (${targetRes.data.establishmentId})`
  );

  const summary = await seedDemoEstablishmentData(
    adminClient,
    targetRes.data.establishmentId,
    targetRes.data.userId
  );

  console.log("Resumo do preenchimento idempotente:");
  console.log(`- Clientes: +${summary.customersCreated} criados (${summary.customersSkipped} já existentes)`);
  console.log(`- Produtos/Estoque: +${summary.productsCreated} criados (${summary.productsSkipped} já existentes)`);
  console.log(`- Pedidos: +${summary.ordersCreated} criados (${summary.ordersSkipped} já existentes)`);
  console.log(`- Pagamentos: +${summary.paymentsCreated} criados (${summary.paymentsSkipped} já existentes)`);
  console.log(`- Despesas: +${summary.expensesCreated} criadas (${summary.expensesSkipped} já existentes)`);

  if (summary.warnings.length > 0) {
    console.warn("Avisos encontrados:");
    for (const warning of summary.warnings) {
      console.warn(`  * ${warning}`);
    }
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error("Falha inesperada ao popular conta de demonstração:", err);
  process.exit(1);
});
