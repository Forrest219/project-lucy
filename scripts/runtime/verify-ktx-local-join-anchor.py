"""Run during opt-in image builds against the installed KTX planner, offline."""
import itertools
import sqlite3

from semantic_layer import generator, models, planner


def source(name, columns, **attrs):
    return models.SourceDefinition(
        name=name, table=name, grain=columns[:1],
        columns=[dict(name=c, type="number" if c in ("id", "revenue", "order_id") else "string")
                 for c in columns],
        **attrs,
    )


def compile_query(fields, enabled=True, relationship="many_to_one", **kwargs):
    sources = {
        "orders": source(
            "orders", ["id", "region", "revenue", "ordered_at"],
            measures=[dict(name="sales", expr="SUM(revenue)"),
                      dict(name="n_orders", expr="COUNT(DISTINCT id)")],
            segments=[dict(name="active_rows", expr="id > 0")],
            joins=[dict(to="returns", on="orders.id = returns.order_id", relationship=relationship),
                   dict(to="agents", on="orders.region = agents.region", relationship="many_to_one")],
        ),
        "returns": source("returns", ["order_id", "returned"],
                          measures=[dict(name="n_returns", expr="COUNT(order_id)")]),
        "agents": source("agents", ["region", "manager"]),
    }
    graph = planner.JoinGraph(sources, dialect="mysql")
    graph.build()
    query = models.SemanticQuery(
        measures=kwargs.pop("measures", ["orders.sales"]),
        dimensions=[dict(field=f) for f in fields],
        lucy_preserve_measure_source=enabled, **kwargs,
    )
    plan = planner.QueryPlanner(sources, graph, dialect="mysql").plan(query)
    return plan, generator.SqlGenerator(dialect="mysql").generate(plan, sources)


db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE orders(id int, region text, revenue int, ordered_at text);
INSERT INTO orders VALUES(1,'East',5,'2020-01-01'),(2,'West',8,'2020-02-01'),(3,'East',13,'2020-03-01');
CREATE TABLE returns(order_id int, returned text);
INSERT INTO returns VALUES(2,'Y');
CREATE TABLE agents(region text, manager text);
INSERT INTO agents VALUES('East','A');
""")
returned, region, manager = "returns.returned", "orders.region", "agents.manager"
assert compile_query([returned], enabled=False)[0].anchor_source == "returns"
for group in [[returned], [returned, region], [returned, manager], [returned, manager, region]]:
    for fields in itertools.permutations(group):
        plan, sql = compile_query(fields, measures=["orders.sales", "orders.n_orders"])
        assert plan.anchor_source == "orders" and not plan.has_fan_out
        assert plan.anchor_grain == list(fields)
        cursor = db.execute(sql)
        assert [c[0] for c in cursor.description] == [f.split(".")[1] for f in fields] + ["sales", "n_orders"]
        i = fields.index(returned)
        assert {(row[i], *row[-2:]) for row in cursor} == {(None, 18, 2), ("Y", 8, 1)}

assert db.execute(compile_query([returned], include_empty=False)[1]).fetchall() == [("Y", 8)]
assert db.execute(compile_query([returned], filters=["returns.returned = 'Y'"])[1]).fetchall() == [("Y", 8)]
assert db.execute(compile_query([returned], filters=["orders.ordered_at >= '2020-03-01'"])[1]).fetchall() == [(None, 13)]
assert db.execute(compile_query([returned], order_by=[dict(field="orders.sales", direction="desc")], limit=1)[1]).fetchall() == [(None, 18)]
assert compile_query([returned], relationship="one_to_one")[0].anchor_source == "orders"
# Wiki-required fact segments compile onto measure filters and must still keep
# the measure source as the join root. Native planning without the flag does not.
assert compile_query([returned], enabled=False, measures=["orders.sales", "orders.n_orders"],
                     segments=["orders.active_rows"])[0].anchor_source == "returns"
segment_plan, segment_sql = compile_query([returned], measures=["orders.sales", "orders.n_orders"],
                                          segments=["orders.active_rows"])
assert segment_plan.anchor_source == "orders" and not segment_plan.has_fan_out
assert {(row[0], *row[-2:]) for row in db.execute(segment_sql)} == {(None, 18, 2), ("Y", 8, 1)}
# Agents often send schema-qualified three-part names; KTX stores two-part qualified_ref.
three_plan, three_sql = compile_query([returned], measures=["main.orders.sales", "main.orders.n_orders"],
                                      segments=["orders.active_rows"])
assert three_plan.anchor_source == "orders" and not three_plan.has_fan_out
assert {(row[0], *row[-2:]) for row in db.execute(three_sql)} == {(None, 18, 2), ("Y", 8, 1)}


def outcome(enabled, options):
    try:
        return compile_query([returned], enabled=enabled, **options)
    except ValueError as exc:
        # E.g. KTX rejects aggregate locality across a fan-out. Keep that denial.
        return str(exc)


for options in [
    dict(relationship="one_to_many"),
    dict(measures=["orders.sales", "returns.n_returns"]),
    dict(measures=[dict(name="gross", expr="SUM(orders.revenue)")]),
]:
    assert outcome(True, options) == outcome(False, options)
print("lucy-local-join-anchor-v1: KTX planner/SQL checks passed")
