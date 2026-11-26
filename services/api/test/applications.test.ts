import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const tempDirectory = fs.mkdtempSync(
  path.join(process.env.TEMP ?? os.tmpdir(), "ai-devops-applications-"),
);
process.env.DATABASE_PATH = path.join(tempDirectory, "test.db");
process.env.DEMO_MODE = "false";
process.env.JWT_SECRET = "test-secret";
process.env.ADMIN_PASSWORD = "test-password";

const { createApplication, findReusableApplication, updateApplication } =
  await import("../src/apps.js");
const { createRepository, db } = await import("../src/db.js");

after(() => {
  db.close();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
});

function makeRepository(name: string) {
  const repository = createRepository({
    name,
    provider: "gitee",
    url: `https://gitee.com/example/${name}.git`,
    branch: "main",
    serverId: null,
    token: "",
  });
  assert.ok(repository);
  return repository;
}

function makeApplication(
  repositoryId: string,
  name: string,
  environment = "staging",
) {
  return createApplication({
    name,
    appType: "web",
    repositoryId,
    targetProvider: "tencent",
    environment,
    fields: {
      runtimeKind: "static",
      port: 8101,
      healthPath: "/",
      buildOutput: "dist",
    },
  });
}

test("同一仓库同一环境只允许一个应用", () => {
  const repository = makeRepository("duplicate-target");
  makeApplication(repository.id, "官网");
  assert.throws(
    () => makeApplication(repository.id, "官网副本"),
    /预发环境已有应用/,
  );
});

test("同名应用不能挂到另一个仓库", () => {
  const first = makeRepository("same-name-a");
  const second = makeRepository("same-name-b");
  makeApplication(first.id, "同名");
  assert.throws(
    () => makeApplication(second.id, "同名"),
    /已有同名应用/,
  );
});

test("同一仓库的不同环境允许并存，智能体优先复用相同环境", () => {
  const repository = makeRepository("multi-environment");
  const staging = makeApplication(repository.id, "预发站");
  const production = makeApplication(repository.id, "生产站", "production");
  assert.notEqual(staging.id, production.id);
  assert.equal(
    findReusableApplication(repository.id, "另一个名字", "web", "production")?.id,
    production.id,
  );
  assert.equal(
    findReusableApplication(repository.id, "另一个名字", "web", "staging")?.id,
    staging.id,
  );
  assert.equal(
    findReusableApplication(repository.id, "另一个名字", "web", "development")?.id,
    staging.id,
  );
  assert.equal(findReusableApplication(repository.id, "另一个名字")?.id, staging.id);
});

test("编辑时不能把应用改成已有仓库环境", () => {
  const repository = makeRepository("update-conflict");
  const staging = makeApplication(repository.id, "更新预发站");
  const production = makeApplication(repository.id, "更新生产站", "production");
  assert.throws(
    () =>
      updateApplication(production.id, {
        name: "更新生产站",
        appType: "web",
        repositoryId: repository.id,
        targetProvider: "tencent",
        environment: "staging",
        fields: production.fields,
      }),
    /预发环境已有应用/,
  );
  const updated = updateApplication(staging.id, {
    name: staging.name,
    appType: "web",
    repositoryId: repository.id,
    targetProvider: "tencent",
    environment: "staging",
    fields: { ...staging.fields, healthPath: "/health" },
  });
  assert.equal(updated?.fields.healthPath, "/health");
});

test("数据库触发器兜底拒绝绕过 API 的重复写入", () => {
  const repository = makeRepository("trigger-guard");
  const staging = makeApplication(repository.id, "触发器预发站");
  const production = makeApplication(repository.id, "触发器生产站", "production");
  const now = new Date().toISOString();
  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO applications
           (id, name, app_type, repository_id, target_provider, environment,
            fields_json, status, is_demo, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          "duplicate-direct-insert",
          "直接插入",
          "web",
          repository.id,
          "tencent",
          "staging",
          "{}",
          "configured",
          0,
          now,
          now,
        ),
    /duplicate application target/,
  );
  assert.throws(
    () =>
      db
        .prepare("UPDATE applications SET environment = 'staging' WHERE id = ?")
        .run(production.id),
    /duplicate application target/,
  );
  assert.equal(staging.id.length > 0, true);
});
