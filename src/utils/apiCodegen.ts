import type { ApiAuth, ApiKv } from "./apiClient";

/**
 * 从当前请求生成可直接粘走的代码。
 *
 * 生成结果必须与 Rust 侧真正发出的请求一致（见 commands/api_client.rs 的
 * build_url / build_headers）：变量先替换、查询参数按顺序追加、apikey(in=query)
 * 也拼进查询串，鉴权头与 Content-Type 的补齐规则保持一致。
 */

export type CodeLanguage = "curl" | "javascript" | "python" | "java";

export interface CodeLanguageOption {
  value: CodeLanguage;
  label: string;
  hint: string;
}

export const CODE_LANGUAGES: CodeLanguageOption[] = [
  { value: "curl", label: "cURL", hint: "终端 / 脚本通用" },
  { value: "javascript", label: "JavaScript", hint: "浏览器与 Node 18+ 的 fetch" },
  { value: "python", label: "Python", hint: "依赖 requests" },
  { value: "java", label: "Java", hint: "JDK 11+ 的 HttpClient" },
];

export interface CodeRequest {
  method: string;
  url: string;
  params: ApiKv[];
  headers: ApiKv[];
  bodyType: string;
  body: string;
  auth: ApiAuth;
}

export interface GeneratedCode {
  language: CodeLanguage;
  code: string;
  /** 生成时没能替换的变量名，代码里会保留 {{name}} 原样 */
  unresolved: string[];
}

const VARIABLE = /\{\{\s*([^}]+?)\s*\}\}/g;

const createResolver = (variables: Record<string, string>) => {
  const unresolved = new Set<string>();
  const resolve = (raw: string) => raw.replace(VARIABLE, (whole, name: string) => {
    const key = name.trim();
    const value = variables[key];
    if (value === undefined) {
      unresolved.add(key);
      return whole;
    }
    return value;
  });
  return { resolve, unresolved };
};

