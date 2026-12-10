import type { ApiKv } from "./apiClient";

/**
 * cURL 命令解析：把从浏览器 / 终端复制来的 cURL 转成接口请求字段。
 *
 * 单独成文件供两个入口复用：新建请求弹窗的「粘贴 cURL」模式，以及
 * 共享新建窗口（连接管理）里的 cURL 导入。解析只做静态文本处理，不执行任何命令。
 */

export interface ParsedCurl {
  method: string;
  url: string;
  headers: ApiKv[];
  params: ApiKv[];
  body: string;
  bodyType: string;
  username?: string;
  password?: string;
}

/** 把 cURL 命令切成 token：支持单/双引号、反斜杠续行 */
const tokenize = (raw: string): string[] => {
  const text = raw.replace(/\\\r?\n/g, " ").replace(/\r?\n/g, " ");
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let started = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = null;
      else if (char === "\\" && quote === '"' && index + 1 < text.length) {
        current += text[index + 1];
        index += 1;
      } else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += char;
    started = true;
  }
  if (started) tokens.push(current);
  return tokens;
};

const splitOnce = (value: string, separator: string): [string, string] | null => {
  const at = value.indexOf(separator);
  return at < 0 ? null : [value.slice(0, at), value.slice(at + separator.length)];
};

const decodeComponent = (value: string) => {
  try { return decodeURIComponent(value.replace(/\+/g, " ")); }
  catch { return value.replace(/\+/g, " "); }
};

/** --data-urlencode 的 name=content / =content / content 三种形式；文件形式保持原样 */
const encodeDataUrlencode = (value: string): string => {
  if (value.startsWith("@")) return value;
  const fileAt = value.indexOf("@");
  if (fileAt > 0) return value;
  if (value.startsWith("=")) return encodeURIComponent(value.slice(1));
  const eq = value.indexOf("=");
  if (eq >= 0) return `${value.slice(0, eq)}=${encodeURIComponent(value.slice(eq + 1))}`;
  return encodeURIComponent(value);
};

/** 把表单查询串拆成参数行，便于在参数表里继续编辑 */
const parseQuery = (query: string): ApiKv[] => {
  if (!query) return [];
  return query.split("&").filter(Boolean).map(pair => {
    const parts = splitOnce(pair, "=");
    return { key: decodeComponent(parts?.[0] ?? pair), value: decodeComponent(parts?.[1] ?? ""), enabled: true };
  });
};

/**
 * 把 URL 上的查询串拆成参数行，并从地址中去掉查询串。
 * 后端发送时会把 params 重新拼回 URL，若这里保留原查询串会导致参数重复。
 */
const splitUrlQuery = (url: string): { url: string; params: ApiKv[] } => {
  const queryAt = url.indexOf("?");
  if (queryAt < 0) return { url, params: [] };
  return {
    url: url.slice(0, queryAt),
    params: parseQuery(url.slice(queryAt + 1).split("#")[0]),
  };
};

export const parseCurl = (raw: string): ParsedCurl | null => {
  const tokens = tokenize(raw.trim());
  if (tokens.length === 0) return null;
  if (tokens[0].toLowerCase() !== "curl") return null;
  let method = "";
  let url = "";
  let forceGet = false;
  const headers: ApiKv[] = [];
  const bodyParts: string[] = [];
  let username: string | undefined;
  let password: string | undefined;
  const positional: string[] = [];
  const bodyType = { value: "none" };

  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    const next = () => tokens[++index] ?? "";
    switch (token) {
      case "-X":
      case "--request":
        method = next().toUpperCase();
        break;
      case "-H":
      case "--header": {
        const header = next();
        const parts = splitOnce(header, ":");
        if (parts && parts[0].trim()) {
          headers.push({ key: parts[0].trim(), value: parts[1].trim(), enabled: true });
        }
        break;
      }
      case "-d":
      case "--data":
      case "--data-raw":
      case "--data-binary": {
        bodyParts.push(next());
        if (!method && !forceGet) method = "POST";
        bodyType.value = "form";
        break;
      }
      case "--data-urlencode": {
        bodyParts.push(encodeDataUrlencode(next()));
        if (!method && !forceGet) method = "POST";
        bodyType.value = "form";
        break;
      }
      case "-u":
      case "--user": {
        const pair = next();
        const parts = splitOnce(pair, ":");
        username = parts ? parts[0] : pair;
        password = parts ? parts[1] : "";
        break;
      }
      case "-A":
      case "--user-agent":
        headers.push({ key: "User-Agent", value: next(), enabled: true });
        break;
      case "-b":
      case "--cookie":
        headers.push({ key: "Cookie", value: next(), enabled: true });
        break;
      case "-e":
      case "--referer":
        headers.push({ key: "Referer", value: next(), enabled: true });
        break;
      case "--url":
        url = next();
        break;
      case "-F":
      case "--form": {
        bodyParts.push(next());
        if (!method && !forceGet) method = "POST";
        bodyType.value = "form";
        break;
      }
      case "-G":
      case "--get":
        forceGet = true;
        break;
      case "-I":
      case "--head":
        method = "HEAD";
        break;
      case "-o":
      case "--output":
      case "--connect-timeout":
      case "--max-time":
      case "-x":
      case "--proxy":
        next();
        break;
      case "--compressed":
      case "-s":
      case "-i":
      case "-v":
      case "-k":
      case "-L":
      case "--insecure":
      case "--location":
      case "--silent":
        break;
      default:
        if (token.startsWith("-")) break;
        positional.push(token);
    }
  }
  if (!url) url = positional[positional.length - 1] ?? "";
  if (!url) return null;
  if (!method) method = forceGet ? "GET" : bodyParts.length > 0 ? "POST" : "GET";
  const splitUrl = splitUrlQuery(url);
  const params = [...splitUrl.params];
  let body = bodyParts.join("&");
  // curl -G 把原本的请求体放进 URL 查询串，这里转换成语义等价的参数行
  if (forceGet && body) {
    params.push(...parseQuery(body));
    body = "";
    bodyType.value = "none";
  } else if (bodyType.value === "form" && /^\s*[[{]/.test(body)) {
    bodyType.value = "json";
  }
  return { method, url: splitUrl.url, headers, params, body, bodyType: bodyType.value, username, password };
};

export const curlSample = `curl -X POST 'https://api.example.com/v1/login' \\
  -H 'Content-Type: application/json' \\
  -d '{"username":"demo","password":"secret"}'`;
