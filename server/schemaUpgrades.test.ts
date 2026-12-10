import { describe, expect, it } from "vitest";
import { applySchemaUpgrades, planSchemaUpgrades, type Queryable } from "./schemaUpgrades";

function fakeDb(
  tables: Record<string, string[]>,
  indexes: Record<string, string[]> = {},
  columnTypes: Record<string, Record<string, string>> = {},
) {
  const executed: string[] = [];
  const connection: Queryable = {
    async query(sql: string) {
      if (sql.includes("information_schema.TABLES")) return [Object.keys(tables).map(name => ({ name: name.toLowerCase() })), []];
      if (sql.includes("information_schema.COLUMNS")) {
        return [
          Object.entries(tables).flatMap(([table, columns]) =>
            columns.map(column => {
              // "schoolId!" = coluna NOT NULL
              const notNull = column.endsWith("!");
              const columnName = column.replace("!", "").toLowerCase();
              return {
                tableName: table.toLowerCase(),
                columnName,
                nullable: notNull ? "NO" : "YES",
                columnType: columnTypes[table.toLowerCase()]?.[columnName]?.toLowerCase() ?? "",
              };
            }),
          ),
          [],
        ];
      }
      if (sql.includes("information_schema.STATISTICS")) {
        return [Object.entries(indexes).flatMap(([table, names]) => names.map(indexName => ({ tableName: table.toLowerCase(), indexName: indexName.toLowerCase() }))), []];
      }
      executed.push(sql);
      return [[], []];
    },
  };
  return { connection, executed };
}