const utf8Base64 = (input: string) => {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const isBodyMethod = (method: string) => method !== "GET" && method !== "HEAD";

const looksLikeJson = (raw: string) => {
  const text = raw.trim();
  if (!text.startsWith("{") && !text.startsWith("[")) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

/** 与 Rust 的 build_url 对齐：协议补全、参数编码、apikey 追加 */
const buildUrl = (request: CodeRequest, resolve: (raw: string) => string) => {
  let base = resolve(request.url.trim());
  if (base && !/^https?:\/\//i.test(base) && !base.includes("://")) {
    base = `http://${base.replace(/^\/+/, "")}`;
  }
  const [head, ...rest] = base.split("?");
  const basePath = head ?? "";
  let query = rest.join("?");
  const append = (key: string, value: string) => {
    if (!key) return;
    query += `${query ? "&" : ""}${encodeURIComponent(resolve(key))}=${encodeURIComponent(resolve(value))}`;
  };
  for (const item of request.params) {
    if (item.enabled === false || !item.key.trim()) continue;
    append(item.key.trim(), item.value);
  }
  const { auth } = request;
  if (auth.kind === "apikey" && auth.location === "query" && auth.key.trim()) {
    append(auth.key.trim(), auth.value);
  }
  return query ? `${basePath}?${query}` : basePath;
};

/** 与 Rust 的 build_headers 对齐，并按请求体类型补齐 Content-Type */
const buildHeaders = (request: CodeRequest, resolve: (raw: string) => string) => {
  const method = request.method.toUpperCase();
  const headers: Array<[string, string]> = request.headers
    .filter(item => item.enabled !== false && item.key.trim())
    .map(item => [item.key.trim(), resolve(item.value)]);

  const { auth } = request;
  if (auth.kind === "bearer" && auth.token.trim()) {
    headers.push(["Authorization", `Bearer ${resolve(auth.token.trim())}`]);
  } else if (auth.kind === "basic") {
    const pair = `${resolve(auth.username)}:${resolve(auth.password)}`;
    headers.push(["Authorization", `Basic ${utf8Base64(pair)}`]);
  } else if (auth.kind === "apikey" && auth.location !== "query" && auth.key.trim()) {
    headers.push([auth.key.trim(), resolve(auth.value)]);
  }

  const bodyType = request.bodyType || "none";
  const hasContentType = headers.some(([key]) => key.toLowerCase() === "content-type");
  if (bodyType !== "none" && isBodyMethod(method) && !hasContentType) {
    if (bodyType === "json") headers.push(["Content-Type", "application/json; charset=utf-8"]);
    if (bodyType === "form") headers.push(["Content-Type", "application/x-www-form-urlencoded"]);
  }
  return headers;
};

const buildBody = (request: CodeRequest, resolve: (raw: string) => string) => {
  const method = request.method.toUpperCase();
  if (!isBodyMethod(method) || request.bodyType === "none") return "";
  return resolve(request.body);
};

// ---------- 各语言的转义与输出 ---------------------------------------------

const jsString = (value: string) => JSON.stringify(value);

const pythonString = (value: string) => {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
  return `"${escaped}"`;
};

const javaString = pythonString;

const shellQuote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

const jsonToPython = (value: unknown, depth = 0): string => {
  const pad = "    ".repeat(depth + 1);
  const closePad = "    ".repeat(depth);
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "None";
  if (typeof value === "string") return pythonString(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map(item => pad + jsonToPython(item, depth + 1)).join(",\n")},\n${closePad}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    return `{\n${entries.map(([key, item]) => `${pad}${pythonString(key)}: ${jsonToPython(item, depth + 1)}`).join(",\n")},\n${closePad}}`;
  }
  return "None";
};

const generateCurl = (
  method: string,
  url: string,
  headers: Array<[string, string]>,
  body: string,
  compressed: boolean,
) => {
  const lines = [`curl -X ${method} ${shellQuote(url)}`];
  if (compressed) lines.push("  --compressed");
  for (const [key, value] of headers) lines.push(`  -H ${shellQuote(`${key}: ${value}`)}`);
  if (body) lines.push(`  --data-raw ${shellQuote(body)}`);
  return lines.join(" \\\n");
};

const generateJavaScript = (method: string, url: string, headers: Array<[string, string]>, body: string) => {
  const parts: string[] = [];
  const init: string[] = [`  method: ${jsString(method)}`];
  if (headers.length > 0) {
    const rows = headers.map(([key, value]) => `    ${jsString(key)}: ${jsString(value)}`);
    init.push(`  headers: {\n${rows.join(",\n")}\n  }`);
  }
  if (body) {
    if (looksLikeJson(body)) {
      parts.push(`const payload = ${JSON.stringify(JSON.parse(body), null, 2)};`, "");
      init.push("  body: JSON.stringify(payload)");
    } else {
      init.push(`  body: ${jsString(body)}`);
    }
  }
  parts.push(`const response = await fetch(${jsString(url)}, {\n${init.join(",\n")}\n});`);
  const contentType = headers.find(([key]) => key.toLowerCase() === "content-type")?.[1] ?? "";
  parts.push("");
  parts.push(contentType.includes("json") ? "const data = await response.json();" : "const data = await response.text();");
  parts.push("console.log(response.status, data);");
  return parts.join("\n");
};

const generatePython = (method: string, url: string, headers: Array<[string, string]>, body: string) => {
  const lines: string[] = ["import requests", "", `url = ${pythonString(url)}`];
  if (headers.length > 0) {
    const rows = headers.map(([key, value]) => `    ${pythonString(key)}: ${pythonString(value)}`);
    lines.push("", "headers = {", rows.join(",\n"), "}");
  }
  const call = [`requests.${method.toLowerCase()}(url`];
  if (headers.length > 0) call.push(", headers=headers");
  if (body) {
    if (looksLikeJson(body)) {
      lines.push("", `payload = ${jsonToPython(JSON.parse(body))}`);
      call.push(", json=payload");
    } else {
      lines.push("", `payload = ${pythonString(body)}`);
      call.push(", data=payload");
    }
  }
  call.push(")");
  lines.push("", `response = ${call.join("")}`, "print(response.status_code)", "print(response.text)");
  return lines.join("\n");
};

const generateJava = (method: string, url: string, headers: Array<[string, string]>, body: string) => {
  const builder: string[] = [
    "HttpRequest.newBuilder()",
    `    .uri(URI.create(${javaString(url)}))`,
  ];
  for (const [key, value] of headers) {
    builder.push(`    .header(${javaString(key)}, ${javaString(value)})`);
  }
  if (method === "GET") {
    builder.push("    .GET()");
  } else if (body) {
    builder.push(`    .method(${javaString(method)}, HttpRequest.BodyPublishers.ofString(${javaString(body)}))`);
  } else {
    builder.push(`    .method(${javaString(method)}, HttpRequest.BodyPublishers.noBody())`);
  }
  builder.push("    .build();");

  const [first, ...rest] = builder;
  return [
    "import java.net.URI;",
    "import java.net.http.HttpClient;",
    "import java.net.http.HttpRequest;",
    "import java.net.http.HttpResponse;",
    "",
    "public class Main {",
    "    public static void main(String[] args) throws Exception {",
    "        HttpClient client = HttpClient.newHttpClient();",
    `        HttpRequest request = ${first}`,
    ...rest.map(line => `        ${line}`),
    "",
    "        HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());",
    "        System.out.println(response.statusCode());",
    "        System.out.println(response.body());",
    "    }",
    "}",
  ].join("\n");
};

/** 生成代码；变量按传入的环境变量替换，未定义的保留原样并回报 */
export const generateCode = (
  request: CodeRequest,
  language: CodeLanguage,
  variables: Record<string, string> = {},
): GeneratedCode => {
  const { resolve, unresolved } = createResolver(variables);
  const method = (request.method || "GET").toUpperCase();
  const url = buildUrl(request, resolve);
  const headers = buildHeaders(request, resolve);
  const body = buildBody(request, resolve);

  // Accept-Encoding 不直接写进代码，交给各语言的 HTTP 客户端自己处理：
  // - curl：用 --compressed，否则声明了 gzip 却不带解码，输出会是压缩字节；
  // - fetch：浏览器里属于禁止修改的头，Node 的 undici 也会自己协商并解码；
  // - requests：默认自己协商并解码 gzip/deflate（br 需要额外装 brotli）；
  // - JDK HttpClient：不会自动解压，不带这个头反而能拿到明文。
  const compressed = headers.some(([key]) => key.toLowerCase() === "accept-encoding");
  const wireHeaders = headers.filter(([key]) => key.toLowerCase() !== "accept-encoding");

  let code: string;
  switch (language) {
    case "javascript":
      code = generateJavaScript(method, url, wireHeaders, body);
      break;
    case "python":
      code = generatePython(method, url, wireHeaders, body);
      break;
    case "java":
      code = generateJava(method, url, wireHeaders, body);
      break;
    default:
      code = generateCurl(method, url, wireHeaders, body, compressed);
  }
  return { language, code, unresolved: [...unresolved] };
};
