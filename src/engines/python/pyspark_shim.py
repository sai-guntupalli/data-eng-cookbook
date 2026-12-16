from __future__ import annotations

import calendar
import datetime
import hashlib
import json
import math
import random
import re
import sys
import types
from collections import defaultdict
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Tuple, Union


class Row(dict):
    """Row supporting attribute, index, and dict-style access."""

    def __init__(self, data: Optional[Dict[str, Any]] = None, **kwargs: Any) -> None:
        merged: Dict[str, Any] = {}
        if data is not None:
            merged.update(data)
        merged.update(kwargs)
        super().__init__(merged)
        self._ordered_keys = list(merged.keys())

    def __getattr__(self, item: str) -> Any:
        if item in self:
            return self[item]
        raise AttributeError(item)

    def __getitem__(self, key: Union[str, int]) -> Any:
        if isinstance(key, int):
            return super().__getitem__(self._ordered_keys[key])
        return super().__getitem__(key)

    def asDict(self, recursive: bool = False) -> Dict[str, Any]:
        if not recursive:
            return dict(self)
        out: Dict[str, Any] = {}
        for k, v in self.items():
            if isinstance(v, Row):
                out[k] = v.asDict(recursive=True)
            elif isinstance(v, list):
                out[k] = [x.asDict(recursive=True) if isinstance(x, Row) else x for x in v]
            else:
                out[k] = v
        return out


class SortOrder:
    def __init__(self, col_expr: "Column", ascending: bool = True) -> None:
        self.col_expr = col_expr
        self.ascending = ascending


class WindowSpec:
    def __init__(
        self,
        partition_cols: Optional[List["Column"]] = None,
        order_cols: Optional[List[SortOrder]] = None,
        frame_type: Optional[str] = None,
        frame_start: Optional[int] = None,
        frame_end: Optional[int] = None,
    ) -> None:
        self._partition_cols: List[Column] = partition_cols or []
        self._order_cols: List[SortOrder] = order_cols or []
        self._frame_type = frame_type
        self._frame_start = frame_start
        self._frame_end = frame_end

    def partitionBy(self, *cols: Union[str, "Column", List[Union[str, "Column"]]]) -> "WindowSpec":
        flat = _flatten_col_args(cols)
        return WindowSpec(
            partition_cols=[_to_col(c) for c in flat],
            order_cols=list(self._order_cols),
            frame_type=self._frame_type,
            frame_start=self._frame_start,
            frame_end=self._frame_end,
        )

    def orderBy(self, *cols: Union[str, "Column", SortOrder, List[Any]]) -> "WindowSpec":
        flat = _flatten_col_args(cols)
        orders = [_to_sort_order(c, True) for c in flat]
        return WindowSpec(
            partition_cols=list(self._partition_cols),
            order_cols=orders,
            frame_type=self._frame_type,
            frame_start=self._frame_start,
            frame_end=self._frame_end,
        )

    def rowsBetween(self, start: int, end: int) -> "WindowSpec":
        return WindowSpec(
            partition_cols=list(self._partition_cols),
            order_cols=list(self._order_cols),
            frame_type="rows",
            frame_start=start,
            frame_end=end,
        )

    def rangeBetween(self, start: int, end: int) -> "WindowSpec":
        return WindowSpec(
            partition_cols=list(self._partition_cols),
            order_cols=list(self._order_cols),
            frame_type="range",
            frame_start=start,
            frame_end=end,
        )


class Window:
    unboundedPreceding: int = -10**12
    unboundedFollowing: int = 10**12
    currentRow: int = 0

    @staticmethod
    def partitionBy(*cols: Union[str, "Column", List[Union[str, "Column"]]]) -> WindowSpec:
        return WindowSpec().partitionBy(*cols)

    @staticmethod
    def orderBy(*cols: Union[str, "Column", SortOrder, List[Any]]) -> WindowSpec:
        return WindowSpec().orderBy(*cols)

    @staticmethod
    def rowsBetween(start: int, end: int) -> WindowSpec:
        return WindowSpec().rowsBetween(start, end)

    @staticmethod
    def rangeBetween(start: int, end: int) -> WindowSpec:
        return WindowSpec().rangeBetween(start, end)


def _flatten_col_args(args: Sequence[Any]) -> List[Any]:
    out: List[Any] = []
    for a in args:
        if isinstance(a, (list, tuple)):
            out.extend(a)
        else:
            out.append(a)
    return out


def _to_col(c: Union[str, "Column"]) -> "Column":
    if isinstance(c, Column):
        return c
    if isinstance(c, str):
        return Column.col(c)
    raise TypeError(f"Expected str or Column, got {type(c).__name__}")


def _to_sort_order(c: Any, ascending: bool = True) -> SortOrder:
    if isinstance(c, SortOrder):
        return c
    return SortOrder(_to_col(c), ascending)


def _null_safe_cmp_key(val: Any) -> Tuple[int, Any]:
    if val is None:
        return (0, "")
    if isinstance(val, bool):
        return (1, int(val))
    if isinstance(val, (int, float)):
        return (1, float(val))
    return (1, str(val))


def _invert_sort_key(val: Any) -> Any:
    if val is None:
        return (1, 0)
    if isinstance(val, bool):
        return (0, -int(val))
    if isinstance(val, (int, float)):
        return (0, -float(val))
    s = str(val)
    return (0, tuple(-ord(ch) for ch in s) + (1,))


def _cast_value(val: Any, target_type: str) -> Any:
    if val is None:
        return None
    t = target_type.strip().lower()
    if t in ("int", "integer", "bigint", "long", "short"):
        return int(float(val))
    if t in ("float", "double", "decimal"):
        return float(val)
    if t in ("string", "str", "varchar", "text"):
        return str(val)
    if t in ("boolean", "bool"):
        if isinstance(val, str):
            return val.strip().lower() in ("true", "1", "yes")
        return bool(val)
    if t == "date":
        if isinstance(val, datetime.date):
            return val.isoformat()
        return str(val)[:10]
    return val


def _parse_date(val: Any) -> Optional[datetime.date]:
    if val is None:
        return None
    if isinstance(val, datetime.datetime):
        return val.date()
    if isinstance(val, datetime.date):
        return val
    return datetime.date.fromisoformat(str(val)[:10])


def _parse_datetime(val: Any) -> Optional[datetime.datetime]:
    if val is None:
        return None
    if isinstance(val, datetime.datetime):
        return val
    if isinstance(val, datetime.date):
        return datetime.datetime(val.year, val.month, val.day)
    s = str(val).strip()
    if s.endswith("Z"):
        s = s[:-1]
    return datetime.datetime.fromisoformat(s.replace(" ", "T")[:19])


def _spark_fmt_to_py(fmt: str) -> str:
    return (
        fmt.replace("yyyy", "%Y")
        .replace("MM", "%m")
        .replace("dd", "%d")
        .replace("HH", "%H")
        .replace("mm", "%M")
        .replace("ss", "%S")
    )


def _eval_sql_expr(expr_str: str, row: Dict[str, Any]) -> Any:
    s = expr_str.strip()
    upper_s = s.upper()
    if upper_s.startswith("CASE "):
        when_matches = re.findall(r"WHEN\s+(.+?)\s+THEN\s+(.+?)(?=\s+WHEN\s+|\s+ELSE\s+|\s+END\b)", s, re.I)
        else_m = re.search(r"ELSE\s+(.+?)\s+END\b", s, re.I)
        for cond, res in when_matches:
            if _eval_simple_sql_filter(cond, row):
                res_s = res.strip()
                if (res_s.startswith("'") and res_s.endswith("'")) or (res_s.startswith('"') and res_s.endswith('"')):
                    return res_s[1:-1]
                if res_s in row:
                    return row[res_s]
                try:
                    return int(res_s) if res_s.lstrip("-").isdigit() else float(res_s)
                except ValueError:
                    return res_s
        if else_m:
            es = else_m.group(1).strip()
            if (es.startswith("'") and es.endswith("'")) or (es.startswith('"') and es.endswith('"')):
                return es[1:-1]
            if es in row:
                return row[es]
            try:
                return int(es) if es.lstrip("-").isdigit() else float(es)
            except ValueError:
                return es
        return None
    m_arith = re.fullmatch(r"([a-zA-Z_][a-zA-Z0-9_]*)\s*([+\-*/])\s*([a-zA-Z0-9_.]+)", s)
    if m_arith:
        left_k, op, right_raw = m_arith.groups()
        lv = row.get(left_k)
        rv = row.get(right_raw) if right_raw in row else (int(right_raw) if right_raw.lstrip("-").isdigit() else float(right_raw))
        if lv is None or rv is None:
            return None
        if op == "+":
            return lv + rv
        if op == "-":
            return lv - rv
        if op == "*":
            return lv * rv
        return lv / rv if rv != 0 else None
    if s in row:
        return row[s]
    return None


