from __future__ import annotations

import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../../src/engines/python")))

from pyspark_shim import install_pyspark_shim  # noqa: E402

install_pyspark_shim()

from pyspark.sql import SparkSession, Window, functions as F  # noqa: E402


class TestPySparkShim(unittest.TestCase):
    def setUp(self) -> None:
        self.spark = SparkSession.builder.appName("unit").getOrCreate()

    def test_select_filter_with_column_and_when(self) -> None:
        df = self.spark.createDataFrame(
            [("u1", 120), ("u2", -5), ("u3", 0)],
            ["user_id", "amount"],
        )
        res = (
            df.filter(F.col("amount") >= 0)
            .withColumn(
                "tier",
                F.when(F.col("amount") >= 100, F.lit("high")).otherwise(F.lit("low")),
            )
            .orderBy("user_id")
            .toDictList()
        )
        self.assertEqual(
            res,
            [
                {"user_id": "u1", "amount": 120, "tier": "high"},
                {"user_id": "u3", "amount": 0, "tier": "low"},
            ],
        )

    def test_window_ranking_ties_and_lag_lead(self) -> None:
        df = self.spark.createDataFrame(
            [
                ("Eng", "Ava", 180),
                ("Eng", "Liam", 180),
                ("Eng", "Noah", 165),
                ("Data", "Zoe", 175),
            ],
            ["dept", "name", "salary"],
        )
        w = Window.partitionBy("dept").orderBy(F.desc("salary"), F.asc("name"))
        w_sal = Window.partitionBy("dept").orderBy(F.desc("salary"))
        ranked = (
            df.withColumn("rn", F.row_number().over(w))
            .withColumn("rnk", F.rank().over(w_sal))
            .withColumn("drnk", F.dense_rank().over(w_sal))
            .withColumn("prev_sal", F.lag("salary", 1).over(w))
            .filter("drnk <= 2")
            .orderBy("dept", F.desc("salary"), "name")
            .toDictList()
        )
        self.assertEqual(len(ranked), 4)
        self.assertEqual(ranked[0]["dept"], "Data")
        eng_rows = [r for r in ranked if r["dept"] == "Eng"]
        self.assertEqual([r["rnk"] for r in eng_rows], [1, 1, 3])
        self.assertEqual([r["drnk"] for r in eng_rows], [1, 1, 2])
        self.assertIsNone(eng_rows[0]["prev_sal"])
        self.assertEqual(eng_rows[2]["prev_sal"], 180)

    def test_window_frames_and_ignorenulls_forward_fill(self) -> None:
        df = self.spark.createDataFrame(
            [("u1", 1, "A"), ("u1", 2, None), ("u1", 3, None), ("u1", 4, "B")],
            ["user_id", "seq", "status"],
        )
        w = (
            Window.partitionBy("user_id")
            .orderBy("seq")
            .rowsBetween(Window.unboundedPreceding, Window.currentRow)
        )
        out = (
            df.withColumn("filled", F.last("status", ignorenulls=True).over(w))
            .orderBy("seq")
            .toDictList()
        )
        self.assertEqual([r["filled"] for r in out], ["A", "A", "A", "B"])

    def test_joins_inner_left_anti_semi(self) -> None:
        left = self.spark.createDataFrame([(1, "a"), (2, "b"), (3, "c")], ["id", "val"])
        right = self.spark.createDataFrame([(2, "x"), (4, "y")], ["id", "tag"])

        left_rows = left.join(right, on="id", how="left").orderBy("id").toDictList()
        self.assertEqual(len(left_rows), 3)
        self.assertIsNone(left_rows[0]["tag"])
        self.assertEqual(left_rows[1]["tag"], "x")

        anti_rows = left.join(right, on="id", how="left_anti").orderBy("id").toDictList()
        self.assertEqual([r["id"] for r in anti_rows], [1, 3])

        semi_rows = left.join(right, on="id", how="left_semi").orderBy("id").toDictList()
        self.assertEqual([r["id"] for r in semi_rows], [2])

    def test_explode_explode_outer_posexplode_and_pivot(self) -> None:
        df = self.spark.createDataFrame(
            [("o1", ["a", "b"]), ("o2", []), ("o3", None)],
            ["order_id", "tags"],
        )
        ex = df.select("order_id", F.explode("tags").alias("tag")).orderBy("order_id", "tag").toDictList()
        self.assertEqual(ex, [{"order_id": "o1", "tag": "a"}, {"order_id": "o1", "tag": "b"}])

        exo = df.select("order_id", F.explode_outer("tags").alias("tag")).orderBy("order_id", "tag").toDictList()
        self.assertEqual(len(exo), 4)

        pex = df.select("order_id", F.posexplode("tags").alias("pos", "tag")).orderBy("pos").toDictList()
        self.assertEqual(pex, [{"order_id": "o1", "pos": 0, "tag": "a"}, {"order_id": "o1", "pos": 1, "tag": "b"}])

        sales = self.spark.createDataFrame(
            [("2026-01", "US", 10), ("2026-01", "US", 5), ("2026-01", "UK", 7)],
            ["month", "country", "amt"],
        )
        piv = sales.groupBy("month").pivot("country", ["US", "UK"]).agg(F.sum("amt")).toDictList()
        self.assertEqual(piv, [{"month": "2026-01", "US": 15, "UK": 7}])

    def test_union_by_name_and_fillna(self) -> None:
        df1 = self.spark.createDataFrame([(1, "us")], ["id", "country"])
        df2 = self.spark.createDataFrame([(2, 99)], ["id", "score"])
        merged = (
            df1.unionByName(df2, allowMissingColumns=True)
            .fillna({"country": "unknown", "score": 0})
            .orderBy("id")
            .toDictList()
        )
        self.assertEqual(
            merged,
            [
                {"id": 1, "country": "us", "score": 0},
                {"id": 2, "country": "unknown", "score": 99},
            ],
        )

    def test_v2_module3_string_date_json_higher_order_and_ntile(self) -> None:
        df = self.spark.createDataFrame(
            [
                (1, "  alice smith  ", "2026-01-15", '{"user":{"plan":"pro"}}', [1, -2, 3]),
                (2, "bob jones", "2026-02-28", '{"user":{"plan":"free"}}', [4, 5]),
            ],
            ["id", "name", "dt", "payload", "nums"],
        )
        w = Window.orderBy("id")
        res = (
            df.withColumn("clean", F.initcap(F.trim("name")))
            .withColumn("code", F.lpad("id", 4, "0"))
            .withColumn("first_name", F.regexp_extract(F.trim("name"), r"^([a-z]+)", 1))
            .withColumn("next_month", F.add_months("dt", 1))
            .withColumn("month_start", F.date_trunc("month", "dt"))
            .withColumn("plan", F.get_json_object("payload", "$.user.plan"))
            .withColumn("pos_doubled", F.transform(F.filter("nums", lambda x: x > 0), lambda x: x * 2))
            .withColumn("bucket", F.ntile(2).over(w))
            .orderBy("id")
            .toDictList()
        )
        self.assertEqual(res[0]["clean"], "Alice Smith")
        self.assertEqual(res[0]["code"], "0001")
        self.assertEqual(res[0]["first_name"], "alice")
        self.assertEqual(res[0]["next_month"], "2026-02-15")
        self.assertEqual(res[0]["month_start"], "2026-01-01 00:00:00")
        self.assertEqual(res[0]["plan"], "pro")
        self.assertEqual(res[0]["pos_doubled"], [2, 6])
        self.assertEqual([r["bucket"] for r in res], [1, 2])


if __name__ == "__main__":
    unittest.main()
