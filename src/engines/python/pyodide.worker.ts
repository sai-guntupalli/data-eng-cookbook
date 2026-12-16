import pysparkShimSource from './pyspark_shim.py?raw';

interface PyodideInterface {
  loadPackage(names: string | string[]): Promise<void>;
  runPythonAsync(code: string): Promise<unknown>;
  globals: {
    set(name: string, value: unknown): void;
  };
}

interface WorkerRequest {
  id: string;
  runtime: 'python' | 'pyspark';
  indexUrl: string;
  packages?: string[];
  setupCode?: string;
  userCode: string;
  entryFn?: string;
  argsJson?: string;
}

let pyodidePromise: Promise<PyodideInterface> | null = null;
let shimInstalled = false;

async function getPyodide(indexUrl: string): Promise<PyodideInterface> {
  if (!pyodidePromise) {
    pyodidePromise = (async () => {
      const normalizedBase = indexUrl.endsWith('/') ? indexUrl : `${indexUrl}/`;
      const mod = (await import(/* @vite-ignore */ `${normalizedBase}pyodide.mjs`)) as {
        loadPyodide: (opts: { indexURL: string }) => Promise<PyodideInterface>;
      };
      return mod.loadPyodide({ indexURL: normalizedBase });
    })();
  }
  return pyodidePromise;
}