class _NegStr:
    """Helper for reversing string sort order cleanly."""

    def __init__(self, s: str) -> None:
        self.s = s

    def __lt__(self, other: "_NegStr") -> bool:
        return self.s > other.s

    def __eq__(self, other: object) -> bool:
        return isinstance(other, _NegStr) and self.s == other.s


def _make_sort_key(val: Any, ascending: bool) -> Any:
    if ascending:
        if val is None:
            return (0, 0)
        if isinstance(val, (int, float, bool)):
            return (1, float(val))
        return (1, str(val))
    if val is None:
        return (1, 0)
    if isinstance(val, (int, float, bool)):
        return (0, -float(val))
    return (0, _NegStr(str(val)))


class Column:
    def __init__(
        self,
        evaluator: Callable[[Dict[str, Any]], Any],
        name: str,
        *,
        agg_kind: Optional[str] = None,
        agg_args: Optional[Tuple[Any, ...]] = None,
        window_kind: Optional[str] = None,
        window_args: Optional[Tuple[Any, ...]] = None,
        window_spec: Optional[WindowSpec] = None,
        explode_kind: Optional[str] = None,
        explode_aliases: Optional[Tuple[str, ...]] = None,
        explode_source: Optional["Column"] = None,
        when_branches: Optional[List[Tuple["Column", "Column"]]] = None,
        when_otherwise: Optional["Column"] = None,
    ) -> None:
        self._eval = evaluator
        self._name = name
        self._agg_kind = agg_kind
        self._agg_args = agg_args or ()
        self._window_kind = window_kind
        self._window_args = window_args or ()
        self._window_spec = window_spec
        self._explode_kind = explode_kind
        self._explode_aliases = explode_aliases
        self._explode_source = explode_source
        self._when_branches = when_branches
        self._when_otherwise = when_otherwise

    @staticmethod
    def col(name: str) -> "Column":
        def _get(row: Dict[str, Any]) -> Any:
            if name in row:
                return row[name]
            if "." in name:
                tail = name.split(".", 1)[1]
                if tail in row:
                    return row[tail]
            return None

        return Column(_get, name)

    @staticmethod
    def lit(val: Any) -> "Column":
        return Column(lambda _row: val, str(val))

    def __bool__(self) -> bool:
        raise ValueError(
            "Cannot convert Column into bool: use '&', '|', '~' instead of 'and', 'or', 'not'."
        )

    def alias(self, *names: str) -> "Column":
        if len(names) == 1:
            return Column(
                self._eval,
                names[0],
                agg_kind=self._agg_kind,
                agg_args=self._agg_args,
                window_kind=self._window_kind,
                window_args=self._window_args,
                window_spec=self._window_spec,
                explode_kind=self._explode_kind,
                explode_aliases=(names[0],),
                explode_source=self._explode_source,
                when_branches=self._when_branches,
                when_otherwise=self._when_otherwise,
            )
        return Column(
            self._eval,
            names[-1],
            explode_kind=self._explode_kind,
            explode_aliases=tuple(names),
            explode_source=self._explode_source,
        )

    def over(self, window_spec: WindowSpec) -> "Column":
        kind = self._window_kind or self._agg_kind
        args = self._window_args if self._window_kind else self._agg_args
        if not kind:
            raise ValueError(f"Column {self._name} cannot be used as a window function")
        return Column(
            self._eval,
            self._name,
            window_kind=kind,
            window_args=args,
            window_spec=window_spec,
        )

    def when(self, condition: "Column", value: Any) -> "Column":
        if self._when_branches is None:
            raise ValueError("when() can only be chained on F.when(...)")
        val_col = value if isinstance(value, Column) else Column.lit(value)
        return Column(
            self._eval,
            self._name,
            when_branches=[*self._when_branches, (condition, val_col)],
            when_otherwise=self._when_otherwise,
        )

    def otherwise(self, value: Any) -> "Column":
        if self._when_branches is None:
            raise ValueError("otherwise() can only be called on F.when(...)")
        val_col = value if isinstance(value, Column) else Column.lit(value)
        branches = list(self._when_branches)

        def _eval_when(row: Dict[str, Any]) -> Any:
            for cond, res_col in branches:
                if bool(cond._eval(row)):
                    return res_col._eval(row)
            return val_col._eval(row)

        return Column(_eval_when, self._name)

    def _bin(self, other: Any, op: Callable[[Any, Any], Any], sym: str, null_safe: bool = False) -> "Column":
        other_col = other if isinstance(other, Column) else Column.lit(other)

        def _ev(row: Dict[str, Any]) -> Any:
            a = self._eval(row)
            b = other_col._eval(row)
            if not null_safe and (a is None or b is None):
                return None
            return op(a, b)

        return Column(_ev, f"({self._name} {sym} {other_col._name})")

    def __eq__(self, other: Any) -> "Column":  # type: ignore[override]
        return self._bin(other, lambda a, b: a == b, "=")

    def __ne__(self, other: Any) -> "Column":  # type: ignore[override]
        return self._bin(other, lambda a, b: a != b, "!=")

    def __lt__(self, other: Any) -> "Column":
        return self._bin(other, lambda a, b: a < b, "<")

    def __le__(self, other: Any) -> "Column":
        return self._bin(other, lambda a, b: a <= b, "<=")

    def __gt__(self, other: Any) -> "Column":
        return self._bin(other, lambda a, b: a > b, ">")

    def __ge__(self, other: Any) -> "Column":
        return self._bin(other, lambda a, b: a >= b, ">=")

    def __add__(self, other: Any) -> "Column":
        return self._bin(other, lambda a, b: a + b, "+")

    def __radd__(self, other: Any) -> "Column":
        other_col = other if isinstance(other, Column) else Column.lit(other)
        return other_col.__add__(self)

    def __sub__(self, other: Any) -> "Column":
        return self._bin(other, lambda a, b: a - b, "-")

    def __rsub__(self, other: Any) -> "Column":
        other_col = other if isinstance(other, Column) else Column.lit(other)
        return other_col.__sub__(self)

    def __mul__(self, other: Any) -> "Column":
        return self._bin(other, lambda a, b: a * b, "*")

    def __rmul__(self, other: Any) -> "Column":
        other_col = other if isinstance(other, Column) else Column.lit(other)
        return other_col.__mul__(self)

    def __truediv__(self, other: Any) -> "Column":
        return self._bin(other, lambda a, b: None if b == 0 else a / b, "/")

    def __mod__(self, other: Any) -> "Column":
        return self._bin(other, lambda a, b: a % b, "%")

    def __neg__(self) -> "Column":
        return Column(lambda r: None if self._eval(r) is None else -self._eval(r), f"-{self._name}")

    def __and__(self, other: Any) -> "Column":
        other_col = other if isinstance(other, Column) else Column.lit(other)

        def _ev(row: Dict[str, Any]) -> Any:
            a = self._eval(row)
            b = other_col._eval(row)
            if a is False or b is False:
                return False
            if a is None or b is None:
                return None
            return bool(a) and bool(b)

        return Column(_ev, f"({self._name} AND {other_col._name})")

    def __or__(self, other: Any) -> "Column":
        other_col = other if isinstance(other, Column) else Column.lit(other)

        def _ev(row: Dict[str, Any]) -> Any:
            a = self._eval(row)
            b = other_col._eval(row)
            if a is True or b is True:
                return True
            if a is None or b is None:
                return None
            return bool(a) or bool(b)

        return Column(_ev, f"({self._name} OR {other_col._name})")

    def __invert__(self) -> "Column":
        def _ev(row: Dict[str, Any]) -> Any:
            a = self._eval(row)
            return None if a is None else not bool(a)

        return Column(_ev, f"(NOT {self._name})")

    def isNull(self) -> "Column":
        return Column(lambda r: self._eval(r) is None, f"({self._name} IS NULL)")

    def isNotNull(self) -> "Column":
        return Column(lambda r: self._eval(r) is not None, f"({self._name} IS NOT NULL)")

    def isin(self, *vals: Any) -> "Column":
        items = vals[0] if len(vals) == 1 and isinstance(vals[0], (list, tuple, set)) else vals
        target_set = set(items)

        def _ev(row: Dict[str, Any]) -> Any:
            v = self._eval(row)
            return None if v is None else v in target_set

        return Column(_ev, f"({self._name} IN ...)")

    def contains(self, substr: str) -> "Column":
        def _ev(row: Dict[str, Any]) -> Any:
            v = self._eval(row)
            return None if v is None else str(substr) in str(v)

        return Column(_ev, f"contains({self._name})")

    def startswith(self, prefix: str) -> "Column":
        def _ev(row: Dict[str, Any]) -> Any:
            v = self._eval(row)
            return None if v is None else str(v).startswith(str(prefix))

        return Column(_ev, f"startswith({self._name})")

    def endswith(self, suffix: str) -> "Column":
        def _ev(row: Dict[str, Any]) -> Any:
            v = self._eval(row)
            return None if v is None else str(v).endswith(str(suffix))

        return Column(_ev, f"endswith({self._name})")

    def cast(self, data_type: str) -> "Column":
        return Column(
            lambda r: _cast_value(self._eval(r), data_type),
            self._name,
        )

    def asc(self) -> SortOrder:
        return SortOrder(self, True)

    def desc(self) -> SortOrder:
        return SortOrder(self, False)


