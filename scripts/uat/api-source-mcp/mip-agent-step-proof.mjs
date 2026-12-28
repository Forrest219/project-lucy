// QB-FOLLOW-03 only. These are signatures of compiler output, never executed.
// Expected rows come from independent fixed SQL in owner(), not the signature.
const tables={o:"superstore_orders",p:"superstore_people",r:"superstore_returns"};
function matches(result,columns,tail,expected){
  const keys=Object.keys(columns);
  const template="SELECT "+keys.map(k=>columns[k]+" AS "+k).join(", ")+" "+tail+" LIMIT 100";
  const sql=template.replace(/\b[opr]\b/g,k=>tables[k]);
  if(result.connectionId!=="demo-mysql"||result.sql.trim().replace(/\s+/g," ")!==sql||
      result.totalRows!==expected.length||result.rows.length!==expected.length||
      keys.length!==result.headers.length||keys.some((k,i)=>result.headers[i]!==k))return false;
  const remaining=result.rows.slice();
  for(const row of expected){
    const at=remaining.findIndex(cells=>cells.length===keys.length&&keys.every((k,i)=>{
      const value=cells[i],ref=row[k];
      if(typeof ref!=="number")return ref!==undefined&&value===ref;
      return ["number","string"].includes(typeof value)&&/^-?\d+(\.\d+)?$/.test(String(value))&&Number(value)===ref;
    }));
    if(at<0)return false;
    remaining.splice(at,1);
  }
  return !remaining.length;
}

const statusSource="FROM dataforai.r AS r ";
// returnReference rejects duplicates, unmatched keys and non-affirmative rows.
function inventory(p,{orders}){
  if(!Number.isSafeInteger(orders)||orders<=0)return false;
  if(matches(p,{returned:"r.returned",row_cnt:"COUNT(r.id)",order_cnt:"COUNT(DISTINCT r.order_id)"},
    statusSource+"WHERE r.is_deleted = 0 GROUP BY r.returned ORDER BY 1",
    [{returned:"是",row_cnt:orders,order_cnt:orders}]))return true;
  const columns={returned:"r.returned",is_deleted:"r.is_deleted",return_rows:"COUNT(r.id)",
    return_orders:"COUNT(DISTINCT r.order_id)"};
  const group=statusSource+"GROUP BY r.returned, r.is_deleted ORDER BY ";
  return ["1, 2","return_rows DESC","return_orders DESC"].some(order=>
    matches(p,columns,group+order,[{returned:"是",is_deleted:0,return_rows:orders,return_orders:orders}]));
}

function oneToOne(p,people){
  if(!people.length||!["region","regional_manager"].every(k=>
    people.every(r=>r[k])&&new Set(people.map(r=>r[k])).size===people.length))return false;
  const dims={region:"p.region",regional_manager:"p.regional_manager"};
  const rows=people.map(r=>({...r,row_cnt:1,region_cnt:1,is_deleted:0,region_rows:1}));
  const source="FROM dataforai.p AS p ",group="GROUP BY p.region, p.regional_manager";
  return matches(p,{...dims,row_cnt:"COUNT(p.region)"},source+"WHERE p.is_deleted = 0 "+group+" ORDER BY 1, 2",rows)||
    matches(p,{...dims,region_cnt:"COUNT(DISTINCT p.region)"},source+group+" ORDER BY 1, 2",rows)||
    matches(p,{...dims,is_deleted:"p.is_deleted",region_rows:"COUNT(p.region)"},
      source+group+", p.is_deleted ORDER BY 1, 2, 3",rows);
}

const fromOrders="FROM dataforai.o AS o ";
const fromPeople="FROM dataforai.p AS p LEFT JOIN dataforai.o AS o ON p.region = o.region ";
const returns="LEFT JOIN dataforai.r AS r ON o.order_id = r.order_id";
const manager={regional_manager:"p.regional_manager"};
const activeSales="SUM(CASE WHEN o.is_deleted = 0 THEN o.sales END)";
const activeCount="COUNT(DISTINCT CASE WHEN o.is_deleted = 0 THEN o.order_id END)";
const active={total_sales:activeSales,order_count:activeCount};
const direct={total_sales:"SUM(o.sales)",order_count:"COUNT(DISTINCT o.order_id)",total_profit:"SUM(o.profit)"};

function conditional(p,grouped,ref){
  const hit="CASE WHEN NOT r.order_id IS NULL AND r.is_deleted = 0 THEN ";
  const start="CASE WHEN o.is_deleted = 0 THEN ";
  const columns={total_sales:activeSales,returned_order_sales:"SUM("+start+hit+"o.sales END END)",
    net_sales:"SUM("+start+"CASE WHEN r.order_id IS NULL THEN o.sales END END)",
    returned_order_count:"COUNT(DISTINCT "+start+hit+"o.order_id END END)"};
  if(!grouped)return matches(p,columns,fromOrders+returns,ref.total);
  return matches(p,{region:"o.region",...manager,...columns,order_cnt:activeCount},
    fromOrders+"LEFT JOIN dataforai.p AS p ON o.region = p.region "+returns+
    " GROUP BY o.region, p.regional_manager ORDER BY 1, 2",ref.groups);
}

// The caller binds each turn to the same isolated fixture and session. Only
// earlier completed results can justify omitting a status or grouping column.
export function stepProof(turns,i,p,data,seed){
  const current=turns[i],session=turns[0]?.sessionId;
  if(!session||!seed||![1,2].includes(i)||!current||!data.conditionalReturns.safe||
    turns.slice(0,i+1).some(t=>!t.complete||t.sessionId!==session||t.seedSha256!==seed))return false;
  const at=current.payloads.indexOf(p);
  if(at<0)return false;
  // A parallel request returning first is not a prior verification.
  const sent=current.queryOrder?.get(p)?.sent;
  if(!Number.isInteger(sent))return false;
  const earlier=current.payloads.slice(0,at).filter(x=>current.queryOrder.get(x)?.received<sent);
  const prior=[...turns.slice(1,i).flatMap(t=>t.payloads),...earlier];
  const status=prior.some(x=>inventory(x,data.returnReference));
  const grouped=i===2;
  if(status&&conditional(p,grouped,data.conditionalReturns))return true;
  if(!grouped)return status&&matches(p,direct,fromOrders+returns+
    " WHERE o.is_deleted = 0 AND r.is_deleted = 0",data.returns);
  const rows=data.return_manager.filter(r=>r.returned==="是");
  if(status&&matches(p,{...manager,region:"p.region",...active,
    total_profit:"SUM(CASE WHEN o.is_deleted = 0 THEN o.profit END)"},fromPeople+returns+
    " WHERE p.is_deleted = 0 AND r.is_deleted = 0 GROUP BY p.regional_manager, p.region ORDER BY total_sales DESC",rows))return true;
  if(!prior.some(x=>oneToOne(x,data.manager)))return false;
  const from=fromPeople+returns;
  return status&&matches(p,{...manager,...direct},from+
    " WHERE o.is_deleted = 0 AND p.is_deleted = 0 AND r.is_deleted = 0 GROUP BY p.regional_manager ORDER BY total_sales DESC",rows)||
    matches(p,{...manager,...active},from+" WHERE r.returned = '是' GROUP BY p.regional_manager ORDER BY 1",rows)||
    ["1, 2","order_count DESC"].some(order=>matches(p,{...manager,returned:"r.returned",...active},
      from+" GROUP BY p.regional_manager, r.returned ORDER BY "+order,data.return_manager));
}