describe("schemaUpgrades", () => {
  it("banco de produção antigo: acrescenta só o que falta, na ordem certa", async () => {
    const { connection, executed } = fakeDb({ schools: ["id", "name", "schoolCode"], inventoryIssues: ["id", "sei", "itemId"] });
    const steps = await applySchemaUpgrades(connection, "prod");
    expect(steps.map(step => step.description)).toEqual([
      "Adicionar coluna schools.siadCode",
      "Criar índice único school_siad_code_unique",
      "Criar tabela historicalInventoryLoads",
      "Criar tabela historicalInventoryItems",
    ]);
    expect(executed).toHaveLength(4);
    expect(executed.every(sql => !/\b(DROP|RENAME|MODIFY)\b/i.test(sql))).toBe(true);
  });

  it("banco já atualizado (nomes em minúsculas, como no Windows): não faz nada", async () => {
    const { connection, executed } = fakeDb(
      {
        schools: ["id", "siadCode"],
        inventoryissues: ["sei", "itemId"],
        historicalinventoryloads: ["id", "schoolId", "siadCode"],
        historicalinventoryitems: ["id"],
      },
      { schools: ["school_siad_code_unique"] },
    );
    expect(await applySchemaUpgrades(connection, "local")).toEqual([]);
    expect(executed).toEqual([]);
  });

  it("histórico já criado com schoolId obrigatório: torna opcional e acrescenta siadCode", async () => {
    const { connection, executed } = fakeDb(
      {
        schools: ["id", "siadCode"],
        inventoryIssues: ["sei", "itemId"],
        historicalInventoryLoads: ["id", "schoolId!"],
        historicalInventoryItems: ["id"],
      },
      { schools: ["school_siad_code_unique"] },
    );
    const steps = await applySchemaUpgrades(connection, "prod");
    expect(steps.map(step => step.description)).toEqual([
      "Permitir carga histórica sem escola (historicalInventoryLoads.schoolId opcional)",
      "Adicionar coluna historicalInventoryLoads.siadCode",
    ]);
    expect(executed[0]).toContain("MODIFY COLUMN `schoolId` int NULL");
  });

  it("pendências sem itemId: cria a coluna e liga as antigas aos bens, sem apagar nada", async () => {
    const { connection, executed } = fakeDb({ schools: ["id", "siadCode"], inventoryIssues: ["id", "sei"] }, { schools: ["school_siad_code_unique"] });
    const steps = await applySchemaUpgrades(connection, "prod");
    expect(steps.map(step => step.description).slice(0, 4)).toEqual([
      "Adicionar coluna inventoryIssues.itemId",
      "Criar índice issue_item_idx",
      "Ligar pendências existentes aos bens pelo número de patrimônio",
      "Ligar pendências existentes aos bens pela descrição",
    ]);
    expect(executed.every(sql => !/(DROP|RENAME|MODIFY|DELETE)/i.test(sql))).toBe(true);
  });

  it("separação pré-inventário/oficial: acrescenta colunas, cria o novo índice antes de remover o antigo", async () => {
    const { connection, executed } = fakeDb(
      {
        schools: ["id", "siadCode"],
        inventoryIssues: ["sei", "itemId"],
        inventoryCycles: ["id", "schoolId", "year"],
        inventoryItems: ["id", "cycleId"],
        historicalInventoryLoads: ["id", "schoolId", "siadCode"],
        historicalInventoryItems: ["id"],
      },
      { schools: ["school_siad_code_unique"], inventoryCycles: ["cycle_school_year_unique"] },
    );
    const steps = await applySchemaUpgrades(connection, "prod");
    expect(steps.map(step => step.description)).toEqual([
      "Adicionar coluna inventoryCycles.type (ciclos existentes = pré-inventário)",
      "Criar índice único cycle_school_year_type_unique",
      "Remover índice único antigo cycle_school_year_unique (substituído pelo que inclui o tipo)",
      "Adicionar coluna inventoryItems.sourceCycleId",
      "Adicionar coluna inventoryItems.sourceItemId",
      "Adicionar coluna inventoryItems.importStatus",
      "Adicionar coluna inventoryItems.confirmedAt",
      "Adicionar coluna inventoryItems.confirmedBy",
      "Criar índice único item_cycle_source_unique (impede importar a mesma origem duas vezes)",
      "Criar índice item_cycle_import_status_idx",
    ]);
    expect(executed[0]).toContain("DEFAULT 'pre_inventory'");
    // o único DROP permitido é o do índice antigo dos ciclos, depois de criado o novo
    const drops = executed.filter(sql => /\bDROP\b/i.test(sql));
    expect(drops).toEqual(["DROP INDEX `cycle_school_year_unique` ON `inventoryCycles`"]);
    expect(executed.indexOf(drops[0])).toBeGreaterThan(executed.findIndex(sql => sql.includes("cycle_school_year_type_unique")));
    expect(executed.every(sql => !/\b(DELETE|RENAME|MODIFY|UPDATE)\b/i.test(sql))).toBe(true);
  });

  it("separação já aplicada: não repete nada", async () => {
    const { connection, executed } = fakeDb(
      {
        schools: ["id", "siadCode"],
        inventoryIssues: ["sei", "itemId"],
        inventoryCycles: ["id", "type"],
        inventoryItems: ["sourceCycleId", "sourceItemId", "importStatus", "confirmedAt", "confirmedBy"],
        historicalInventoryLoads: ["id", "schoolId", "siadCode"],
        historicalInventoryItems: ["id"],
      },
      {
        schools: ["school_siad_code_unique"],
        inventoryCycles: ["cycle_school_year_type_unique"],
        inventoryItems: ["item_cycle_source_unique", "item_cycle_import_status_idx"],
      },
    );
    expect(await applySchemaUpgrades(connection, "prod")).toEqual([]);
    expect(executed).toEqual([]);
  });

  it("dry-run não executa nada", async () => {
    const { connection, executed } = fakeDb({ schools: ["id"], inventoryIssues: ["id"] });
    const steps = await applySchemaUpgrades(connection, "prod", { dryRun: true });
    expect(steps.length).toBeGreaterThan(0);
    expect(executed).toEqual([]);
  });

  it("banco vazio: não mexe (drizzle-kit cria do zero)", async () => {
    const { connection } = fakeDb({});
    expect(await planSchemaUpgrades(connection, "novo")).toEqual([]);
  });

  it("acrescenta consolidated ao enum de documentos sem alterar os valores existentes", async () => {
    const { connection, executed } = fakeDb(
      {
        schools: ["id", "siadCode"],
        inventoryDocuments: ["id", "documentType!"],
        historicalInventoryLoads: ["id", "schoolId", "siadCode"],
        historicalInventoryItems: ["id"],
      },
      { schools: ["school_siad_code_unique"] },
      { inventorydocuments: { documenttype: "enum('opening_minutes','responsibility_term','closing_minutes')" } },
    );

    const steps = await applySchemaUpgrades(connection, "prod");
    expect(steps).toEqual([
      {
        description: "Permitir documentos consolidados em inventoryDocuments.documentType",
        sql: "ALTER TABLE `inventoryDocuments` MODIFY COLUMN `documentType` enum('opening_minutes','responsibility_term','closing_minutes','consolidated') NOT NULL",
      },
    ]);
    expect(executed).toEqual([steps[0].sql]);
  });

  it("enum de documentos já atualizado: não repete a alteração", async () => {
    const { connection, executed } = fakeDb(
      {
        schools: ["id", "siadCode"],
        inventoryDocuments: ["id", "documentType!"],
        historicalInventoryLoads: ["id", "schoolId", "siadCode"],
        historicalInventoryItems: ["id"],
      },
      { schools: ["school_siad_code_unique"] },
      { inventorydocuments: { documenttype: "enum('opening_minutes','responsibility_term','closing_minutes','consolidated')" } },
    );

    expect(await planSchemaUpgrades(connection, "prod")).toEqual([]);
    expect(executed).toEqual([]);
  });
});