def _eval_when_fallback(col_expr: Column, row: Dict[str, Any]) -> Any:
    if col_expr._when_branches is not None:
        for cond, res_col in col_expr._when_branches:
            if bool(cond._eval(row)):
                return res_col._eval(row)
        if col_expr._when_otherwise is not None:
            return col_expr._when_otherwise._eval(row)
        return None
    return col_expr._eval(row)


def _eval_expr(col_expr: Column, row: Dict[str, Any]) -> Any:
    if col_expr._when_branches is not None:
        return _eval_when_fallback(col_expr, row)
    return col_expr._eval(row)


def _compute_agg(kind: str, args: Tuple[Any, ...], rows: List[Dict[str, Any]]) -> Any:
    if kind == "count":
        target = args[0]
        if isinstance(target, str) and target == "*":
            return len(rows)
        tcol = _to_col(target)
        return sum(1 for r in rows if _eval_expr(tcol, r) is not None)
    if kind == "countDistinct":
        cols = [_to_col(a) for a in args]
        seen = set()
        for r in rows:
            vals = tuple(_eval_expr(c, r) for c in cols)
            if all(v is not None for v in vals):
                seen.add(vals)
        return len(seen)

    tcol = _to_col(args[0])
    vals = [_eval_expr(tcol, r) for r in rows]
    non_null = [v for v in vals if v is not None]

    if kind == "sum":
        return sum(non_null) if non_null else None
    if kind == "avg":
        return (sum(non_null) / len(non_null)) if non_null else None
    if kind == "min":
        return min(non_null) if non_null else None
    if kind == "max":
        return max(non_null) if non_null else None
    if kind == "first":
        ignorenulls = bool(args[1]) if len(args) > 1 else False
        if ignorenulls:
            return non_null[0] if non_null else None
        return vals[0] if vals else None
    if kind == "last":
        ignorenulls = bool(args[1]) if len(args) > 1 else False
        if ignorenulls:
            return non_null[-1] if non_null else None
        return vals[-1] if vals else None
    if kind == "collect_list":
        return list(non_null)
    if kind == "collect_set":
        seen_list: List[Any] = []
        for v in non_null:
            if v not in seen_list:
                seen_list.append(v)
        return seen_list
    raise ValueError(f"Unsupported aggregation: {kind}")


def _eval_simple_sql_filter(expr: str, row: Dict[str, Any]) -> bool:
    parts = re.split(r"\s+AND\s+", expr.strip(), flags=re.IGNORECASE)
    for part in parts:
        m = re.match(r"^\s*([A-Za-z_][\w]*)\s*(=|==|!=|<>|<=|>=|<|>)\s*(.+?)\s*$", part)
        if not m:
            is_null_m = re.match(r"^\s*([A-Za-z_][\w]*)\s+IS\s+(NOT\s+)?NULL\s*$", part, re.IGNORECASE)
            if is_null_m:
                col_name = is_null_m.group(1)
                is_not = bool(is_null_m.group(2))
                val = row.get(col_name)
                ok = (val is not None) if is_not else (val is None)
                if not ok:
                    return False
                continue
            raise ValueError(f"Unsupported string filter expression: {part}")

        col_name, op, raw_lit = m.group(1), m.group(2), m.group(3).strip()
        lhs = row.get(col_name)
        if lhs is None:
            return False
        if (raw_lit.startswith("'") and raw_lit.endswith("'")) or (
            raw_lit.startswith('"') and raw_lit.endswith('"')
        ):
            rhs: Any = raw_lit[1:-1]
        elif raw_lit.lower() == "true":
            rhs = True
        elif raw_lit.lower() == "false":
            rhs = False
        elif re.match(r"^-?\d+$", raw_lit):
            rhs = int(raw_lit)
        elif re.match(r"^-?\d+\.\d+$", raw_lit):
            rhs = float(raw_lit)
        else:
            rhs = row.get(raw_lit, raw_lit)

        if op in ("=", "=="):
            ok = lhs == rhs
        elif op in ("!=", "<>"):
            ok = lhs != rhs
        elif op == "<":
            ok = lhs < rhs
        elif op == "<=":
            ok = lhs <= rhs
        elif op == ">":
            ok = lhs > rhs
        else:
            ok = lhs >= rhs
        if not ok:
            return False
    return True


