/**
 * Ajustes de banco compatíveis com versões anteriores. São aplicados automaticamente quando o servidor inicia,
 * para que um deploy nunca rode código novo sobre um banco antigo.
 *
 * Também podem ser rodados à mão (com prévia):
 *   pnpm tsx scripts/migrateHistoricalInventory.ts --dry-run
 *
 * Regras para acrescentar um passo aqui:
 *   - só CREATE TABLE IF NOT EXISTS / ADD COLUMN NULL / CREATE INDEX /
 *     tornar uma coluna opcional (NOT NULL -> NULL) / acrescentar valores a ENUMs;
 *   - nunca apagar, renomear ou mudar tipo de nada (única exceção documentada
 *     abaixo: troca do índice único dos ciclos);
 *   - o código antigo tem que continuar funcionando depois do passo.
 *
 * Nomes de tabela são comparados em minúsculas (MySQL no Windows).
 */
import mysql from "mysql2/promise";

export type SchemaStep = { description: string; sql: string };

/** O mínimo de uma conexão mysql2 usado aqui (facilita testar). */
export type Queryable = { query: (sql: string, params?: unknown[]) => Promise<unknown> };

const CREATE_HISTORICAL_LOADS = `CREATE TABLE IF NOT EXISTS \`historicalInventoryLoads\` (
  \`id\` int AUTO_INCREMENT NOT NULL,
  \`schoolId\` int NULL,
  \`siadCode\` varchar(20) NULL,
  \`year\` int NOT NULL,
  \`sourceFileName\` varchar(255) NULL,
  \`description\` varchar(255) NULL,
  \`importedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  INDEX \`historical_load_school_idx\` (\`schoolId\`),
  INDEX \`historical_load_school_year_idx\` (\`schoolId\`, \`year\`)
)`;

const CREATE_HISTORICAL_ITEMS = `CREATE TABLE IF NOT EXISTS \`historicalInventoryItems\` (
  \`id\` int AUTO_INCREMENT NOT NULL,
  \`loadId\` int NOT NULL,
  \`propertyNumber\` varchar(80) NOT NULL,
  \`description\` text NULL,
  \`materialCode\` varchar(80) NULL,
  \`itemCode\` varchar(80) NULL,
  \`conservationState\` varchar(80) NULL,
  \`quantity\` int NULL,
  \`unitValue\` decimal(14,2) NULL,
  \`totalValue\` decimal(14,2) NULL,
  \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  INDEX \`historical_item_load_idx\` (\`loadId\`),
  INDEX \`historical_item_property_idx\` (\`propertyNumber\`),
  UNIQUE INDEX \`historical_item_load_property_unique\` (\`loadId\`, \`propertyNumber\`)
)`;

type Row = Record<string, unknown>;

async function rows(connection: Queryable, sql: string, params: unknown[]) {
  const result = (await connection.query(sql, params)) as [Row[], unknown];
  return result[0];
}

