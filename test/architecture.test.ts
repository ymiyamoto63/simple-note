import { globSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { parseSync } from "vite";
import { describe, expect, it } from "vitest";

/**
 * 依存の向きを機械的に確かめる（決まりの説明は docs/architecture.md）。
 * ここで失敗したら、まず置き場所か依存の向きを直す。決まりの方を変えるのは、設計を変えると決めた時だけ。
 */

// ---- 決まり ----

type Layer = "shared" | "note" | "domain" | "kit" | "store" | "editor" | "ui" | "app" | "demo" | "server";

/** 層ごとに、使ってよい層 */
const MAY_USE: Record<Layer, Layer[]> = {
  shared: ["shared"],
  note: ["shared", "note"],
  domain: ["shared", "note", "domain"],
  kit: ["kit"],
  store: ["shared", "note", "domain", "kit", "store"],
  editor: ["shared", "note", "domain", "kit", "editor"],
  ui: ["shared", "note", "domain", "kit", "store", "editor", "ui"],
  app: ["shared", "note", "domain", "kit", "store", "ui", "app", "demo"],
  demo: ["shared", "store", "demo"],
  server: ["shared", "server"],
};

/** 層ごとに、使ってよい npm パッケージ（頭の部分で見る） */
const PACKAGES: Record<Layer, string[]> = {
  shared: [],
  note: ["node-diff3"],
  domain: ["fflate"],
  kit: ["preact", "@fontsource/"],
  store: ["preact"],
  editor: ["@codemirror/", "@lezer/", "mermaid"],
  ui: ["preact", "fflate"],
  app: ["preact"],
  demo: ["preact"],
  server: ["node:", "hono", "@hono/", "nodemailer", "ws"],
};

/** 画面の機能どうしで使ってよい相手。domain は誰でも使ってよいので、ここには書かない */
const FEATURE_USES: Record<string, string[]> = {
  home: ["page", "tasks", "transfer"],
  overview: ["copilot", "page", "tasks", "workspace"],
  page: ["copilot", "diagrams", "files", "history", "slides", "transfer", "workspace"],
  search: ["notices", "page"],
  transfer: ["files"],
  workspace: ["page", "transfer"],
};

/** ストアの入口。中のファイルは、ストアの外から直に使わない */
const STORE_DOORS = ["index", "jump", "search", "search.worker", "useStore", "remote/types"].map((f) => `src/store/${f}.ts`);

/** サーバーの機能どうしで使ってよい相手。main・app は組み立て役、http・db・live は土台なので除く */
const SERVER_USES: Record<string, string[]> = { accounts: ["ops"], pages: ["files"] };

/** 起動の時に読み込むと遅くなるもの。使う時に import() で読む */
const LAZY = ["@codemirror/", "@lezer/", "mermaid", "fflate"];

/** 決まりの例外。デモ版は、保存先をブラウザ内のモックに差し替える */
const EXCEPTIONS = ["src/store/remote/index.ts → src/demo/mockRemote.ts"];

// ---- 読み取り ----

type Import = { from: string; to: string; kind: "static" | "type" | "dynamic" };

const files = globSync(["src/**/*.{ts,tsx}", "server/**/*.ts", "shared/**/*.ts"]).map((f) => f.replaceAll("\\", "/")).sort();
/** 画面で使う画像。import できるが、中身は読まない */
const images = new Set(globSync("src/**/*.svg").map((f) => f.replaceAll("\\", "/")));
const known = new Set([...files, ...images]);

function resolve(from: string, spec: string): string {
  if (!spec.startsWith(".")) return spec;
  const path = posix.join(posix.dirname(from), spec.replace(/\?.*$/, ""));
  return [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find((p) => known.has(p)) ?? path;
}

/** 型の中の import("…") */
function typeImports(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => typeImports(n, out));
  else if (node && typeof node === "object") {
    const n = node as { type?: string; source?: { value?: unknown } };
    if (n.type === "TSImportType" && typeof n.source?.value === "string") out.push(n.source.value);
    Object.values(node).forEach((v) => typeImports(v, out));
  }
  return out;
}

function importsOf(file: string): Import[] {
  const text = readFileSync(file, "utf8");
  const { module, program, errors } = parseSync(file, text);
  if (errors.length) throw new Error(`${file} を読めません`);
  const to = (spec: string, kind: Import["kind"]): Import => ({ from: file, to: resolve(file, spec), kind });
  const kindOf = (entries: { isType: boolean }[]) => (entries.length && entries.every((e) => e.isType) ? "type" : "static");
  return [
    ...module.staticImports.map((i) => to(i.moduleRequest.value, kindOf(i.entries))),
    ...module.staticExports.flatMap((e) => e.entries.flatMap((x) => (x.moduleRequest ? to(x.moduleRequest.value, x.isType ? "type" : "static") : []))),
    ...module.dynamicImports.map((i) => to(text.slice(i.moduleRequest.start + 1, i.moduleRequest.end - 1), "dynamic")),
    ...(/\bimport\(/.test(text) ? typeImports(program).map((s) => to(s, "type")) : []),
  ];
}

function layerOf(file: string): Layer {
  const found = (
    [
      [/^shared\//, "shared"],
      [/^server\//, "server"],
      [/^src\/note\//, "note"],
      [/^src\/kit\//, "kit"],
      [/^src\/store\//, "store"],
      [/^src\/editor\//, "editor"],
      [/^src\/features\/[^/]+\/domain\//, "domain"],
      [/^src\/features\/[^/]+\/editor\//, "editor"],
      [/^src\/features\/[^/]+\/[^/]+$/, "ui"],
      [/^src\/(app\/|main\.tsx$)/, "app"],
      [/^src\/demo\//, "demo"],
    ] as [RegExp, Layer][]
  ).find(([re]) => re.test(file));
  if (!found) throw new Error(`${file} の置き場所が決まりにありません（docs/architecture.md）`);
  return found[1];
}
const featureOf = (file: string) => /^src\/features\/([^/]+)\//.exec(file)?.[1] ?? null;
const serverPart = (file: string) => /^server\/([^/]+)\//.exec(file)?.[1] ?? null;

const imports = files.flatMap(importsOf);
const isCode = (i: Import) => known.has(i.to);
const isPackage = (i: Import) => !/^(\.|src\/|server\/|shared\/)/.test(i.to);
const show = (i: Import) => `${i.from} → ${i.to}`;
const uniq = (list: string[]) => [...new Set(list)].sort();

/** 輪になっている所を1つ見つける。無ければ null */
function cycle(edges: [string, string][]): string[] | null {
  const next = Map.groupBy(edges, ([a]) => a);
  const done = new Set<string>();
  const walk = (at: string, path: string[]): string[] | null => {
    if (path.includes(at)) return [...path.slice(path.indexOf(at)), at];
    if (done.has(at)) return null;
    for (const [, to] of next.get(at) ?? []) {
      const found = walk(to, [...path, at]);
      if (found) return found;
    }
    done.add(at);
    return null;
  };
  for (const at of next.keys()) {
    const found = walk(at, []);
    if (found) return found;
  }
  return null;
}

/** 入口からたどれるファイルとパッケージ */
function reach(entries: string[], kinds: Import["kind"][]): Set<string> {
  const next = Map.groupBy(imports.filter((i) => kinds.includes(i.kind)), (i) => i.from);
  const seen = new Set(entries);
  for (const at of seen) for (const i of next.get(at) ?? []) seen.add(i.to);
  return seen;
}

// ---- 確かめる ----

describe("アーキテクチャ", () => {
  it("import の先がすべて見つかる", () => {
    expect(imports.filter((i) => !isCode(i) && !isPackage(i) && !i.to.endsWith(".css")).map(show)).toEqual([]);
  });

  it("層の向きを守る（下の層から上の層を使わない）", () => {
    const bad = imports.filter((i) => isCode(i) && !MAY_USE[layerOf(i.from)].includes(layerOf(i.to))).map(show);
    expect(uniq(bad)).toEqual(EXCEPTIONS);
  });

  it("層ごとに決めたパッケージだけを使う", () => {
    const bad = imports.filter((i) => i.kind !== "type" && isPackage(i) && !PACKAGES[layerOf(i.from)].some((p) => i.to.startsWith(p)));
    expect(uniq(bad.map(show))).toEqual([]);
  });

  it("循環が無い", () => {
    expect(cycle(imports.filter(isCode).map((i) => [i.from, i.to]))).toBeNull();
  });

  it("機能の domain どうしが循環しない", () => {
    const edges = imports.filter((i) => isCode(i) && layerOf(i.from) === "domain" && layerOf(i.to) === "domain").map((i): [string, string] => [featureOf(i.from)!, featureOf(i.to)!]);
    expect(cycle(edges.filter(([a, b]) => a !== b))).toBeNull();
  });

  it("画面の機能どうしは、決めた相手だけを使う", () => {
    const used = imports
      .filter((i) => isCode(i) && layerOf(i.from) === "ui" && layerOf(i.to) === "ui" && featureOf(i.from) !== featureOf(i.to))
      .map((i) => `${featureOf(i.from)} → ${featureOf(i.to)}`);
    // 使わなくなった相手が表に残っていても失敗する
    expect(uniq(used)).toEqual(uniq(Object.entries(FEATURE_USES).flatMap(([from, to]) => to.map((t) => `${from} → ${t}`))));
  });

  it("サーバーの機能どうしは、決めた相手だけを使う", () => {
    const used = imports.flatMap((i) => {
      const [from, to] = [serverPart(i.from), serverPart(i.to)];
      return from && to && from !== to && to !== "http" ? [`${from} → ${to}`] : [];
    });
    expect(uniq(used)).toEqual(uniq(Object.entries(SERVER_USES).flatMap(([from, to]) => to.map((t) => `${from} → ${t}`))));
  });

  it("ストアは入口からだけ使う", () => {
    const bad = imports.filter((i) => i.to.startsWith("src/store/") && layerOf(i.from) !== "store" && !STORE_DOORS.includes(i.to));
    expect(bad.map(show)).toEqual([]);
  });

  it("起動の時に、エディタや zip の部品を読み込まない", () => {
    const first = reach(["src/main.tsx"], ["static"]);
    expect([...first].filter((f) => LAZY.some((p) => f.startsWith(p)) || (known.has(f) && layerOf(f) === "editor"))).toEqual([]);
  });

  it("使われていないファイルが無い", () => {
    const used = reach(["src/main.tsx", "server/main.ts", "server/accounts/cli.ts", "server/ops/restore.ts", "server/ops/backup.worker.ts"], ["static", "type", "dynamic"]);
    expect(files.filter((f) => !used.has(f) && !f.endsWith(".d.ts"))).toEqual([]);
  });

  it("package.json に余計なパッケージが無く、サーバーが使う物だけが dependencies にある", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> };
    const nameOf = (spec: string) => spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
    const used = imports.filter((i) => i.from.startsWith("server/") && isPackage(i) && !i.to.startsWith("node:")).map((i) => nameOf(i.to));
    expect(uniq(used)).toEqual(Object.keys(pkg.dependencies).sort());
  });
});