def _apply_window_column(
    rows: List[Dict[str, Any]],
    col_expr: Column,
    out_name: str,
) -> List[Dict[str, Any]]:
    spec = col_expr._window_spec
    if spec is None:
        raise ValueError("WindowSpec missing")

    indexed_rows = list(enumerate(rows))
    groups: Dict[Tuple[Any, ...], List[Tuple[int, Dict[str, Any]]]] = defaultdict(list)
    for idx, row in indexed_rows:
        pkey = tuple(_eval_expr(pc, row) for pc in spec._partition_cols)
        groups[pkey].append((idx, row))

    results: Dict[int, Any] = {}
    kind = col_expr._window_kind
    args = col_expr._window_args

    for _pkey, grp in groups.items():
        if spec._order_cols:
            grp_sorted = sorted(
                grp,
                key=lambda pair: tuple(
                    _make_sort_key(_eval_expr(so.col_expr, pair[1]), so.ascending)
                    for so in spec._order_cols
                ),
            )
        else:
            grp_sorted = list(grp)

        n = len(grp_sorted)
        order_keys = [
            tuple(_eval_expr(so.col_expr, r) for so in spec._order_cols)
            for _idx, r in grp_sorted
        ]

        if kind == "row_number":
            for pos, (orig_idx, _r) in enumerate(grp_sorted):
                results[orig_idx] = pos + 1
        elif kind == "rank":
            cur_rank = 1
            for pos, (orig_idx, _r) in enumerate(grp_sorted):
                if pos > 0 and order_keys[pos] != order_keys[pos - 1]:
                    cur_rank = pos + 1
                results[orig_idx] = cur_rank
        elif kind == "dense_rank":
            cur_rank = 1
            for pos, (orig_idx, _r) in enumerate(grp_sorted):
                if pos > 0 and order_keys[pos] != order_keys[pos - 1]:
                    cur_rank += 1
                results[orig_idx] = cur_rank
        elif kind == "ntile":
            k = max(1, int(args[0])) if args else 1
            q, rem = divmod(n, k)
            cutoff = rem * (q + 1)
            for pos, (orig_idx, _r) in enumerate(grp_sorted):
                if pos < cutoff:
                    results[orig_idx] = (pos // (q + 1)) + 1
                else:
                    results[orig_idx] = rem + ((pos - cutoff) // max(1, q)) + 1
        elif kind == "lag":
            tcol = _to_col(args[0])
            offset = int(args[1]) if len(args) > 1 else 1
            default_val = args[2] if len(args) > 2 else None
            for pos, (orig_idx, _r) in enumerate(grp_sorted):
                target_pos = pos - offset
                if 0 <= target_pos < n:
                    results[orig_idx] = _eval_expr(tcol, grp_sorted[target_pos][1])
                else:
                    results[orig_idx] = default_val
        elif kind == "lead":
            tcol = _to_col(args[0])
            offset = int(args[1]) if len(args) > 1 else 1
            default_val = args[2] if len(args) > 2 else None
            for pos, (orig_idx, _r) in enumerate(grp_sorted):
                target_pos = pos + offset
                if 0 <= target_pos < n:
                    results[orig_idx] = _eval_expr(tcol, grp_sorted[target_pos][1])
                else:
                    results[orig_idx] = default_val
        else:
            # Aggregate over window frame
            for pos, (orig_idx, _r) in enumerate(grp_sorted):
                if spec._frame_type == "rows":
                    s_off = spec._frame_start if spec._frame_start is not None else Window.unboundedPreceding
                    e_off = spec._frame_end if spec._frame_end is not None else Window.currentRow
                    lo = max(0, 0 if s_off <= Window.unboundedPreceding // 2 else pos + s_off)
                    hi = min(n - 1, (n - 1) if e_off >= Window.unboundedFollowing // 2 else pos + e_off)
                    frame_rows = [grp_sorted[k][1] for k in range(lo, hi + 1)] if lo <= hi else []
                elif spec._order_cols:
                    # Default PySpark frame with ORDER BY: unbounded preceding to current peer group
                    cur_key = order_keys[pos]
                    end_pos = pos
                    while end_pos + 1 < n and order_keys[end_pos + 1] == cur_key:
                        end_pos += 1
                    frame_rows = [grp_sorted[k][1] for k in range(0, end_pos + 1)]
                else:
                    frame_rows = [r for _i, r in grp_sorted]

                results[orig_idx] = _compute_agg(kind or "", args, frame_rows)

    new_rows: List[Dict[str, Any]] = []
    for idx, row in indexed_rows:
        copy = dict(row)
        copy[out_name] = results[idx]
        new_rows.append(copy)
    return new_rows


class _NAFunctions:
    def __init__(self, df: "DataFrame") -> None:
        self._df = df

    def fill(self, value: Any, subset: Optional[Union[str, List[str]]] = None) -> "DataFrame":
        return self._df.fillna(value, subset=subset)

    def drop(self, how: str = "any", subset: Optional[Union[str, List[str]]] = None) -> "DataFrame":
        return self._df.dropna(how=how, subset=subset)


class GroupedData:
    def __init__(
        self,
        df: "DataFrame",
        group_cols: List[Column],
        pivot_col: Optional[Column] = None,
        pivot_values: Optional[List[Any]] = None,
    ) -> None:
        self._df = df
        self._group_cols = group_cols
        self._pivot_col = pivot_col
        self._pivot_values = pivot_values

    def pivot(self, pivot_col: str, values: Optional[List[Any]] = None) -> "GroupedData":
        return GroupedData(self._df, self._group_cols, _to_col(pivot_col), values)

    def agg(self, *exprs: Union[Column, Dict[str, str]]) -> "DataFrame":
        if len(exprs) == 1 and isinstance(exprs[0], dict):
            col_exprs: List[Column] = []
            for k, fn_name in exprs[0].items():
                fn_l = fn_name.lower()
                if fn_l in ("sum", "avg", "mean", "min", "max", "count"):
                    real_fn = "avg" if fn_l == "mean" else fn_l
                    col_exprs.append(getattr(F, real_fn)(k).alias(f"{fn_l}({k})"))
                else:
                    raise ValueError(f"Unsupported dict agg: {fn_name}")
        else:
            col_exprs = [e for e in exprs if isinstance(e, Column)]

        group_names = [gc._name for gc in self._group_cols]
        buckets: Dict[Tuple[Any, ...], List[Dict[str, Any]]] = defaultdict(list)
        for row in self._df._rows:
            gkey = tuple(_eval_expr(gc, row) for gc in self._group_cols)
            buckets[gkey].append(row)

        if self._pivot_col is not None:
            piv_vals = self._pivot_values
            if piv_vals is None:
                seen_p: List[Any] = []
                for row in self._df._rows:
                    pv = _eval_expr(self._pivot_col, row)
                    if pv is not None and pv not in seen_p:
                        seen_p.append(pv)
                piv_vals = sorted(seen_p, key=lambda x: str(x))

            out_cols = list(group_names)
            single_agg = len(col_exprs) == 1
            for pv in piv_vals:
                for ce in col_exprs:
                    out_cols.append(str(pv) if single_agg else f"{pv}_{ce._name}")

            out_rows: List[Dict[str, Any]] = []
            for gkey, grows in buckets.items():
                rec: Dict[str, Any] = {group_names[i]: gkey[i] for i in range(len(group_names))}
                for pv in piv_vals:
                    sub = [r for r in grows if _eval_expr(self._pivot_col, r) == pv]
                    for ce in col_exprs:
                        cname = str(pv) if single_agg else f"{pv}_{ce._name}"
                        if ce._agg_kind is None:
                            raise ValueError("Pivot agg requires aggregate expressions")
                        rec[cname] = _compute_agg(ce._agg_kind, ce._agg_args, sub)
                out_rows.append(rec)
            return DataFrame(out_rows, out_cols)

        out_cols = list(group_names) + [ce._name for ce in col_exprs]
        out_rows = []
        for gkey, grows in buckets.items():
            rec = {group_names[i]: gkey[i] for i in range(len(group_names))}
            for ce in col_exprs:
                if ce._agg_kind is None:
                    raise ValueError(f"Expected aggregate expression in agg(), got {ce._name}")
                rec[ce._name] = _compute_agg(ce._agg_kind, ce._agg_args, grows)
            out_rows.append(rec)
        return DataFrame(out_rows, out_cols)

    def count(self) -> "DataFrame":
        return self.agg(F.count("*").alias("count"))

    def sum(self, *cols: str) -> "DataFrame":
        return self.agg(*(F.sum(c).alias(f"sum({c})") for c in cols))

    def avg(self, *cols: str) -> "DataFrame":
        return self.agg(*(F.avg(c).alias(f"avg({c})") for c in cols))

    def mean(self, *cols: str) -> "DataFrame":
        return self.avg(*cols)

    def min(self, *cols: str) -> "DataFrame":
        return self.agg(*(F.min(c).alias(f"min({c})") for c in cols))

    def max(self, *cols: str) -> "DataFrame":
        return self.agg(*(F.max(c).alias(f"max({c})") for c in cols))


class DataFrame:
    def __init__(self, rows: List[Dict[str, Any]], columns: List[str]) -> None:
        self._rows: List[Dict[str, Any]] = [dict(r) for r in rows]
        self._columns: List[str] = list(columns)

    @property
    def columns(self) -> List[str]:
        return list(self._columns)

    @property
    def na(self) -> _NAFunctions:
        return _NAFunctions(self)

    def __getitem__(self, item: str) -> Column:
        return Column.col(item)

    def select(self, *cols: Union[str, Column, List[Union[str, Column]]]) -> "DataFrame":
        flat = _flatten_col_args(cols)
        expanded: List[Column] = []
        for item in flat:
            if isinstance(item, str) and item == "*":
                expanded.extend(Column.col(c) for c in self._columns)
            else:
                expanded.append(_to_col(item))

        # Check if any expression is an explode / explode_outer / posexplode
        explode_cols = [c for c in expanded if c._explode_kind is not None]
        if len(explode_cols) > 1:
            raise ValueError("Only one explode expression per select() is supported")

        if explode_cols:
            ec = explode_cols[0]
            out_cols: List[str] = []
            for c in expanded:
                if c._explode_kind == "posexplode":
                    aliases = c._explode_aliases or ("pos", "col")
                    if len(aliases) == 2:
                        out_cols.extend(aliases)
                    else:
                        out_cols.extend(["pos", aliases[0]])
                elif c._explode_kind in ("explode", "explode_outer"):
                    alias = (c._explode_aliases or (c._name,))[0]
                    out_cols.append(alias)
                else:
                    out_cols.append(c._name)

            out_rows: List[Dict[str, Any]] = []
            for row in self._rows:
                source_col = ec._explode_source if ec._explode_source is not None else ec
                seq = _eval_expr(source_col, row)
                if not isinstance(seq, (list, tuple)) or len(seq) == 0:
                    if ec._explode_kind == "explode_outer":
                        rec: Dict[str, Any] = {}
                        for c in expanded:
                            if c is ec:
                                alias = (c._explode_aliases or (c._name,))[0]
                                rec[alias] = None
                            else:
                                rec[c._name] = _eval_expr(c, row)
                        out_rows.append(rec)
                    continue
                for pos, elem in enumerate(seq):
                    rec = {}
                    for c in expanded:
                        if c is ec:
                            if c._explode_kind == "posexplode":
                                aliases = c._explode_aliases or ("pos", "col")
                                p_name = aliases[0] if len(aliases) == 2 else "pos"
                                v_name = aliases[1] if len(aliases) == 2 else aliases[0]
                                rec[p_name] = pos
                                rec[v_name] = elem
                            else:
                                alias = (c._explode_aliases or (c._name,))[0]
                                rec[alias] = elem
                        else:
                            rec[c._name] = _eval_expr(c, row)
                    out_rows.append(rec)
            return DataFrame(out_rows, out_cols)

        # Check if pure global aggregation (no non-agg columns)
        if expanded and all(c._agg_kind is not None and c._window_spec is None for c in expanded):
            rec = {c._name: _compute_agg(c._agg_kind or "", c._agg_args, self._rows) for c in expanded}
            return DataFrame([rec], [c._name for c in expanded])

        working_rows = [dict(r) for r in self._rows]
        out_cols = []
        for idx, c in enumerate(expanded):
            if c._window_spec is not None:
                working_rows = _apply_window_column(working_rows, c, f"__win_{idx}")
                out_cols.append((c._name, lambda r, k=f"__win_{idx}": r[k]))
            else:
                out_cols.append((c._name, lambda r, ce=c: _eval_expr(ce, r)))

        final_cols = [name for name, _fn in out_cols]
        final_rows = [{name: fn(r) for name, fn in out_cols} for r in working_rows]
        return DataFrame(final_rows, final_cols)

    def withColumn(self, colName: str, col: Column) -> "DataFrame":
        if col._explode_kind is not None:
            ex_col = col.alias(colName)
            other_cols = [c for c in self._columns if c != colName]
            if colName in self._columns:
                idx = self._columns.index(colName)
                sel = [Column.col(c) for c in other_cols[:idx]] + [ex_col] + [Column.col(c) for c in other_cols[idx:]]
            else:
                sel = [Column.col(c) for c in self._columns] + [ex_col]
            return self.select(*sel)

        if col._window_spec is not None:
            new_rows = _apply_window_column(self._rows, col, colName)
        else:
            new_rows = []
            for r in self._rows:
                copy = dict(r)
                copy[colName] = _eval_expr(col, r)
                new_rows.append(copy)

        new_cols = list(self._columns)
        if colName not in new_cols:
            new_cols.append(colName)
        return DataFrame(new_rows, new_cols)

    def withColumnRenamed(self, existing: str, new: str) -> "DataFrame":
        if existing not in self._columns:
            return DataFrame(self._rows, self._columns)
        new_cols = [new if c == existing else c for c in self._columns]
        new_rows = []
        for r in self._rows:
            copy = {}
            for c in self._columns:
                copy[new if c == existing else c] = r.get(c)
            new_rows.append(copy)
        return DataFrame(new_rows, new_cols)

    def drop(self, *cols: str) -> "DataFrame":
        drop_set = set(cols)
        new_cols = [c for c in self._columns if c not in drop_set]
        new_rows = [{c: r.get(c) for c in new_cols} for r in self._rows]
        return DataFrame(new_rows, new_cols)

    def filter(self, condition: Union[Column, str]) -> "DataFrame":
        if isinstance(condition, str):
            kept = [dict(r) for r in self._rows if _eval_simple_sql_filter(condition, r)]
        else:
            kept = [dict(r) for r in self._rows if bool(_eval_expr(condition, r))]
        return DataFrame(kept, self._columns)

    def where(self, condition: Union[Column, str]) -> "DataFrame":
        return self.filter(condition)

    def distinct(self) -> "DataFrame":
        return self.dropDuplicates()

    def dropDuplicates(self, subset: Optional[List[str]] = None) -> "DataFrame":
        key_cols = subset or self._columns
        seen = set()
        kept: List[Dict[str, Any]] = []
        for r in self._rows:
            k = tuple(
                tuple(r.get(c)) if isinstance(r.get(c), list) else r.get(c)
                for c in key_cols
            )
            if k not in seen:
                seen.add(k)
                kept.append(dict(r))
        return DataFrame(kept, self._columns)

    def orderBy(
        self,
        *cols: Union[str, Column, SortOrder, List[Any]],
        ascending: Union[bool, List[bool]] = True,
    ) -> "DataFrame":
        flat = _flatten_col_args(cols)
        orders: List[SortOrder] = []
        for idx, item in enumerate(flat):
            asc = ascending[idx] if isinstance(ascending, list) else ascending
            orders.append(_to_sort_order(item, asc))

        sorted_rows = sorted(
            self._rows,
            key=lambda r: tuple(_make_sort_key(_eval_expr(so.col_expr, r), so.ascending) for so in orders),
        )
        return DataFrame(sorted_rows, self._columns)

    def sort(
        self,
        *cols: Union[str, Column, SortOrder, List[Any]],
        ascending: Union[bool, List[bool]] = True,
    ) -> "DataFrame":
        return self.orderBy(*cols, ascending=ascending)

    def limit(self, num: int) -> "DataFrame":
        return DataFrame(self._rows[:num], self._columns)

    def union(self, other: "DataFrame") -> "DataFrame":
        new_rows = [dict(r) for r in self._rows]
        for r in other._rows:
            mapped = {self._columns[i]: r.get(other._columns[i]) for i in range(len(self._columns))}
            new_rows.append(mapped)
        return DataFrame(new_rows, self._columns)

    def unionAll(self, other: "DataFrame") -> "DataFrame":
        return self.union(other)

    def unionByName(self, other: "DataFrame", allowMissingColumns: bool = False) -> "DataFrame":
        if allowMissingColumns:
            all_cols = list(self._columns)
            for c in other._columns:
                if c not in all_cols:
                    all_cols.append(c)
        else:
            if set(self._columns) != set(other._columns):
                raise ValueError("unionByName requires matching columns when allowMissingColumns=False")
            all_cols = list(self._columns)

        new_rows = [{c: r.get(c, None) for c in all_cols} for r in self._rows]
        new_rows.extend({c: r.get(c, None) for c in all_cols} for r in other._rows)
        return DataFrame(new_rows, all_cols)

    def fillna(self, value: Any, subset: Optional[Union[str, List[str]]] = None) -> "DataFrame":
        sub_set = {subset} if isinstance(subset, str) else (set(subset) if subset else set(self._columns))
        new_rows: List[Dict[str, Any]] = []
        for r in self._rows:
            copy = dict(r)
            if isinstance(value, dict):
                for col_k, fill_v in value.items():
                    if col_k in copy and copy[col_k] is None:
                        copy[col_k] = fill_v
            else:
                for col_k in sub_set:
                    if col_k in copy and copy[col_k] is None:
                        copy[col_k] = value
            new_rows.append(copy)
        return DataFrame(new_rows, self._columns)

    def dropna(self, how: str = "any", subset: Optional[Union[str, List[str]]] = None) -> "DataFrame":
        cols = [subset] if isinstance(subset, str) else (subset or self._columns)
        kept: List[Dict[str, Any]] = []
        for r in self._rows:
            nulls = [r.get(c) is None for c in cols]
            drop = all(nulls) if how == "all" else any(nulls)
            if not drop:
                kept.append(dict(r))
        return DataFrame(kept, self._columns)

    def groupBy(self, *cols: Union[str, Column, List[Union[str, Column]]]) -> GroupedData:
        flat = _flatten_col_args(cols)
        return GroupedData(self, [_to_col(c) for c in flat])

    def groupby(self, *cols: Union[str, Column, List[Union[str, Column]]]) -> GroupedData:
        return self.groupBy(*cols)

    def join(
        self,
        other: "DataFrame",
        on: Optional[Union[str, List[str], Column]] = None,
        how: str = "inner",
    ) -> "DataFrame":
        h = how.lower()
        if h == "left_outer":
            h = "left"
        elif h == "right_outer":
            h = "right"
        elif h in ("outer", "full", "fullouter"):
            h = "full_outer"

        if h == "cross" or on is None:
            out_cols = list(self._columns) + [c for c in other._columns if c not in self._columns]
            out_rows = []
            for lr in self._rows:
                for rr in other._rows:
                    merged = dict(rr)
                    merged.update(lr)
                    out_rows.append(merged)
            return DataFrame(out_rows, out_cols)

        if isinstance(on, (str, list)):
            join_keys = [on] if isinstance(on, str) else list(on)
            other_non_keys = [c for c in other._columns if c not in join_keys]
            if h in ("left_anti", "left_semi"):
                out_cols = list(self._columns)
            else:
                out_cols = list(self._columns) + other_non_keys

            right_index: Dict[Tuple[Any, ...], List[int]] = defaultdict(list)
            for r_idx, rr in enumerate(other._rows):
                k = tuple(rr.get(jk) for jk in join_keys)
                if all(v is not None for v in k):
                    right_index[k].append(r_idx)

            matched_right = set()
            out_rows = []
            for lr in self._rows:
                k = tuple(lr.get(jk) for jk in join_keys)
                r_matches = right_index.get(k, []) if all(v is not None for v in k) else []
                if h == "left_anti":
                    if not r_matches:
                        out_rows.append(dict(lr))
                    continue
                if h == "left_semi":
                    if r_matches:
                        out_rows.append(dict(lr))
                    continue

                if r_matches:
                    for r_idx in r_matches:
                        matched_right.add(r_idx)
                        rr = other._rows[r_idx]
                        rec = dict(lr)
                        for c in other_non_keys:
                            rec[c] = rr.get(c)
                        out_rows.append(rec)
                elif h in ("left", "full_outer"):
                    rec = dict(lr)
                    for c in other_non_keys:
                        rec[c] = None
                    out_rows.append(rec)

            if h in ("right", "full_outer"):
                left_non_keys = [c for c in self._columns if c not in join_keys]
                for r_idx, rr in enumerate(other._rows):
                    if r_idx not in matched_right:
                        rec = {jk: rr.get(jk) for jk in join_keys}
                        for c in left_non_keys:
                            rec[c] = None
                        for c in other_non_keys:
                            rec[c] = rr.get(c)
                        out_rows.append(rec)

            return DataFrame(out_rows, out_cols)

        # Column join condition
        out_cols = list(self._columns) + [c for c in other._columns if c not in self._columns]
        if h in ("left_anti", "left_semi"):
            out_cols = list(self._columns)

        matched_right = set()
        out_rows = []
        for lr in self._rows:
            found = False
            for r_idx, rr in enumerate(other._rows):
                combined = dict(rr)
                combined.update(lr)
                if bool(_eval_expr(on, combined)):
                    found = True
                    matched_right.add(r_idx)
                    if h == "left_semi":
                        out_rows.append(dict(lr))
                        break
                    if h != "left_anti":
                        out_rows.append(combined)
            if not found and h == "left_anti":
                out_rows.append(dict(lr))
            elif not found and h in ("left", "full_outer"):
                rec = {c: lr.get(c) for c in self._columns}
                for c in other._columns:
                    if c not in rec:
                        rec[c] = None
                out_rows.append(rec)

        if h in ("right", "full_outer"):
            for r_idx, rr in enumerate(other._rows):
                if r_idx not in matched_right:
                    rec = {c: None for c in self._columns}
                    for c in other._columns:
                        rec[c] = rr.get(c)
                    out_rows.append(rec)

        return DataFrame(out_rows, out_cols)

    def collect(self) -> List[Row]:
        return [Row({c: r.get(c) for c in self._columns}) for r in self._rows]

    def take(self, num: int) -> List[Row]:
        return self.limit(num).collect()

    def head(self, n: Optional[int] = None) -> Union[Optional[Row], List[Row]]:
        if n is None:
            return Row({c: self._rows[0].get(c) for c in self._columns}) if self._rows else None
        return self.take(n)

    def first(self) -> Optional[Row]:
        return self.head(None)  # type: ignore[return-value]

    def count(self) -> int:
        return len(self._rows)

    def toDictList(self) -> List[Dict[str, Any]]:
        return [{c: r.get(c) for c in self._columns} for r in self._rows]

    def show(self, n: int = 20, truncate: bool = True) -> None:
        rows = self._rows[:n]
        str_rows = []
        for r in rows:
            srow = []
            for c in self._columns:
                v = r.get(c)
                s = "null" if v is None else str(v)
                if truncate and len(s) > 20:
                    s = s[:17] + "..."
                srow.append(s)
            str_rows.append(srow)

        widths = [len(c) for c in self._columns]
        for sr in str_rows:
            for i, val in enumerate(sr):
                widths[i] = max(widths[i], len(val))

        sep = "+" + "+".join("-" * (w + 2) for w in widths) + "+"
        header = "|" + "|".join(f" {self._columns[i]:<{widths[i]}} " for i in range(len(self._columns))) + "|"
        print(sep)
        print(header)
        print(sep)
        for sr in str_rows:
            line = "|" + "|".join(f" {sr[i]:<{widths[i]}} " for i in range(len(self._columns))) + "|"
            print(line)
        print(sep)

    def explain(self, extended: bool = False) -> None:
        print("== Physical Plan ==")
        print(f"*(1) LocalTableScan [{', '.join(self._columns)}]")
        if extended:
            print("== Optimized Logical Plan ==")
            print(f"LocalRelation [{', '.join(self._columns)}]")


class SparkSession:
    class Builder:
        def appName(self, _name: str) -> "SparkSession.Builder":
            return self

        def master(self, _master: str) -> "SparkSession.Builder":
            return self

        def config(self, _k: str, _v: Any) -> "SparkSession.Builder":
            return self

        def getOrCreate(self) -> "SparkSession":
            return SparkSession()

    builder = Builder()

    def createDataFrame(
        self,
        data: Iterable[Any],
        schema: Optional[Union[List[str], Tuple[str, ...]]] = None,
    ) -> DataFrame:
        items = list(data)
        if not items:
            cols = list(schema) if isinstance(schema, (list, tuple)) else []
            return DataFrame([], cols)

        first = items[0]
        if isinstance(first, dict):
            cols = list(schema) if isinstance(schema, (list, tuple)) else list(first.keys())
            rows = [{c: item.get(c) for c in cols} for item in items]
            return DataFrame(rows, cols)

        if isinstance(schema, (list, tuple)):
            cols = list(schema)
        else:
            cols = [f"_{i + 1}" for i in range(len(first))]
        rows = [{cols[i]: row[i] for i in range(len(cols))} for row in items]
        return DataFrame(rows, cols)


class _FunctionsNamespace:
    @staticmethod
    def col(name: str) -> Column:
        return Column.col(name)

    @staticmethod
    def column(name: str) -> Column:
        return Column.col(name)

    @staticmethod
    def lit(val: Any) -> Column:
        return Column.lit(val)

    @staticmethod
    def asc(col: Union[str, Column]) -> SortOrder:
        return SortOrder(_to_col(col), True)

    @staticmethod
    def desc(col: Union[str, Column]) -> SortOrder:
        return SortOrder(_to_col(col), False)

    @staticmethod
    def when(condition: Column, value: Any) -> Column:
        val_col = value if isinstance(value, Column) else Column.lit(value)
        return Column(
            lambda r: val_col._eval(r) if bool(condition._eval(r)) else None,
            "CASE",
            when_branches=[(condition, val_col)],
        )

    @staticmethod
    def coalesce(*cols: Union[str, Column]) -> Column:
        cexprs = [_to_col(c) for c in cols]

        def _ev(row: Dict[str, Any]) -> Any:
            for c in cexprs:
                v = _eval_expr(c, row)
                if v is not None:
                    return v
            return None

        return Column(_ev, f"coalesce({cexprs[0]._name if cexprs else ''})")

    @staticmethod
    def broadcast(df: DataFrame) -> DataFrame:
        return df

    @staticmethod
    def sum(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(c._eval, f"sum({c._name})", agg_kind="sum", agg_args=(c,))

    @staticmethod
    def avg(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(c._eval, f"avg({c._name})", agg_kind="avg", agg_args=(c,))

    @staticmethod
    def mean(col: Union[str, Column]) -> Column:
        return _FunctionsNamespace.avg(col)

    @staticmethod
    def min(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(c._eval, f"min({c._name})", agg_kind="min", agg_args=(c,))

    @staticmethod
    def max(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(c._eval, f"max({c._name})", agg_kind="max", agg_args=(c,))

    @staticmethod
    def count(col: Union[str, Column]) -> Column:
        name = col if isinstance(col, str) else col._name
        return Column(lambda _r: 1, f"count({name})", agg_kind="count", agg_args=(col,))

    @staticmethod
    def countDistinct(*cols: Union[str, Column]) -> Column:
        cexprs = tuple(_to_col(c) for c in cols)
        return Column(lambda _r: 1, f"count(DISTINCT {cexprs[0]._name})", agg_kind="countDistinct", agg_args=cexprs)

    @staticmethod
    def approx_count_distinct(col: Union[str, Column]) -> Column:
        return _FunctionsNamespace.countDistinct(col)

    @staticmethod
    def first(col: Union[str, Column], ignorenulls: bool = False) -> Column:
        c = _to_col(col)
        return Column(c._eval, f"first({c._name})", agg_kind="first", agg_args=(c, ignorenulls))

    @staticmethod
    def last(col: Union[str, Column], ignorenulls: bool = False) -> Column:
        c = _to_col(col)
        return Column(c._eval, f"last({c._name})", agg_kind="last", agg_args=(c, ignorenulls))

    @staticmethod
    def collect_list(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(c._eval, f"collect_list({c._name})", agg_kind="collect_list", agg_args=(c,))

    @staticmethod
    def collect_set(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(c._eval, f"collect_set({c._name})", agg_kind="collect_set", agg_args=(c,))

    @staticmethod
    def row_number() -> Column:
        return Column(lambda _r: None, "row_number()", window_kind="row_number")

    @staticmethod
    def rank() -> Column:
        return Column(lambda _r: None, "rank()", window_kind="rank")

    @staticmethod
    def dense_rank() -> Column:
        return Column(lambda _r: None, "dense_rank()", window_kind="dense_rank")

    @staticmethod
    def lag(col: Union[str, Column], offset: int = 1, default: Any = None) -> Column:
        c = _to_col(col)
        return Column(lambda _r: None, f"lag({c._name})", window_kind="lag", window_args=(c, offset, default))

    @staticmethod
    def lead(col: Union[str, Column], offset: int = 1, default: Any = None) -> Column:
        c = _to_col(col)
        return Column(lambda _r: None, f"lead({c._name})", window_kind="lead", window_args=(c, offset, default))

    @staticmethod
    def explode(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(c._eval, c._name, explode_kind="explode", explode_source=c)

    @staticmethod
    def explode_outer(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(c._eval, c._name, explode_kind="explode_outer", explode_source=c)

    @staticmethod
    def posexplode(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(c._eval, c._name, explode_kind="posexplode", explode_source=c)

    @staticmethod
    def array_contains(col: Union[str, Column], value: Any) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            arr = _eval_expr(c, row)
            return None if arr is None else (value in arr)

        return Column(_ev, f"array_contains({c._name})")

    @staticmethod
    def size(col: Union[str, Column]) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            arr = _eval_expr(c, row)
            return -1 if arr is None else len(arr)

        return Column(_ev, f"size({c._name})")

    @staticmethod
    def split(col: Union[str, Column], pattern: str) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            return None if val is None else re.split(pattern, str(val))

        return Column(_ev, f"split({c._name})")

    @staticmethod
    def rand(seed: Optional[int] = None) -> Column:
        rng = random.Random(seed)
        return Column(lambda _r: rng.random(), "rand()")

    @staticmethod
    def abs(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(lambda r: None if _eval_expr(c, r) is None else abs(_eval_expr(c, r)), f"abs({c._name})")

    @staticmethod
    def round(col: Union[str, Column], scale: int = 0) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            v = _eval_expr(c, row)
            if v is None:
                return None
            return int(round(v)) if scale == 0 else round(float(v), scale)

        return Column(_ev, f"round({c._name})")

    @staticmethod
    def concat(*cols: Union[str, Column]) -> Column:
        cexprs = [_to_col(c) for c in cols]

        def _ev(row: Dict[str, Any]) -> Any:
            vals = [_eval_expr(c, row) for c in cexprs]
            if any(v is None for v in vals):
                return None
            return "".join(str(v) for v in vals)

        return Column(_ev, "concat")

    @staticmethod
    def concat_ws(sep: str, *cols: Union[str, Column]) -> Column:
        cexprs = [_to_col(c) for c in cols]

        def _ev(row: Dict[str, Any]) -> Any:
            vals = [str(_eval_expr(c, row)) for c in cexprs if _eval_expr(c, row) is not None]
            return sep.join(vals)

        return Column(_ev, "concat_ws")

    @staticmethod
    def upper(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(lambda r: None if _eval_expr(c, r) is None else str(_eval_expr(c, r)).upper(), f"upper({c._name})")

    @staticmethod
    def lower(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(lambda r: None if _eval_expr(c, r) is None else str(_eval_expr(c, r)).lower(), f"lower({c._name})")

    @staticmethod
    def to_date(col: Union[str, Column]) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            d = _parse_date(_eval_expr(c, row))
            return None if d is None else d.isoformat()

        return Column(_ev, f"to_date({c._name})")

    @staticmethod
    def datediff(end: Union[str, Column], start: Union[str, Column]) -> Column:
        ce = _to_col(end)
        cs = _to_col(start)

        def _ev(row: Dict[str, Any]) -> Any:
            de = _parse_date(_eval_expr(ce, row))
            ds = _parse_date(_eval_expr(cs, row))
            if de is None or ds is None:
                return None
            return (de - ds).days

        return Column(_ev, "datediff")

    @staticmethod
    def date_add(start: Union[str, Column], days: int) -> Column:
        cs = _to_col(start)

        def _ev(row: Dict[str, Any]) -> Any:
            ds = _parse_date(_eval_expr(cs, row))
            return None if ds is None else (ds + datetime.timedelta(days=int(days))).isoformat()

        return Column(_ev, "date_add")

    @staticmethod
    def date_sub(start: Union[str, Column], days: int) -> Column:
        return _FunctionsNamespace.date_add(start, -int(days))

    @staticmethod
    def substring(col: Union[str, Column], pos: int, length: int) -> Column:
        """PySpark substring uses 1-based indexing for pos."""
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            if val is None:
                return None
            s = str(val)
            start_idx = max(0, pos - 1) if pos > 0 else max(0, len(s) + pos)
            return s[start_idx : start_idx + max(0, length)]

        return Column(_ev, f"substring({c._name})")

    @staticmethod
    def trim(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(lambda r: None if _eval_expr(c, r) is None else str(_eval_expr(c, r)).strip(), f"trim({c._name})")

    @staticmethod
    def ltrim(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(lambda r: None if _eval_expr(c, r) is None else str(_eval_expr(c, r)).lstrip(), f"ltrim({c._name})")

    @staticmethod
    def rtrim(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(lambda r: None if _eval_expr(c, r) is None else str(_eval_expr(c, r)).rstrip(), f"rtrim({c._name})")

    @staticmethod
    def initcap(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(lambda r: None if _eval_expr(c, r) is None else str(_eval_expr(c, r)).title(), f"initcap({c._name})")

    @staticmethod
    def lpad(col: Union[str, Column], length: int, pad: str) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            if val is None:
                return None
            s = str(val)
            if len(s) >= length:
                return s[:length]
            need = length - len(s)
            prefix = (pad * ((need // len(pad)) + 1))[:need] if pad else " " * need
            return prefix + s

        return Column(_ev, f"lpad({c._name})")

    @staticmethod
    def rpad(col: Union[str, Column], length: int, pad: str) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            if val is None:
                return None
            s = str(val)
            if len(s) >= length:
                return s[:length]
            need = length - len(s)
            suffix = (pad * ((need // len(pad)) + 1))[:need] if pad else " " * need
            return s + suffix

        return Column(_ev, f"rpad({c._name})")

    @staticmethod
    def regexp_replace(col: Union[str, Column], pattern: str, replacement: str) -> Column:
        c = _to_col(col)
        return Column(
            lambda r: None if _eval_expr(c, r) is None else re.sub(pattern, replacement, str(_eval_expr(c, r))),
            f"regexp_replace({c._name})",
        )

    @staticmethod
    def regexp_extract(col: Union[str, Column], pattern: str, idx: int = 1) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            if val is None:
                return None
            m = re.search(pattern, str(val))
            if not m:
                return ""
            try:
                grp = m.group(idx)
                return "" if grp is None else grp
            except IndexError:
                return ""

        return Column(_ev, f"regexp_extract({c._name})")

    @staticmethod
    def sha2(col: Union[str, Column], numBits: int = 256) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            if val is None:
                return None
            raw = str(val).encode("utf-8")
            if numBits == 512:
                return hashlib.sha512(raw).hexdigest()
            return hashlib.sha256(raw).hexdigest()

        return Column(_ev, f"sha2({c._name})")

    @staticmethod
    def md5(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(
            lambda r: None if _eval_expr(c, r) is None else hashlib.md5(str(_eval_expr(c, r)).encode("utf-8")).hexdigest(),
            f"md5({c._name})",
        )

    @staticmethod
    def expr(sql_expr: str) -> Column:
        return Column(lambda r: _eval_sql_expr(sql_expr, r), sql_expr)

    @staticmethod
    def to_timestamp(col: Union[str, Column], fmt: Optional[str] = None) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            if val is None:
                return None
            if fmt:
                dt = datetime.datetime.strptime(str(val), _spark_fmt_to_py(fmt))
            else:
                dt = _parse_datetime(val)
            return None if dt is None else dt.strftime("%Y-%m-%d %H:%M:%S")

        return Column(_ev, f"to_timestamp({c._name})")

    @staticmethod
    def date_format(col: Union[str, Column], fmt: str) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            dt = _parse_datetime(_eval_expr(c, row))
            return None if dt is None else dt.strftime(_spark_fmt_to_py(fmt))

        return Column(_ev, f"date_format({c._name})")

    @staticmethod
    def add_months(start: Union[str, Column], months: int) -> Column:
        cs = _to_col(start)

        def _ev(row: Dict[str, Any]) -> Any:
            d = _parse_date(_eval_expr(cs, row))
            if d is None:
                return None
            total_months = (d.year * 12 + (d.month - 1)) + int(months)
            ny, nm0 = divmod(total_months, 12)
            nm = nm0 + 1
            last_day = calendar.monthrange(ny, nm)[1]
            return datetime.date(ny, nm, min(d.day, last_day)).isoformat()

        return Column(_ev, f"add_months({cs._name})")

    @staticmethod
    def date_trunc(fmt: str, timestamp: Union[str, Column]) -> Column:
        ct = _to_col(timestamp)
        unit = fmt.lower()

        def _ev(row: Dict[str, Any]) -> Any:
            dt = _parse_datetime(_eval_expr(ct, row))
            if dt is None:
                return None
            if unit == "year":
                res = datetime.datetime(dt.year, 1, 1)
            elif unit == "month":
                res = datetime.datetime(dt.year, dt.month, 1)
            elif unit == "week":
                monday = dt.date() - datetime.timedelta(days=dt.weekday())
                res = datetime.datetime(monday.year, monday.month, monday.day)
            elif unit == "hour":
                res = datetime.datetime(dt.year, dt.month, dt.day, dt.hour)
            else:
                res = datetime.datetime(dt.year, dt.month, dt.day)
            return res.strftime("%Y-%m-%d %H:%M:%S")

        return Column(_ev, f"date_trunc({fmt})")

    @staticmethod
    def current_timestamp() -> Column:
        now_str = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        return Column(lambda _r: now_str, "current_timestamp()")

    @staticmethod
    def current_date() -> Column:
        today_str = datetime.date.today().isoformat()
        return Column(lambda _r: today_str, "current_date()")

    @staticmethod
    def unix_timestamp(col: Optional[Union[str, Column]] = None, fmt: Optional[str] = None) -> Column:
        if col is None:
            ts = int(datetime.datetime.now(datetime.timezone.utc).timestamp())
            return Column(lambda _r: ts, "unix_timestamp()")
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            if val is None:
                return None
            dt = datetime.datetime.strptime(str(val), _spark_fmt_to_py(fmt)) if fmt else _parse_datetime(val)
            return None if dt is None else int(dt.replace(tzinfo=datetime.timezone.utc).timestamp())

        return Column(_ev, f"unix_timestamp({c._name})")

    @staticmethod
    def nullif(col1: Union[str, Column], col2: Union[str, Column]) -> Column:
        c1, c2 = _to_col(col1), _to_col(col2)

        def _ev(row: Dict[str, Any]) -> Any:
            v1 = _eval_expr(c1, row)
            v2 = _eval_expr(c2, row)
            return None if v1 == v2 else v1

        return Column(_ev, f"nullif({c1._name}, {c2._name})")

    @staticmethod
    def isnull(col: Union[str, Column]) -> Column:
        c = _to_col(col)
        return Column(lambda r: _eval_expr(c, r) is None, f"isnull({c._name})")

    @staticmethod
    def greatest(*cols: Union[str, Column]) -> Column:
        cexprs = [_to_col(c) for c in cols]

        def _ev(row: Dict[str, Any]) -> Any:
            vals = [_eval_expr(c, row) for c in cexprs if _eval_expr(c, row) is not None]
            return max(vals) if vals else None

        return Column(_ev, "greatest")

    @staticmethod
    def least(*cols: Union[str, Column]) -> Column:
        cexprs = [_to_col(c) for c in cols]

        def _ev(row: Dict[str, Any]) -> Any:
            vals = [_eval_expr(c, row) for c in cexprs if _eval_expr(c, row) is not None]
            return min(vals) if vals else None

        return Column(_ev, "least")

    @staticmethod
    def struct(*cols: Union[str, Column]) -> Column:
        cexprs = [_to_col(c) for c in cols]

        def _ev(row: Dict[str, Any]) -> Any:
            return {c._name: _eval_expr(c, row) for c in cexprs}

        return Column(_ev, "struct")

    @staticmethod
    def from_json(col: Union[str, Column], _schema: Any = None) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            if val is None:
                return None
            return json.loads(str(val))

        return Column(_ev, f"from_json({c._name})")

    @staticmethod
    def to_json(col: Union[str, Column]) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            if val is None:
                return None
            return json.dumps(val, separators=(",", ":"), sort_keys=True)

        return Column(_ev, f"to_json({c._name})")

    @staticmethod
    def get_json_object(col: Union[str, Column], path: str) -> Column:
        c = _to_col(col)

        def _ev(row: Dict[str, Any]) -> Any:
            val = _eval_expr(c, row)
            if val is None:
                return None
            try:
                obj = json.loads(str(val))
            except json.JSONDecodeError:
                return None
            parts = [p for p in path.lstrip("$").split(".") if p]
            cur: Any = obj
            for part in parts:
                if isinstance(cur, dict) and part in cur:
                    cur = cur[part]
                elif isinstance(cur, list) and part.isdigit() and int(part) < len(cur):
                    cur = cur[int(part)]
                else:
                    return None
            return json.dumps(cur) if isinstance(cur, (dict, list)) else cur

        return Column(_ev, f"get_json_object({c._name})")

    @staticmethod
    def transform(col: Union[str, Column], f: Callable[[Column], Column]) -> Column:
        c = _to_col(col)
        elem_col = Column(lambda r: r["__el__"], "x")
        expr_col = f(elem_col)

        def _ev(row: Dict[str, Any]) -> Any:
            arr = _eval_expr(c, row)
            if arr is None:
                return None
            return [expr_col._eval({"__el__": el}) for el in arr]

        return Column(_ev, f"transform({c._name})")

    @staticmethod
    def filter(col: Union[str, Column], f: Callable[[Column], Column]) -> Column:
        c = _to_col(col)
        elem_col = Column(lambda r: r["__el__"], "x")
        pred_col = f(elem_col)

        def _ev(row: Dict[str, Any]) -> Any:
            arr = _eval_expr(c, row)
            if arr is None:
                return None
            return [el for el in arr if bool(pred_col._eval({"__el__": el}))]

        return Column(_ev, f"filter({c._name})")

    @staticmethod
    def monotonically_increasing_id() -> Column:
        counter = {"val": -1}

        def _ev(_row: Dict[str, Any]) -> int:
            counter["val"] += 1
            return counter["val"]

        return Column(_ev, "monotonically_increasing_id()")

    @staticmethod
    def ntile(n: int) -> Column:
        return Column(lambda _r: None, f"ntile({n})", window_kind="ntile", window_args=(n,))

    @staticmethod
    def first_value(col: Union[str, Column], ignoreNulls: bool = False) -> Column:
        return _FunctionsNamespace.first(col, ignorenulls=ignoreNulls)

    @staticmethod
    def last_value(col: Union[str, Column], ignoreNulls: bool = False) -> Column:
        return _FunctionsNamespace.last(col, ignorenulls=ignoreNulls)


F = _FunctionsNamespace()


def install_pyspark_shim() -> None:
    """Registers `pyspark` modules in sys.modules for Pyodide and CI Python runners."""
    pyspark_mod = types.ModuleType("pyspark")
    sql_mod = types.ModuleType("pyspark.sql")
    fn_mod = types.ModuleType("pyspark.sql.functions")
    win_mod = types.ModuleType("pyspark.sql.window")
    types_mod = types.ModuleType("pyspark.sql.types")

    sql_mod.SparkSession = SparkSession  # type: ignore[attr-defined]
    sql_mod.DataFrame = DataFrame  # type: ignore[attr-defined]
    sql_mod.Column = Column  # type: ignore[attr-defined]
    sql_mod.Row = Row  # type: ignore[attr-defined]
    sql_mod.Window = Window  # type: ignore[attr-defined]
    sql_mod.functions = fn_mod  # type: ignore[attr-defined]

    for attr_name in dir(F):
        if not attr_name.startswith("_"):
            setattr(fn_mod, attr_name, getattr(F, attr_name))

    win_mod.Window = Window  # type: ignore[attr-defined]
    win_mod.WindowSpec = WindowSpec  # type: ignore[attr-defined]

    for type_name in ("StructType", "StructField", "StringType", "IntegerType", "LongType", "DoubleType", "BooleanType", "ArrayType"):
        setattr(types_mod, type_name, type(type_name, (), {}))

    pyspark_mod.sql = sql_mod  # type: ignore[attr-defined]
    sql_mod.window = win_mod  # type: ignore[attr-defined]
    sql_mod.types = types_mod  # type: ignore[attr-defined]

    sys.modules["pyspark"] = pyspark_mod
    sys.modules["pyspark.sql"] = sql_mod
    sys.modules["pyspark.sql.functions"] = fn_mod
    sys.modules["pyspark.sql.window"] = win_mod
    sys.modules["pyspark.sql.types"] = types_mod