/** Lista o que falta no banco, sem alterar nada. */
export async function planSchemaUpgrades(connection: Queryable, database: string): Promise<SchemaStep[]> {
  const tables = new Set(
    (await rows(connection, "SELECT LOWER(TABLE_NAME) AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?", [database])).map(row =>
      String(row.name),
    ),
  );
  const columnRows = await rows(
    connection,
    "SELECT LOWER(TABLE_NAME) AS tableName, LOWER(COLUMN_NAME) AS columnName, IS_NULLABLE AS nullable, LOWER(COLUMN_TYPE) AS columnType FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?",
    [database],
  );
  const columns = new Set(columnRows.map(row => `${row.tableName}.${row.columnName}`));
  const notNullColumns = new Set(columnRows.filter(row => row.nullable === "NO").map(row => `${row.tableName}.${row.columnName}`));
  const columnTypes = new Map(columnRows.map(row => [`${row.tableName}.${row.columnName}`, String(row.columnType ?? "")]));
  const indexes = new Set(
    (
      await rows(
        connection,
        "SELECT LOWER(TABLE_NAME) AS tableName, LOWER(INDEX_NAME) AS indexName FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ?",
        [database],
      )
    ).map(row => `${row.tableName}.${row.indexName}`),
  );

  // Banco vazio ou de outro sistema: não mexer (drizzle-kit cria tudo do zero).
  if (!tables.has("schools")) return [];

  const steps: SchemaStep[] = [];
  if (!columns.has("schools.siadcode")) {
    steps.push({ description: "Adicionar coluna schools.siadCode", sql: "ALTER TABLE `schools` ADD COLUMN `siadCode` varchar(20) NULL" });
  }
  if (!indexes.has("schools.school_siad_code_unique")) {
    steps.push({ description: "Criar índice único school_siad_code_unique", sql: "CREATE UNIQUE INDEX `school_siad_code_unique` ON `schools` (`siadCode`)" });
  }
  if (tables.has("inventoryissues") && !columns.has("inventoryissues.sei")) {
    steps.push({ description: "Adicionar coluna inventoryIssues.sei", sql: "ALTER TABLE `inventoryIssues` ADD COLUMN `sei` varchar(120) NULL" });
  }
  if (tables.has("inventoryissues") && !columns.has("inventoryissues.itemid")) {
    steps.push({ description: "Adicionar coluna inventoryIssues.itemId", sql: "ALTER TABLE `inventoryIssues` ADD COLUMN `itemId` int NULL" });
    steps.push({ description: "Criar índice issue_item_idx", sql: "CREATE INDEX `issue_item_idx` ON `inventoryIssues` (`itemId`)" });
    // Liga as pendências antigas ao bem quando só há um candidato (pelo número de patrimônio e, depois, pela descrição).
    steps.push({
      description: "Ligar pendências existentes aos bens pelo número de patrimônio",
      sql: "UPDATE `inventoryIssues` i JOIN (SELECT `cycleId`, `propertyNumber`, MIN(`id`) AS itemId FROM `inventoryItems` GROUP BY `cycleId`, `propertyNumber` HAVING COUNT(*) = 1) m ON m.`cycleId` = i.`cycleId` AND m.`propertyNumber` = i.`propertyNumber` SET i.`itemId` = m.itemId WHERE i.`itemId` IS NULL",
    });
    steps.push({
      description: "Ligar pendências existentes aos bens pela descrição",
      sql: "UPDATE `inventoryIssues` i JOIN (SELECT `cycleId`, `description`, MIN(`id`) AS itemId FROM `inventoryItems` GROUP BY `cycleId`, `description` HAVING COUNT(*) = 1) m ON m.`cycleId` = i.`cycleId` AND (i.`description` = m.`description` OR i.`description` = CONCAT('Bem sem número de patrimônio: ', m.`description`)) SET i.`itemId` = m.itemId WHERE i.`itemId` IS NULL",
    });
  }
  // Separação pré-inventário / inventário oficial. Única exceção à regra de
  // "nunca apagar": o índice único antigo (escola, ano) é trocado por (escola,
  // ano, tipo), e só é removido depois que o novo existe. Os ciclos já
  // existentes ficam como pré-inventário pelo valor padrão da coluna.
  if (tables.has("inventorycycles")) {
    if (!columns.has("inventorycycles.type")) {
      steps.push({
        description: "Adicionar coluna inventoryCycles.type (ciclos existentes = pré-inventário)",
        sql: "ALTER TABLE `inventoryCycles` ADD COLUMN `type` enum('pre_inventory','official') NOT NULL DEFAULT 'pre_inventory'",
      });
    }
    if (!indexes.has("inventorycycles.cycle_school_year_type_unique")) {
      steps.push({
        description: "Criar índice único cycle_school_year_type_unique",
        sql: "CREATE UNIQUE INDEX `cycle_school_year_type_unique` ON `inventoryCycles` (`schoolId`, `year`, `type`)",
      });
    }
    if (indexes.has("inventorycycles.cycle_school_year_unique")) {
      steps.push({
        description: "Remover índice único antigo cycle_school_year_unique (substituído pelo que inclui o tipo)",
        sql: "DROP INDEX `cycle_school_year_unique` ON `inventoryCycles`",
      });
    }
  }
  if (tables.has("inventoryitems")) {
    const itemColumns: [string, string][] = [
      ["sourcecycleid", "`sourceCycleId` int NULL"],
      ["sourceitemid", "`sourceItemId` int NULL"],
      ["importstatus", "`importStatus` enum('pending_confirmation','confirmed') NULL"],
      ["confirmedat", "`confirmedAt` timestamp NULL"],
      ["confirmedby", "`confirmedBy` int NULL"],
    ];
    for (const [name, definition] of itemColumns) {
      if (!columns.has(`inventoryitems.${name}`)) {
        steps.push({ description: `Adicionar coluna inventoryItems.${definition.split("`")[1]}`, sql: `ALTER TABLE \`inventoryItems\` ADD COLUMN ${definition}` });
      }
    }
    if (!indexes.has("inventoryitems.item_cycle_source_unique")) {
      steps.push({
        description: "Criar índice único item_cycle_source_unique (impede importar a mesma origem duas vezes)",
        sql: "CREATE UNIQUE INDEX `item_cycle_source_unique` ON `inventoryItems` (`cycleId`, `sourceItemId`)",
      });
    }
    if (!indexes.has("inventoryitems.item_cycle_import_status_idx")) {
      steps.push({
        description: "Criar índice item_cycle_import_status_idx",
        sql: "CREATE INDEX `item_cycle_import_status_idx` ON `inventoryItems` (`cycleId`, `importStatus`)",
      });
    }
  }
  if (
    tables.has("inventorydocuments") &&
    columnTypes.get("inventorydocuments.documenttype") === "enum('opening_minutes','responsibility_term','closing_minutes')"
  ) {
    steps.push({
      description: "Permitir documentos consolidados em inventoryDocuments.documentType",
      sql: "ALTER TABLE `inventoryDocuments` MODIFY COLUMN `documentType` enum('opening_minutes','responsibility_term','closing_minutes','consolidated') NOT NULL",
    });
  }
  if (!tables.has("historicalinventoryloads")) {
    steps.push({ description: "Criar tabela historicalInventoryLoads", sql: CREATE_HISTORICAL_LOADS });
  } else {
    // Carga sem escola vinculada (a busca é pelo número patrimonial).
    if (notNullColumns.has("historicalinventoryloads.schoolid")) {
      steps.push({
        description: "Permitir carga histórica sem escola (historicalInventoryLoads.schoolId opcional)",
        sql: "ALTER TABLE `historicalInventoryLoads` MODIFY COLUMN `schoolId` int NULL",
      });
    }
    if (!columns.has("historicalinventoryloads.siadcode")) {
      steps.push({
        description: "Adicionar coluna historicalInventoryLoads.siadCode",
        sql: "ALTER TABLE `historicalInventoryLoads` ADD COLUMN `siadCode` varchar(20) NULL AFTER `schoolId`",
      });
    }
  }
  if (!tables.has("historicalinventoryitems")) {
    steps.push({ description: "Criar tabela historicalInventoryItems", sql: CREATE_HISTORICAL_ITEMS });
  }
  return steps;
}

export async function applySchemaUpgrades(
  connection: Queryable,
  database: string,
  options: { dryRun?: boolean; log?: (message: string) => void } = {},
) {
  const log = options.log ?? (() => undefined);
  const steps = await planSchemaUpgrades(connection, database);
  for (const step of steps) {
    if (options.dryRun) {
      log(`• ${step.description}`);
      continue;
    }
    await connection.query(step.sql);
    log(`✔ ${step.description}`);
  }
  return steps;
}

/** Opções de conexão a partir do DATABASE_URL (local sem SSL, Aiven com SSL). */
export function connectionOptionsFromUrl(databaseUrl: string) {
  const url = new URL(databaseUrl);
  const isLocal = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ""),
    ...(isLocal ? {} : { ssl: { rejectUnauthorized: false } }),
  };
}

/**
 * Chamado na inicialização do servidor. Nunca derruba o servidor: se algo
 * falhar, registra o erro no log e segue.
 */
export async function runSchemaUpgradesOnStartup() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return;
  let connection: mysql.Connection | null = null;
  try {
    const options = connectionOptionsFromUrl(databaseUrl);
    connection = await mysql.createConnection({ ...options, connectTimeout: 10_000 });
    const steps = await applySchemaUpgrades(connection, options.database, { log: message => console.log(`[Schema] ${message}`) });
    if (!steps.length) console.log("[Schema] Banco já atualizado.");
  } catch (error) {
    console.error("[Schema] Falha ao atualizar a estrutura do banco:", error instanceof Error ? error.message : error);
  } finally {
    await connection?.end().catch(() => undefined);
  }
}
