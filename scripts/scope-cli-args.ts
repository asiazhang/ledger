export interface ScopeCliArgs<TEvent extends string> {
  readonly forceFull: boolean;
  readonly event: TEvent | undefined;
  readonly base: string | null;
  readonly paths: string[] | null;
}

export interface ScopeCliParseOptions<TEvent extends string> {
  readonly mapEvent: (raw: string) => TEvent;
  readonly allowEmptyBase: boolean;
  readonly forceFullFlags: readonly string[];
  readonly supportPositionalPaths: boolean;
  readonly usage: string;
}

const EVENT_FLAG = "--event";
const BASE_FLAG = "--base";
const PATHS_FLAG = "--paths";

interface ScanResult<TEvent extends string> {
  readonly scope: ScopeCliArgs<TEvent>;
  readonly positional: string[];
  readonly rest: string[];
}

function scanScopeCliArgs<TEvent extends string>(
  argv: readonly string[],
  options: ScopeCliParseOptions<TEvent>,
  extractMode: boolean,
): ScanResult<TEvent> {
  let forceFull = false;
  let event: TEvent | undefined;
  let base: string | null = null;
  let paths: string[] | null = null;
  const positional: string[] = [];
  const rest: string[] = [];
  const unknown = (arg: string): never => {
    throw new Error(`未知参数: ${arg}（用法: ${options.usage}）`);
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (options.forceFullFlags.includes(arg)) {
      forceFull = true;
    } else if (arg === EVENT_FLAG) {
      const value = argv[index + 1];
      if (value === undefined || value === "") throw new Error("--event 缺少事件参数");
      event = options.mapEvent(value);
      index += 1;
    } else if (arg.startsWith(`${EVENT_FLAG}=`)) {
      event = options.mapEvent(arg.slice(EVENT_FLAG.length + 1));
    } else if (arg === PATHS_FLAG) {
      const value = argv[index + 1];
      if (value === undefined || value === "") throw new Error("--paths 缺少路径参数");
      paths = value.split(",").filter((entry) => entry !== "");
      index += 1;
    } else if (arg.startsWith(`${PATHS_FLAG}=`)) {
      paths = arg
        .slice(PATHS_FLAG.length + 1)
        .split(",")
        .filter((entry) => entry !== "");
    } else if (arg === BASE_FLAG) {
      const value = argv[index + 1];
      if (value === undefined || value === "") {
        if (!options.allowEmptyBase) throw new Error("--base 缺少基准参数");
        base = null;
        if (value === "") index += 1;
      } else {
        base = value;
        index += 1;
      }
    } else if (arg.startsWith(`${BASE_FLAG}=`)) {
      const value = arg.slice(BASE_FLAG.length + 1);
      if (value === "") {
        if (!options.allowEmptyBase) throw new Error("--base 缺少基准参数");
        base = null;
      } else {
        base = value;
      }
    } else if (arg.startsWith("--")) {
      if (extractMode) rest.push(arg);
      else unknown(arg);
    } else if (extractMode) {
      rest.push(arg);
    } else {
      positional.push(arg);
    }
  }
  if (!extractMode && !options.supportPositionalPaths && positional.length > 0) {
    unknown(positional[0] ?? "");
  }
  if (!extractMode && options.supportPositionalPaths && positional.length > 0) {
    paths = [...(paths ?? []), ...positional];
  }
  return {
    scope: { forceFull, event, base, paths },
    positional,
    rest,
  };
}

export function parseScopeCliArgs<TEvent extends string>(
  argv: readonly string[],
  options: ScopeCliParseOptions<TEvent>,
): ScopeCliArgs<TEvent> {
  return scanScopeCliArgs(argv, options, false).scope;
}

export function extractScopeCliArgs<TEvent extends string>(
  argv: readonly string[],
  options: ScopeCliParseOptions<TEvent>,
): { readonly scope: ScopeCliArgs<TEvent>; readonly rest: string[] } {
  const scanned = scanScopeCliArgs(argv, options, true);
  return { scope: scanned.scope, rest: scanned.rest };
}