const HARNESS_CODE = `
import io
import json
import sys
import contextlib
import traceback

_de_MAX_STDOUT_CHARS = 32768
_de_MAX_RESULT_ROWS = 2000
_de_MAX_JSON_BYTES = 262144
_de_MAX_RECURSION_DEPTH = 200

class _de_GuardrailError(RuntimeError):
    pass

class _de_LimitedStringIO(io.StringIO):
    def __init__(self, max_chars=_de_MAX_STDOUT_CHARS):
        super().__init__()
        self._max_chars = max_chars
        self._written = 0

    def write(self, s):
        if s is None:
            return 0
        text = str(s)
        self._written += len(text)
        if self._written > self._max_chars:
            raise _de_GuardrailError(
                f"Output exceeded {self._max_chars:,} character safety limit (check for print() inside a huge or infinite loop)."
            )
        return super().write(text)

def __de_to_jsonable(obj):
    if obj is None or isinstance(obj, (bool, int, float, str)):
        return obj
    if isinstance(obj, dict):
        return {str(k): __de_to_jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [__de_to_jsonable(x) for x in obj]
    return str(obj)

def __de_extract_table(df):
    cols = list(df.columns)
    dict_rows = df.toDictList()
    if len(dict_rows) > _de_MAX_RESULT_ROWS:
        raise _de_GuardrailError(
            f"DataFrame output has {len(dict_rows):,} rows, exceeding the {_de_MAX_RESULT_ROWS:,}-row safety limit. Filter or limit your result."
        )
    rows = [[__de_to_jsonable(r.get(c)) for c in cols] for r in dict_rows]
    return {"columns": cols, "rows": rows}

def __de_run_harness(runtime, setup_code, user_code, entry_fn, args_json):
    stdout_buf = _de_LimitedStringIO(_de_MAX_STDOUT_CHARS)
    ns = {}
    if runtime == "pyspark":
        from pyspark.sql import SparkSession, Window, Row, functions as F
        spark = SparkSession.builder.appName("de-cookbook").getOrCreate()
        ns["spark"] = spark
        ns["SparkSession"] = SparkSession
        ns["Window"] = Window
        ns["Row"] = Row
        ns["F"] = F

    prev_limit = sys.getrecursionlimit()
    try:
        with contextlib.redirect_stdout(stdout_buf):
            if setup_code:
                exec(compile(setup_code, "<setup>", "exec"), ns)
            sys.setrecursionlimit(_de_MAX_RECURSION_DEPTH)
            exec(compile(user_code, "<user_code>", "exec"), ns)

            result_payload = {"kind": "none"}
            if entry_fn:
                fn = ns.get(entry_fn)
                if not callable(fn):
                    raise NameError(f"Expected function '{entry_fn}' to be defined")
                parsed_args = json.loads(args_json) if args_json else []
                if isinstance(parsed_args, dict):
                    resolved = []
                    for arg_spec in parsed_args.get("dataframes", []):
                        resolved.append(spark.createDataFrame(arg_spec["rows"], arg_spec["columns"]))
                    for raw_arg in parsed_args.get("args", []):
                        resolved.append(raw_arg)
                    ret = fn(*resolved)
                elif isinstance(parsed_args, list):
                    ret = fn(*parsed_args)
                else:
                    ret = fn(parsed_args)

                if hasattr(ret, "toDictList") and hasattr(ret, "columns"):
                    result_payload = {"kind": "table", "table": __de_extract_table(ret)}
                else:
                    result_payload = {"kind": "value", "value": __de_to_jsonable(ret)}
            elif "result" in ns and hasattr(ns["result"], "toDictList") and hasattr(ns["result"], "columns"):
                result_payload = {"kind": "table", "table": __de_extract_table(ns["result"])}

        encoded = json.dumps({
            "ok": True,
            "stdout": stdout_buf.getvalue(),
            "payload": result_payload,
        })
        if len(encoded) > _de_MAX_JSON_BYTES:
            return json.dumps({
                "ok": False,
                "guardrailBlocked": True,
                "stdout": stdout_buf.getvalue()[:4096],
                "error": f"Returned result exceeded {_de_MAX_JSON_BYTES // 1024} KB safety limit. Narrow or limit your output.",
            })
        return encoded
    except _de_GuardrailError as exc:
        return json.dumps({
            "ok": False,
            "guardrailBlocked": True,
            "stdout": stdout_buf.getvalue(),
            "error": str(exc),
        })
    except RecursionError:
        return json.dumps({
            "ok": False,
            "guardrailBlocked": True,
            "stdout": stdout_buf.getvalue(),
            "error": f"Recursion depth exceeded safety limit ({_de_MAX_RECURSION_DEPTH} frames). Check your base case.",
        })
    except Exception:
        return json.dumps({
            "ok": False,
            "stdout": stdout_buf.getvalue(),
            "error": traceback.format_exc(),
        })
    finally:
        sys.setrecursionlimit(prev_limit)
`;

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  const start = performance.now();
  try {
    const pyodide = await getPyodide(req.indexUrl);
    if (!shimInstalled) {
      await pyodide.runPythonAsync(`${pysparkShimSource}\ninstall_pyspark_shim()\n${HARNESS_CODE}`);
      shimInstalled = true;
    }
    if (req.packages && req.packages.length > 0) {
      await pyodide.loadPackage(req.packages);
    }

    pyodide.globals.set('__de_runtime', req.runtime);
    pyodide.globals.set('__de_setup', req.setupCode ?? '');
    pyodide.globals.set('__de_user', req.userCode);
    pyodide.globals.set('__de_entry', req.entryFn ?? '');
    pyodide.globals.set('__de_args', req.argsJson ?? '');

    const rawJson = (await pyodide.runPythonAsync(
      '__de_run_harness(__de_runtime, __de_setup, __de_user, __de_entry, __de_args)',
    )) as string;
    const parsed = JSON.parse(rawJson) as {
      ok: boolean;
      guardrailBlocked?: boolean;
      stdout: string;
      error?: string;
      payload?: {
        kind: 'none' | 'table' | 'value';
        table?: { columns: string[]; rows: Array<Array<string | number | boolean | null>> };
        value?: unknown;
      };
    };

    self.postMessage({
      id: req.id,
      ok: parsed.ok,
      guardrailBlocked: parsed.guardrailBlocked,
      stdout: parsed.stdout,
      table: parsed.payload?.kind === 'table' ? parsed.payload.table : undefined,
      value: parsed.payload?.kind === 'value' ? parsed.payload.value : undefined,
      error: parsed.error,
      durationMs: Math.round(performance.now() - start),
    });
  } catch (err) {
    self.postMessage({
      id: req.id,
      ok: false,
      stdout: '',
      error: err instanceof Error ? err.message : String(err),
      durationMs: Math.round(performance.now() - start),
    });
  }
};
