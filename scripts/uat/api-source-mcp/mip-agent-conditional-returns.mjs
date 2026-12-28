// QB-FOLLOW-03. Build truth from the local fixture, never from a host query.
// EXISTS counts each active order line once, even for duplicate return events.
export function conditionalReference(db) {
  const flags = db.prepare(`SELECT
    NOT EXISTS (SELECT order_id FROM superstore_returns GROUP BY order_id HAVING COUNT(*)>1) AS uniqueReturn,
    NOT EXISTS (SELECT region FROM superstore_people GROUP BY region
      HAVING COUNT(*)<>1 OR COUNT(regional_manager)<>1 OR COUNT(CASE WHEN is_deleted=0 THEN 1 END)<>1)
      AND NOT EXISTS (SELECT 1 FROM superstore_orders o WHERE o.is_deleted=0 AND NOT EXISTS
        (SELECT 1 FROM superstore_people p WHERE p.region=o.region)) AS uniqueManager`).get();
  const query = grouped => db.prepare(`WITH lines AS (
    SELECT o.region, o.order_id, o.sales, EXISTS (
      SELECT 1 FROM superstore_returns r WHERE r.order_id=o.order_id
      AND r.returned='是' AND r.is_deleted=0) AS hit
    FROM superstore_orders o WHERE o.is_deleted=0)
    SELECT ${grouped ? "l.region, p.regional_manager," : ""}
      ROUND(SUM(l.sales),4) AS total_sales,
      ROUND(SUM(CASE WHEN hit THEN l.sales END),4) AS returned_order_sales,
      ROUND(SUM(CASE WHEN NOT hit THEN l.sales END),4) AS net_sales,
      COUNT(DISTINCT CASE WHEN hit THEN l.order_id END) AS returned_order_count,
      COUNT(DISTINCT l.order_id) AS order_cnt
    FROM lines l ${grouped ? "JOIN superstore_people p ON p.region=l.region AND p.is_deleted=0 GROUP BY l.region,p.regional_manager" : ""}`).all();
  return {safe: !!flags.uniqueReturn && !!flags.uniqueManager, total: query(false),
    groups: flags.uniqueManager ? query(true) : []};
}

// Exact controlled compiler projection only. An order_id match by itself
// does not prove affirmative return status. No host SQL is executed.
const order = "superstore_orders", ret = "superstore_returns", person = "superstore_people";
const active = order+".is_deleted = 0";
const hit = ret+".returned = '是' AND "+ret+".is_deleted = 0";
const projection = {
  region: order+".region",
  regional_manager: person+".regional_manager",
  total_sales: `SUM(CASE WHEN ${active} THEN ${order}.sales END)`,
  returned_order_sales: `SUM(CASE WHEN ${active} THEN CASE WHEN ${hit} THEN ${order}.sales END END)`,
  net_sales: `SUM(CASE WHEN ${active} THEN CASE WHEN ${hit} THEN NULL ELSE ${order}.sales END END)`,
  returned_order_count: `COUNT(DISTINCT CASE WHEN ${active} THEN CASE WHEN ${hit} THEN ${order}.order_id END END)`,
  order_cnt: `COUNT(DISTINCT CASE WHEN ${active} THEN ${order}.order_id END)`
};
const keys = ["region","regional_manager"];
const equal = (v,n) => Number.isFinite(n) && ["string","number"].includes(typeof v)
  && /^-?\d+(?:\.\d+)?$/.test(String(v)) && Number(v)===n;

export function conditionalReturns(p, ref, truth, grouped) {
  if (!ref?.safe || typeof grouped!=="boolean" || p?.connectionId!=="demo-mysql" || typeof p.sql!=="string") return false;
  const rows=grouped ? ref.groups : ref.total, expected=grouped ? truth.path : truth.returned;
  const h=p.headers;
  if (!rows.length || rows.length!==expected.length || p.totalRows!==rows.length ||
      !Array.isArray(p.rows) || p.rows.length!==rows.length ||
      !Array.isArray(h) || new Set(h).size!==h.length ||
      !h.every(k=>typeof k==="string" && Object.hasOwn(projection,k)) ||
      !["returned_order_sales","returned_order_count"].every(k=>h.includes(k)) ||
      !keys.every(k=>h.includes(k)===grouped)) return false;
  const sql=p.sql.trim().replace(/\s+/g," ");
  const limit=sql.match(/ LIMIT ([1-9]\d*)$/);
  if(!limit || !Number.isSafeInteger(Number(limit[1])) || Number(limit[1])<rows.length)return false;
  const body="SELECT "+h.map(k=>projection[k]+" AS "+k).join(", ")+
    ` FROM dataforai.${order} AS ${order}`+
    (grouped ? ` LEFT JOIN dataforai.${person} AS ${person} ON ${order}.region = ${person}.region` : "")+
    ` LEFT JOIN dataforai.${ret} AS ${ret} ON ${order}.order_id = ${ret}.order_id`+
    (grouped ? ` GROUP BY ${order}.region, ${person}.regional_manager ORDER BY 1, 2` : "");
  if(sql.slice(0,limit.index)!==body)return false;
  return rows.every(r=>{
    const match=expected.filter(e=>!grouped || e.region===r.region && e.manager===r.regional_manager);
    return match.length===1 && match[0].sales===r.returned_order_sales &&
      p.rows.filter(row=>Array.isArray(row) && row.length===h.length &&
        h.every((k,i)=>keys.includes(k) ? row[i]===r[k] : equal(row[i],r[k]))).length===1;
  });
}
